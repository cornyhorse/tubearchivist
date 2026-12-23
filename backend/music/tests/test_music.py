"""from a link to the library, and what is left in TA"""

import os
import shutil

import pytest
import requests
import yt_dlp
from download.src.yt_dlp_base import YtWrap
from jobs.models import Job, JobStatus
from jobs.src.engine import execute, get_spec
from jobs.src.locks import music_lock
from music.models import AlbumStatus, MusicAlbum, MusicTrack, TrackStatus
from music.src import download, handoff, present
from music.src.links import parse_link
from music.src.lookup import MusicError, add, preview
from music.src.settings import load
from music.src.utunes import UtunesClient, UtunesError
from music.tasks import music_poll
from music.tests.conftest import (
    ALBUM,
    PLAYLIST,
    SONGS,
    answer,
    entry,
    listing,
)
from mutagen.mp4 import MP4

pytestmark = pytest.mark.django_db
URL = f"https://music.youtube.com/playlist?list={ALBUM}"


def run_job(attempts: int = 0) -> Job:
    """run the queued download job"""
    job = Job.objects.get(type="music_download", status=JobStatus.QUEUED)
    job.status, job.attempts = JobStatus.RUNNING, attempts + 1
    job.save()
    execute(job.pk)
    job.refresh_from_db()
    return job


def visible(folder) -> list[str]:
    """names in the handoff folder"""
    return sorted(os.listdir(folder))


# links


@pytest.mark.parametrize(
    "text,kind,source_id",
    [
        (URL, "album", ALBUM),
        (ALBUM, "album", ALBUM),
        (
            f"https://music.youtube.com/watch?v={SONGS[0]}&list={ALBUM}",
            "album",
            ALBUM,
        ),
        (
            f"https://music.youtube.com/watch?v={SONGS[0]}&list=RDAMVMabc",
            "song",
            SONGS[0],
        ),
        (f"https://youtu.be/{SONGS[0]}", "song", SONGS[0]),
        (
            "https://music.youtube.com/browse/MPREb_4pL8gzRtw1p",
            "album",
            "MPREb_4pL8gzRtw1p",
        ),
        (
            f"https://www.youtube.com/playlist?list={PLAYLIST}",
            "playlist",
            PLAYLIST,
        ),
    ],
)
def test_links(text, kind, source_id):
    link = parse_link(f" {text} ")
    assert (link.kind, link.source_id) == (kind, source_id)
    assert source_id in link.url
    assert parse_link(link.url) == link


@pytest.mark.parametrize(
    "text",
    [
        "https://evil.example/playlist?list=" + ALBUM,
        "ftp://www.youtube.com/playlist?list=" + ALBUM,
        "https://www.youtube.com/@channel",
        "words",
        "",
    ],
)
def test_other_links(text):
    with pytest.raises(ValueError, match="not a link"):
        parse_link(text)


# the whole way


def test_album_to_library(youtube, fake_utunes, music_dir, cache_dir):
    """downloaded, handed over, landed by a person; the record stays"""
    album = add(URL)
    assert run_job().status == JobStatus.DONE
    album.refresh_from_db()
    # the job took it to utunes at once
    assert album.status == AlbumStatus.PROCESSING
    assert (album.title, album.artist, album.year) == (
        "Kind Of Blue",
        "Miles Davis",
        1959,
    )
    folder = music_dir / f"Miles Davis - Kind Of Blue [{album.token}]"
    assert visible(music_dir) == [folder.name]
    assert visible(folder) == [
        f"01 Title 1 [{SONGS[0]}].m4a",
        f"02 Title 2 [{SONGS[1]}].m4a",
        "cover.jpg",
    ]
    song = MP4(folder / f"02 Title 2 [{SONGS[1]}].m4a")
    assert song["\xa9nam"] == ["Title 2"]
    assert song["\xa9ART"] == ["Miles Davis", "Bill Evans"]
    assert song["aART"] == ["Miles Davis"]
    assert song["\xa9alb"] == ["Kind Of Blue"]
    assert song["\xa9day"] == ["1959"]
    assert song["trkn"] == [(2, 2)]
    assert song["covr"]
    # nothing is left in the cache
    assert os.listdir(cache_dir / "download") == []
    path, note = fake_utunes.calls[1][1].values()
    assert path == f"/incoming/ta/{folder.name}"
    assert note == f"TubeArchivist: Miles Davis - Kind Of Blue [{album.token}]"

    # utunes is still at it, then it is prepared once, then a person looks
    music_poll()
    album.refresh_from_db()
    assert album.status == AlbumStatus.PROCESSING
    fake_utunes.batches[1]["status"] = "scanned"
    music_poll()
    album.refresh_from_db()
    assert album.status == AlbumStatus.REVIEW
    fake_utunes.batches[1]["status"] = "scanned"
    music_poll()
    assert fake_utunes.names().count("prepare_ingest_batch") == 1
    assert folder.is_dir()

    fake_utunes.land()
    assert music_poll() == 1
    album.refresh_from_db()
    assert album.status == AlbumStatus.LANDED
    assert album.landed_at
    assert visible(music_dir) == []
    tracks = list(album.tracks.all())
    assert [t.status for t in tracks] == [TrackStatus.LANDED] * 2
    assert all(t.downloaded_at and t.landed_at for t in tracks)
    assert tracks[0].landed_as == "/music/0.m4a"
    assert str(tracks[0]) == "1. Title 1"
    # nothing to do any more
    assert music_poll() == 0

    # the record: it knows both songs, and asks before doing it again
    found = preview(URL)
    assert found["new_count"] == 0
    assert found["album_id"] == album.pk
    assert not found["in_progress"]
    with pytest.raises(MusicError, match="all of it already"):
        add(URL)

    # one more song on the album: only that one
    youtube.listings[f"https://www.youtube.com/playlist?list={ALBUM}"][
        "entries"
    ].append(entry(SONGS[2], "Blue in Green"))
    lookup_again(youtube)
    youtube.downloaded.clear()
    old_token = album.token
    again = add(URL)
    assert again.pk == album.pk
    assert again.token != old_token
    run_job()
    assert youtube.downloaded == [SONGS[2]]
    (folder,) = music_dir.iterdir()
    (file,) = folder.glob("*.m4a")
    assert MP4(file)["trkn"] == [(3, 3)]
    # and all of it, when asked for
    fake_utunes.land(2)
    music_poll()
    youtube.downloaded.clear()
    add(URL, again=True)
    run_job()
    assert youtube.downloaded == SONGS
    with pytest.raises(MusicError, match="on its way already"):
        add(URL, again=True)


def lookup_again(youtube):
    """forget the listing that was kept"""
    # pylint: disable=import-outside-toplevel
    from common.src.ta_redis import RedisArchivist

    RedisArchivist().del_message(f"music:preview:{ALBUM}")
    youtube.read.clear()


def test_cover(youtube, music_dir):
    """from the first song, or else the largest that exists"""
    listed = "https://i9.ytimg.com/s_p/A/large.jpg?s=1"
    assert preview(URL)["cover_url"] == listed
    art = "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj"
    youtube.infos[SONGS[0]] = {"thumbnails": [{"url": art}]}
    album = add(URL)
    run_job()
    album.refresh_from_db()
    assert album.cover_url == art


def test_listing_is_kept(youtube):
    preview(URL)
    preview(URL)
    assert len(youtube.read) == 1


def test_browse_link(youtube):
    """leads to the playlist of the album, which is what is recorded"""
    browse = "https://music.youtube.com/browse/MPREb_4pL8gzRtw1p"
    youtube.listings[browse] = listing()
    assert preview(browse)["source_id"] == ALBUM
    # with True yt-dlp returns the redirect itself, without songs
    assert youtube.requests[0]["extract_flat"] == "in_playlist"


def test_song_and_playlist(youtube, fake_utunes, music_dir):
    """songs that aren't added as an album keep the album they're from"""
    song = entry(SONGS[0], "Single", track="Single", thumbnail="https://x")
    youtube.listings[f"https://www.youtube.com/watch?v={SONGS[0]}"] = song
    youtube.infos[SONGS[0]] = {"track": "Single", "album": "Single"}
    single = add(f"https://youtu.be/{SONGS[0]}")
    assert (single.kind, single.title, single.cover_url) == (
        "song",
        "Single",
        "https://x",
    )
    run_job()
    (folder,) = music_dir.iterdir()
    (file,) = folder.iterdir()
    assert MP4(file)["trkn"] == [(1, 1)]
    assert file.name == f"01 Single [{SONGS[0]}].m4a"
    single.refresh_from_db()
    assert single.artist == "Miles Davis"
    assert MP4(file)["aART"] == ["Miles Davis"]
    # downloaded again, the artists of the record don't become one
    shutil.rmtree(folder)
    handoff.poll()
    MusicAlbum.objects.update(status=AlbumStatus.RETURNED)
    present.apply_action(single.pk, "retry")
    run_job()
    (file,) = music_dir.glob("*/*.m4a")
    assert MP4(file)["aART"] == ["Miles Davis"]

    several = listing(PLAYLIST, "Road trip")
    several["entries"][1].update(channel=None, uploader=None, duration=None)
    several["entries"].append({"id": None})
    several["thumbnails"] = []
    youtube.listings[f"https://www.youtube.com/playlist?list={PLAYLIST}"] = (
        several
    )
    # a video that isn't music, by nobody
    youtube.infos[SONGS[1]] = {
        "track": None,
        "title": "Slide practice",
        "artists": None,
        "album": None,
        "release_year": None,
        "duration": None,
        "thumbnail": None,
    }
    playlist = add(PLAYLIST)
    assert (playlist.artist, str(playlist)) == ("", "Road trip")
    # the first song was had as a single
    assert [t.youtube_id for t in playlist.tracks.all()] == [SONGS[1]]
    run_job()
    playlist.refresh_from_db()
    folder = download.folder_name(playlist)
    (file,) = (music_dir / folder).iterdir()
    # utunes would take a number in front for the track number
    assert file.name == f"[{SONGS[1]}] Slide practice.m4a"
    tags = MP4(file)
    assert tags["\xa9nam"] == ["Slide practice"]
    for name in ("trkn", "aART", "\xa9ART", "\xa9alb", "\xa9day", "covr"):
        assert name not in tags


def test_various_artists_and_nobody(youtube):
    several = listing()
    several["entries"][1]["channel"] = "Someone Else"
    youtube.listings[f"https://www.youtube.com/playlist?list={ALBUM}"] = (
        several
    )
    assert preview(URL)["artist"] == "Various Artists"
    lookup_again(youtube)
    for item in several["entries"]:
        item["channel"] = "Release - Topic"
    assert preview(URL)["artist"] == ""


def test_artist_from_the_first_song(youtube, music_dir, monkeypatch):
    """YouTube has a stand-in channel for artists without one"""
    url = f"https://www.youtube.com/playlist?list={ALBUM}"
    for item in youtube.listings[url]["entries"]:
        item["channel"] = "Release - Topic"
    youtube.infos[SONGS[1]] = {"artists": ["Bill Evans"]}
    monkeypatch.setattr(handoff, "load", lambda: load().__class__(*[""] * 5))
    album = add(URL)
    run_job()
    album.refresh_from_db()
    assert album.artist == "Miles Davis"
    for name in visible(music_dir / download.folder_name(album))[:2]:
        song = MP4(music_dir / download.folder_name(album) / name)
        assert song["aART"] == ["Miles Davis"]


@pytest.mark.parametrize(
    "found,error,message",
    [
        (None, "Private playlist", "Private playlist"),
        (None, None, "not found on YouTube"),
        ({"id": ALBUM, "entries": []}, None, "no songs in it"),
        (
            {
                "id": ALBUM,
                "entries": [entry(f"id{i}", "x") for i in range(501)],
            },
            None,
            "more than 500 songs",
        ),
    ],
)
def test_unreadable(youtube, found, error, message):
    url = f"https://www.youtube.com/playlist?list={ALBUM}"
    youtube.listings[url], youtube.errors[url] = found, error
    with pytest.raises(MusicError, match=message):
        preview(URL)


def test_youtube_is_away(youtube, music_dir, admin_client):
    """a bot check or no network: say so, for the preview and the add"""
    url = f"https://www.youtube.com/playlist?list={ALBUM}"
    youtube.listings[url] = None
    youtube.errors[url] = ConnectionError(YtWrap.BOT_ERROR_LOG)
    for path in ("/api/music/preview/", "/api/music/"):
        bad = admin_client.post(path, {"url": URL}, format="json")
        assert bad.status_code == 400
        assert bad.json()["error"] == YtWrap.BOT_ERROR_LOG


# downloads that don't work


def test_failed_song(youtube, fake_utunes, music_dir):
    """tried again, then a person decides"""
    youtube.errors[SONGS[1]] = "Video unavailable"
    album = add(URL)
    job = run_job()
    assert job.status == JobStatus.QUEUED
    album.refresh_from_db()
    assert album.status == AlbumStatus.DOWNLOADING
    job = run_job(attempts=1)
    assert job.status == JobStatus.FAILED
    assert job.error == (
        "1 of 2 songs could not be downloaded: Video unavailable"
    )
    album.refresh_from_db()
    assert album.status == AlbumStatus.INCOMPLETE
    assert not fake_utunes.calls
    # hidden from utunes
    assert visible(music_dir) == [f".{album.token}"]
    assert youtube.downloaded == [SONGS[0]]
    (shown,) = present.albums_dicts([album])
    assert shown["actions"] == ["retry", "send", "remove"]

    # once more: only the song that is missing
    present.apply_action(album.pk, "retry")
    youtube.downloaded.clear()
    del youtube.errors[SONGS[1]]
    assert run_job().status == JobStatus.DONE
    assert youtube.downloaded == [SONGS[1]]


def test_send_what_is_there(youtube, fake_utunes, music_dir):
    youtube.errors[SONGS[1]] = "Video unavailable"
    album = add(URL)
    run_job(attempts=1)
    present.apply_action(album.pk, "send")
    music_poll()
    assert visible(music_dir) == [download.folder_name(album)]
    fake_utunes.land()
    music_poll()
    album.refresh_from_db()
    assert album.status == AlbumStatus.LANDED
    # the missing song was never had, so it can be added later
    assert preview(URL)["new_count"] == 1


def test_nothing_downloaded(youtube, music_dir):
    youtube.errors.update({song: "gone" for song in SONGS})
    album = add(URL)
    run_job(attempts=1)
    album.refresh_from_db()
    (shown,) = present.albums_dicts([album])
    assert shown["actions"] == ["retry", "remove"]
    present.apply_action(album.pk, "remove")
    assert visible(music_dir) == []
    album.refresh_from_db()
    assert album.status == AlbumStatus.REMOVED
    assert preview(URL)["new_count"] == 2


def test_lost_file_is_downloaded_again(youtube, fake_utunes, music_dir):
    youtube.errors[SONGS[1]] = "Video unavailable"
    album = add(URL)
    run_job(attempts=1)
    album.refresh_from_db()
    track = album.tracks.get(youtube_id=SONGS[0])
    (music_dir / f".{album.token}" / track.file_name).unlink()
    present.apply_action(album.pk, "retry")
    youtube.errors.clear()
    youtube.downloaded.clear()
    run_job()
    assert youtube.downloaded == SONGS[:2]
    assert "ingest_folder" in fake_utunes.names()


@pytest.mark.parametrize(
    "info,message",
    [
        ({"duration": 60}, "only 5 of 60 seconds arrived"),
        ({}, "not a MP4 file"),
    ],
)
def test_damaged_song(youtube, music_dir, tmp_path, info, message):
    youtube.infos[SONGS[0]] = info
    if not info:
        youtube.audio = tmp_path / "broken"
        youtube.audio.write_bytes(b"\0" * 64)
    album = add(URL)
    run_job(attempts=1)
    track = album.tracks.get(youtube_id=SONGS[0])
    assert track.status == TrackStatus.FAILED
    assert message in track.message
    assert not track.downloaded_at


def test_bot_check_holds_downloads(youtube, music_dir):
    youtube.errors[SONGS[1]] = ConnectionError(YtWrap.BOT_ERROR_LOG)
    album = add(URL)
    job = run_job()
    assert job.status == JobStatus.QUEUED
    assert job.not_before
    assert "bot" in str(job.progress)
    # the first song is kept
    assert album.tracks.get(youtube_id=SONGS[0]).downloaded_at


def test_stop(youtube, music_dir, monkeypatch):
    """stopped between two songs, or within one; can go on later"""
    album = add(URL)
    answers = iter([False, True])
    monkeypatch.setattr(
        "jobs.src.context.JobContext.is_stopped", lambda self: next(answers)
    )
    Job.objects.update(stop_requested=True)
    job = Job.objects.get()
    job.status = JobStatus.RUNNING
    job.save()
    execute(job.pk)
    assert not youtube.downloaded
    (shown,) = present.albums_dicts([album])
    assert shown["state"] == present.STOPPED
    assert shown["actions"] == ["retry", "remove"]

    present.apply_action(album.pk, "retry")
    answers = iter([True])
    assert run_job().status != JobStatus.FAILED
    assert not youtube.downloaded


def test_cut_off_when_complete(youtube, fake_utunes, music_dir):
    """killed after the rename: nothing is downloaded again"""
    youtube.errors[SONGS[1]] = "Video unavailable"
    album = add(URL)
    run_job()
    shown = music_dir / download.folder_name(album)
    (music_dir / f".{album.token}").rename(shown)
    youtube.errors.clear()
    youtube.downloaded.clear()
    assert run_job().status == JobStatus.DONE
    assert youtube.downloaded == [SONGS[1]]
    assert visible(music_dir) == [shown.name]
    assert fake_utunes.batches


def test_share_is_gone(youtube, music_dir):
    album = add(URL)
    music_dir.rmdir()
    job = run_job(attempts=1)
    assert job.status == JobStatus.FAILED
    assert "is not there" in job.error
    album.refresh_from_db()
    assert "is not there" in album.message


def test_job_without_work(youtube, music_dir, monkeypatch):
    album = add(URL)
    monkeypatch.delenv("TA_UTUNES_TOKEN")
    assert run_job(attempts=1).error == "not set up: TA_UTUNES_TOKEN"
    MusicAlbum.objects.update(status=AlbumStatus.LANDED)
    spec = get_spec("music_download")
    job = Job.objects.get()
    ctx = type("Ctx", (), {"job": job})
    assert spec.handler(ctx) == {"skipped": "nothing to download"}
    job.target_id = str(album.pk + 1)
    assert spec.handler(ctx) == {"skipped": "nothing to download"}


def test_owner_speed_and_names(youtube, music_dir, app_config, monkeypatch):
    """files belong to the user of the share; no name leaves the folder"""
    owned = []
    monkeypatch.setattr(download.os, "chown", lambda *args: owned.append(args))
    monkeypatch.setattr(download.EnvironmentSettings, "HOST_UID", 1000)
    monkeypatch.setattr(download.EnvironmentSettings, "HOST_GID", 1000)
    title = '../a/b: "c"\n' + "é" * 200
    youtube.infos[SONGS[0]] = {"track": title}
    album = add(URL)
    downloader = download.AlbumDownloader(album, load(), None)
    downloader.config["downloads"]["limit_speed"] = 10
    # pylint: disable=protected-access
    request = downloader._request(music_dir / "100%.m4a")
    assert request["ratelimit"] == 10240
    assert request["outtmpl"].endswith("100%%.m4a")
    monkeypatch.setattr(handoff, "load", lambda: load().__class__(*[""] * 5))
    run_job()
    assert len(owned) == 4
    (folder,) = music_dir.iterdir()
    name = min(visible(folder))
    assert name.startswith("01 _a_b_ _c__é")
    assert len(name.encode()) < 160
    assert download.safe_name(" ... ") == "untitled"


def test_no_cover(youtube, music_dir, monkeypatch):
    monkeypatch.setattr(download, "fetch_cover", lambda url: None)
    album = add(URL)
    MusicAlbum.objects.update(year=1960)
    monkeypatch.setattr(handoff, "load", lambda: load().__class__(*[""] * 5))
    run_job()
    folder = music_dir / download.folder_name(album)
    assert "cover.jpg" not in visible(folder)
    assert MP4(folder / visible(folder)[0])["\xa9day"] == ["1960"]


# the handoff


@pytest.fixture(name="album")
def fixture_album(youtube, fake_utunes):
    """an album that utunes has just been given"""
    # pylint: disable=unused-argument
    album = add(URL)
    run_job()
    album.refresh_from_db()
    return album


def step(album) -> MusicAlbum:
    """one poll"""
    music_poll()
    album.refresh_from_db()
    return album


def test_utunes_is_down(youtube, fake_utunes, music_dir):
    """the album waits; a lost answer doesn't make a second batch"""
    fake_utunes.instead["list_ingest_batches"] = requests.ConnectTimeout()
    album = add(URL)
    assert run_job().status == JobStatus.DONE
    album.refresh_from_db()
    assert album.status == AlbumStatus.READY
    assert album.message == "can't reach utunes: ConnectTimeout"
    # utunes starts the batch, but the answer is lost
    fake_utunes.instead.clear()
    fake_utunes.ingest_folder(
        f"/incoming/ta/{download.folder_name(album)}", handoff.note(album)
    )
    step(album)
    assert album.status == AlbumStatus.PROCESSING
    assert album.message == ""
    assert album.batch_id == 1
    assert "ingest_folder" not in fake_utunes.names()


@pytest.mark.parametrize(
    "instead,message",
    [
        ((502, "<html>"), "utunes gave no usable answer (HTTP 502)"),
        ((302, ""), "utunes gave no usable answer (HTTP 302)"),
        ((500, []), "utunes: HTTP 500"),
        ((502, {"ok": False, "error": "no Emby"}), "utunes: no Emby"),
    ],
)
def test_bad_answers(album, fake_utunes, instead, message):
    fake_utunes.instead["get_ingest_batch"] = instead
    step(album)
    assert (album.status, album.message) == (AlbumStatus.PROCESSING, message)


def test_wrong_token(album, monkeypatch):
    monkeypatch.setenv("TA_UTUNES_TOKEN", "ut_other")
    assert step(album).message == "utunes: Send an API token"
    assert "ut_other" not in repr(load())


def test_refused_prepare(album, fake_utunes):
    """a person has to look at it in utunes"""
    fake_utunes.batches[1]["status"] = "scanned"
    fake_utunes.instead["prepare_ingest_batch"] = (
        409,
        {"ok": False, "error": "no tracks"},
    )
    step(album)
    assert (album.status, album.message) == (
        AlbumStatus.REVIEW,
        "utunes could not prepare it: utunes: no tracks",
    )
    # said until a person has seen to it, also when utunes was away
    assert "no tracks" in step(album).message
    fake_utunes.instead["get_ingest_batch"] = requests.ConnectTimeout()
    assert "no tracks" in step(album).message
    fake_utunes.instead.clear()
    assert "no tracks" in step(album).message
    fake_utunes.batches[1]["status"] = "ready"
    assert step(album).message == ""


def test_own_trouble_is_shown(album, fake_utunes, music_dir):
    """not hidden by what utunes said before"""
    MusicAlbum.objects.update(
        status=AlbumStatus.REVIEW, message=f"{handoff.NOT_PREPARED}no tracks"
    )
    fake_utunes.land()
    music_dir.rename(music_dir.parent / "away")
    assert "is not there" in step(album).message


def test_prepare_fails_later(album, fake_utunes):
    batch = fake_utunes.batches[1]
    batch["status"] = "scanned"
    step(album)
    failed = {"status": "failed", "error": "disk full"}
    batch.update(status="scanned", job=failed)
    assert "disk full" in step(album).message


@pytest.mark.parametrize(
    "job,message",
    [
        ({"status": "running"}, ""),
        (
            {"status": "failed", "error": "boom"},
            "utunes stopped working on it: boom",
        ),
        ({"status": "cancelled"}, "utunes stopped working on it"),
        ({"status": "failed"}, "look there"),
    ],
)
def test_job_in_utunes(album, fake_utunes, job, message):
    fake_utunes.batches[1].update(status="adding", job=job)
    step(album)
    assert album.status == AlbumStatus.PROCESSING
    assert message in album.message


@pytest.mark.parametrize(
    "change_id,message",
    [(None, "discarded in utunes"), (7, "after some of it landed")],
)
def test_discarded(album, fake_utunes, music_dir, change_id, message):
    """TA keeps its copies; send again is a new batch"""
    batch = fake_utunes.batches[1]
    batch.update(status="discarded", change_id=change_id)
    del batch["track_list"]
    step(album)
    assert album.status == AlbumStatus.RETURNED
    assert message in album.message
    assert len(visible(music_dir)) == 1
    present.apply_action(album.pk, "send")
    step(album)
    assert (album.status, album.batch_id) == (AlbumStatus.PROCESSING, 2)
    assert visible(music_dir) == [download.folder_name(album)]


@pytest.mark.parametrize("case", ["missing", "someone else's"])
def test_batch_is_gone(album, fake_utunes, music_dir, case):
    if case == "missing":
        fake_utunes.instead["get_ingest_batch"] = (
            404,
            {"ok": False, "error": "no such batch"},
        )
    else:
        fake_utunes.batches[1]["note"] = "a CD"
        fake_utunes.land()
    step(album)
    assert (album.status, album.message) == (
        AlbumStatus.RETURNED,
        handoff.GONE,
    )
    assert len(visible(music_dir)) == 1


def test_send_again_without_copies(album, fake_utunes, music_dir):
    fake_utunes.batches[1]["status"] = "discarded"
    step(album)
    old = (album.token, album.status)
    (folder,) = music_dir.iterdir()
    folder.rename(music_dir.parent / "elsewhere")
    # only downloading them again helps, and that is a new handoff
    with pytest.raises(MusicError, match="send doesn't apply"):
        present.apply_action(album.pk, "send")
    present.apply_action(album.pk, "retry")
    album.refresh_from_db()
    assert old[0] != album.token
    assert run_job().status == JobStatus.DONE
    assert len(fake_utunes.batches) == 2


def test_ready_without_copies(youtube, fake_utunes, music_dir):
    """a restored database: the album doesn't wait for ever"""
    fake_utunes.instead["list_ingest_batches"] = requests.ConnectTimeout()
    album = add(URL)
    run_job()
    fake_utunes.instead.clear()
    (folder,) = music_dir.iterdir()
    # the share is away: that can change again
    music_dir.rename(music_dir.parent / "away")
    step(album)
    assert album.status == AlbumStatus.READY
    assert "is not there" in album.message
    (music_dir.parent / "away").rename(music_dir)
    folder.rename(music_dir.parent / "lost")
    step(album)
    assert (album.status, album.message) == (
        AlbumStatus.RETURNED,
        handoff.LOST,
    )
    assert "ingest_folder" not in fake_utunes.names()


def test_send_fails_when_the_folder_goes_at_that_moment(
    album, fake_utunes, music_dir, monkeypatch
):
    fake_utunes.batches[1]["status"] = "discarded"
    step(album)
    monkeypatch.setattr(
        present, "apply_edits", lambda _album, folder: shutil.rmtree(folder)
    )
    with pytest.raises(MusicError, match="songs are gone"):
        present.apply_action(album.pk, "send")
    assert MusicAlbum.objects.get().token == album.token


def test_slow_batch_does_not_hold_up_the_others(album, fake_utunes, youtube):
    song = entry(SONGS[2], "Other")
    youtube.listings[f"https://www.youtube.com/watch?v={SONGS[2]}"] = song
    other = add(SONGS[2])
    run_job()
    other.refresh_from_db()
    fake_utunes.batches[2]["status"] = "discarded"
    normal = fake_utunes.get_ingest_batch

    def slow(batch_id, limit, **_):
        if batch_id == 1:
            raise requests.ReadTimeout()
        return normal(batch_id, limit)

    fake_utunes.get_ingest_batch = slow
    step(album)
    other.refresh_from_db()
    assert album.message == "utunes didn't answer in time"
    assert other.status == AlbumStatus.RETURNED


@pytest.mark.parametrize(
    "error, asked", [(requests.ReadTimeout, 2), (requests.TooManyRedirects, 3)]
)
def test_hung_utunes(youtube, fake_utunes, music_dir, error, asked):
    """each timeout takes 20 seconds, and a person may be waiting"""
    for number in range(3):
        MusicAlbum.objects.create(
            source_id=f"PL{number}",
            title="Album",
            status=AlbumStatus.REVIEW,
            batch_id=1,
        )
    fake_utunes.instead["get_ingest_batch"] = error()
    assert handoff.poll() == 3
    assert fake_utunes.names().count("get_ingest_batch") == asked
    assert MusicAlbum.objects.exclude(message="").count() == asked


def test_slow_ones_go_last(youtube, fake_utunes, music_dir):
    """two batches that never answer don't keep the third one waiting"""
    normal = fake_utunes.get_ingest_batch
    for number in range(3):
        MusicAlbum.objects.create(
            source_id=f"PL{number}",
            title="Album",
            status=AlbumStatus.REVIEW,
            batch_id=number,
        )

    def slow(batch_id, limit, **_):
        if batch_id < 2:
            raise requests.ReadTimeout()
        return normal(batch_id, limit)

    fake_utunes.get_ingest_batch = slow
    fake_utunes.batches[2] = {"id": 2, "status": "discarded", "note": "x"}
    handoff.poll()
    last = MusicAlbum.objects.get(batch_id=2)
    assert last.status == AlbumStatus.REVIEW
    handoff.poll()
    last.refresh_from_db()
    assert last.status == AlbumStatus.RETURNED


@pytest.mark.parametrize("unset", [True, False])
def test_copies_stay_known_while_the_folder_is_away(
    album, fake_utunes, music_dir, monkeypatch, unset
):
    """with another token nobody would ever delete them"""
    fake_utunes.batches[1]["status"] = "discarded"
    step(album)
    away = music_dir.parent / "away"
    if unset:
        monkeypatch.setenv("TA_MUSIC_DIR", "")
    music_dir.rename(away)
    with pytest.raises(MusicError, match="is not there"):
        present.apply_action(album.pk, "retry")
    if not unset:
        with pytest.raises(MusicError, match="is not there"):
            present.apply_action(album.pk, "remove")
    away.rename(music_dir)
    monkeypatch.setenv("TA_MUSIC_DIR", str(music_dir))
    token = album.token
    album.refresh_from_db()
    assert (album.token, album.status) == (token, AlbumStatus.RETURNED)
    present.apply_action(album.pk, "remove")
    assert not list(music_dir.iterdir())


def test_landed_while_the_folder_is_away(album, fake_utunes, music_dir):
    """finished only when TA's copies are really gone"""
    fake_utunes.land()
    away = music_dir.parent / "away"
    music_dir.rename(away)
    step(album)
    assert album.status != AlbumStatus.LANDED
    assert "is not there" in album.message
    away.rename(music_dir)
    assert step(album).status == AlbumStatus.LANDED
    assert not list(music_dir.iterdir())


@pytest.mark.parametrize("left_out", [True, False])
def test_song_that_was_left_out(album, fake_utunes, music_dir, left_out):
    """a decision made in utunes: TA's copy goes, the record says why"""
    fake_utunes.batches[1]["track_list"][1]["left_out"] = left_out
    fake_utunes.land(only=1)
    step(album)
    assert album.status == AlbumStatus.LANDED
    assert visible(music_dir) == []
    first, second = album.tracks.all()
    assert first.status == TrackStatus.LANDED
    assert second.status == TrackStatus.NOT_LANDED
    assert ("left out" in second.message) is left_out
    assert second.downloaded_at


def test_song_utunes_never_got(album, fake_utunes, music_dir):
    """nothing is deleted while a song isn't accounted for"""
    fake_utunes.batches[1]["track_list"].pop()
    fake_utunes.land()
    step(album)
    assert album.status == AlbumStatus.RETURNED
    assert album.message == "utunes did not take: Title 2"
    assert len(visible(music_dir)) == 1


def test_some_songs_land_first(album, fake_utunes, music_dir):
    fake_utunes.land(only=1)
    fake_utunes.batches[1]["status"] = "ready"
    step(album)
    first, second = album.tracks.all()
    landed_at = first.landed_at
    assert (first.status, second.status) == ("landed", "downloaded")
    assert album.status == AlbumStatus.REVIEW
    assert len(visible(music_dir)) == 1
    fake_utunes.land()
    step(album)
    assert album.tracks.first().landed_at == landed_at
    assert album.status == AlbumStatus.LANDED


def test_copies_cannot_be_deleted(album, fake_utunes, music_dir, monkeypatch):
    """tried again until it works"""
    fake_utunes.land()

    def busy(_folder):
        raise OSError("share is busy")

    with monkeypatch.context() as patch:
        patch.setattr(download.shutil, "rmtree", busy)
        step(album)
    assert album.status != AlbumStatus.LANDED
    assert album.message == "share is busy"
    step(album)
    assert album.status == AlbumStatus.LANDED
    assert visible(music_dir) == []


def test_poll_waits_its_turn(album):
    with music_lock():
        assert music_poll() == 0


def test_long_names_keep_the_token():
    album = MusicAlbum(title="x" * 300)
    assert len(handoff.note(album)) == 200
    assert handoff.note(album).endswith(f"[{album.token}]")


# the connection


def test_connection(fake_utunes, monkeypatch):
    assert present.test() == {
        "ok": True,
        "version": "1.2",
        "can_approve": True,
        "error": None,
    }
    fake_utunes.instead[""] = (200, {"ok": True, "operations": []})
    assert "music:ingest" in present.test()["error"]
    with pytest.raises(UtunesError):
        UtunesClient(load()).test()
    monkeypatch.delenv("TA_UTUNES_URL")
    assert present.test()["error"] == "set TA_UTUNES_URL first"


def test_defaults(monkeypatch):
    for name in ("DIR", "UTUNES_PATH", "UTUNES_URL", "UTUNES_WEB_URL"):
        monkeypatch.delenv(f"TA_{name}", raising=False)
    monkeypatch.setenv("TA_MUSIC_DIR", "/music")
    monkeypatch.setenv("TA_UTUNES_URL", "http://u")
    config = load()
    assert config.utunes_path == "/music"
    assert config.web_url == "http://u"
    assert config.batch_url(None) is None


def test_remove_when_not_set_up(youtube, music_dir, monkeypatch):
    """the record can still be tidied up"""
    album = add(URL)
    Job.objects.all().delete()
    monkeypatch.delenv("TA_MUSIC_DIR")
    album.tracks.update(status=TrackStatus.DOWNLOADED)
    with pytest.raises(MusicError, match="can't delete its copies"):
        present.apply_action(album.pk, "remove")
    album.tracks.update(status=TrackStatus.WANTED)
    present.apply_action(album.pk, "remove")
    assert set(MusicTrack.objects.values_list("status", flat=True)) == {
        TrackStatus.REMOVED
    }


# the API


def test_api(youtube, fake_utunes, admin_client):
    setup = admin_client.get("/api/music/setup/").json()
    assert setup["ready"] and setup["folder_ok"]
    assert "ut_secret" not in str(setup)
    assert admin_client.post("/api/music/setup/").json()["ok"]

    body = {"url": URL}
    found = admin_client.post("/api/music/preview/", body, format="json")
    assert found.json()["new_count"] == 2
    created = admin_client.post("/api/music/", body, format="json")
    assert created.status_code == 201
    album_id = created.json()["id"]
    assert created.json()["job"]["type"] == "music_download"
    assert created.json()["state"] == "downloading"
    for path in ("/api/music/", "/api/music/preview/"):
        bad = admin_client.post(path, {"url": "x"}, format="json")
        assert bad.status_code == 400
        assert "not a link" in bad.json()["error"]

    run_job()
    assert admin_client.post("/api/music/check/").status_code == 204
    one = admin_client.get(f"/api/music/{album_id}/").json()
    assert one["utunes_url"] == "https://utunes.example/ingest/1/"
    assert [t["status"] for t in one["tracks"]] == ["downloaded"] * 2
    assert admin_client.get("/api/music/0/").status_code == 404

    def action(pk, name):
        return admin_client.post(
            f"/api/music/{pk}/actions/", {"action": name}, format="json"
        )

    assert action(0, "retry").status_code == 404
    refused = action(album_id, "remove")
    assert refused.status_code == 400
    assert "doesn't apply" in refused.json()["error"]
    fake_utunes.batches[1]["status"] = "discarded"
    admin_client.post("/api/music/check/")
    assert action(album_id, "remove").json()["state"] == "removed"

    def total(query):
        return admin_client.get(f"/api/music/?{query}").json()["paginate"][
            "total"
        ]

    assert total("") == total("q=davis+title") == total(f"q={SONGS[0]}") == 1
    assert total("q=nothing") == total("open=true") == 0
    assert admin_client.get("/api/music/?page=1").json()["data"]


def test_api_not_set_up(admin_client, user_client, monkeypatch):
    for name in ("TA_MUSIC_DIR", "TA_UTUNES_URL", "TA_UTUNES_TOKEN"):
        monkeypatch.delenv(name, raising=False)
    setup = admin_client.get("/api/music/setup/").json()
    assert not setup["ready"] and not setup["folder_ok"]
    refused = admin_client.post("/api/music/", {"url": URL}, format="json")
    assert "TA_MUSIC_DIR" in refused.json()["error"]
    assert user_client.get("/api/music/").status_code == 403


def test_cancelled_is_not_an_error():
    """DownloadCancelled is what yt-dlp passes through"""
    assert issubclass(
        yt_dlp.utils.DownloadCancelled, yt_dlp.utils.YoutubeDLError
    )
    assert answer(200, {}).json() == {}
