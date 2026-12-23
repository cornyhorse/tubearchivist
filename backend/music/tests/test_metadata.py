"""metadata that a person changes, up to the files that utunes gets"""

import shutil

import pytest
from music.models import AlbumStatus, MusicAlbum, MusicTrack
from music.src import download, handoff, present
from music.src.lookup import MusicError, add, preview
from music.src.metadata import effective, set_edits
from music.src.settings import load
from music.tests.conftest import ALBUM, PLAYLIST, SONGS, entry, listing
from music.tests.test_music import URL, lookup_again, run_job
from mutagen.mp4 import MP4

pytestmark = pytest.mark.django_db
EDITS = {
    "album": {
        "album": "Kind of Blue (Legacy)",
        "album_artist": "Miles Davis Sextet",
        "year": 1997,
        "genre": "Jazz",
    },
    "tracks": [
        {
            "youtube_id": SONGS[1],
            "title": "Freddie",
            "artists": ["Miles", "Wynton Kelly"],
            "track": 7,
            "genre": "",
        }
    ],
}


def tags_of(folder, youtube_id: str) -> dict:
    """the tags in the file of a song"""
    (file,) = folder.glob(f"*/*{youtube_id}*.m4a")
    song = MP4(file)
    return {
        key: song.get(atom)
        for key, atom in {
            "title": "\xa9nam",
            "artists": "\xa9ART",
            "album": "\xa9alb",
            "album_artist": "aART",
            "year": "\xa9day",
            "genre": "\xa9gen",
            "track": "trkn",
            "cover": "covr",
        }.items()
    }


def test_changed_before_the_download(
    youtube, fake_utunes, music_dir, admin_client
):
    """a song counts before its album, and that before YouTube"""
    added = admin_client.post(
        "/api/music/", {"url": URL, "edits": EDITS}, format="json"
    )
    assert added.status_code == 201
    assert added.json()["edits"] == EDITS["album"]
    run_job()
    first = tags_of(music_dir, SONGS[0])
    assert first.pop("cover")
    assert first == {
        "title": ["Title 1"],
        "artists": ["Miles Davis", "Bill Evans"],
        "album": ["Kind of Blue (Legacy)"],
        "album_artist": ["Miles Davis Sextet"],
        "year": ["1997"],
        "genre": ["Jazz"],
        "track": [(1, 2)],
    }
    second = tags_of(music_dir, SONGS[1])
    assert second["title"] == ["Freddie"]
    assert second["artists"] == ["Miles", "Wynton Kelly"]
    # an empty field is no change; 7 of 2 songs can't be
    assert (second["genre"], second["track"]) == (["Jazz"], [(7, 0)])

    # the record has both, and finds it by either name
    album = MusicAlbum.objects.get()
    detail = admin_client.get(f"/api/music/{album.pk}/").json()
    assert (detail["title"], detail["editable"]) == ("Kind Of Blue", False)
    song = detail["tracks"][1]
    assert (song["tags"]["title"], song["edits"]["title"]) == (
        "Title 2",
        "Freddie",
    )
    for query in ("legacy", "sextet", "freddie", "wynton", "title kind"):
        assert present.find(query).count() == 1, query
    assert present.find("coltrane").count() == 0


def test_only_while_ta_has_the_songs(
    youtube, fake_utunes, music_dir, admin_client
):
    """in review they are utunes' own; what comes back can be changed"""
    album = add(URL)
    run_job()
    url = f"/api/music/{album.pk}/edits/"
    refused = admin_client.put(url, EDITS, format="json")
    assert refused.status_code == 400
    assert "change them in utunes" in refused.json()["error"]
    assert tags_of(music_dir, SONGS[0])["genre"] is None

    fake_utunes.batches[1]["status"] = "discarded"
    handoff.poll()
    changed = admin_client.put(url, EDITS, format="json")
    assert changed.status_code == 200
    assert changed.json()["tracks"][1]["edits"]["track"] == 7
    present.apply_action(album.pk, "send")
    assert tags_of(music_dir, SONGS[1])["title"] == ["Freddie"]
    assert tags_of(music_dir, SONGS[1])["cover"]

    # taken back: as YouTube has it, also what it has nothing for
    handoff.poll()
    fake_utunes.batches[2]["status"] = "discarded"
    handoff.poll()
    assert admin_client.put(url, {}, format="json").json()["edits"] == {}
    present.apply_action(album.pk, "send")
    song = tags_of(music_dir, SONGS[1])
    assert (song["title"], song["genre"]) == (["Title 2"], None)
    assert song["track"] == [(2, 2)]


def test_changed_while_it_downloads(
    youtube, fake_utunes, music_dir, monkeypatch
):
    """the job must not write over it with what it had read before"""
    album = add(URL)
    normal = download.write_tags

    def write(*args):
        normal(*args)
        set_edits(album.pk, EDITS)

    monkeypatch.setattr(download, "write_tags", write)
    run_job()
    album.refresh_from_db()
    assert album.edits == EDITS["album"]
    assert tags_of(music_dir, SONGS[0])["album"] == ["Kind of Blue (Legacy)"]
    assert tags_of(music_dir, SONGS[1])["title"] == ["Freddie"]


def test_changed_while_a_song_fails(
    youtube, fake_utunes, music_dir, monkeypatch
):
    youtube.errors[SONGS[1]] = "unavailable"
    album = add(URL)
    normal = download.write_tags

    def write(*args):
        normal(*args)
        set_edits(album.pk, EDITS)

    monkeypatch.setattr(download, "write_tags", write)
    run_job(attempts=1)
    album.refresh_from_db()
    assert album.status == AlbumStatus.INCOMPLETE
    assert album.edits == EDITS["album"]


def test_playlist_made_an_album(youtube, fake_utunes, music_dir):
    """one artist, one year and numbers, or utunes makes several of it"""
    several = listing(PLAYLIST, "Road trip")
    youtube.listings[f"https://www.youtube.com/playlist?list={PLAYLIST}"] = (
        several
    )
    album = add(PLAYLIST, edits={"album": {"album": "Road Trip"}})
    run_job()
    for number, youtube_id in enumerate(SONGS[:2], start=1):
        song = tags_of(music_dir, youtube_id)
        assert song["album"] == ["Road Trip"]
        assert song["album_artist"] == ["Various Artists"]
        assert (song["year"], song["track"]) == (None, [(number, 2)])
    # another change leaves the songs on the albums they are from
    track = album.tracks.first()
    album.edits = {"genre": "Jazz"}
    tags = effective(album, track)
    assert (tags["album"], tags["genre"]) == ("Kind Of Blue", "Jazz")
    assert tags["track"] == 0


def test_added_again(youtube, fake_utunes, music_dir):
    """what was changed the last time is offered, and kept unless replaced"""
    assert preview(URL)["edits"] == {"album": {}, "tracks": []}
    album = add(URL, edits=EDITS)
    run_job()
    fake_utunes.land()
    handoff.poll()
    lookup_again(youtube)
    assert preview(URL)["year"] == 1959
    kept = preview(URL)["edits"]
    assert kept["album"] == EDITS["album"]
    assert kept["tracks"][0]["title"] == "Freddie"
    add(URL, again=True)
    album.refresh_from_db()
    assert album.edits == EDITS["album"]
    MusicAlbum.objects.update(status=AlbumStatus.LANDED)
    add(URL, again=True, edits={})
    album.refresh_from_db()
    assert album.edits == {}
    assert not MusicTrack.objects.exclude(edits={}).exists()


def test_song_that_came_with_a_single(youtube, fake_utunes, music_dir):
    """the page shows it too; a change of it is not in the way"""
    single = entry(SONGS[1], "Title 2")
    youtube.listings[f"https://www.youtube.com/watch?v={SONGS[1]}"] = single
    add(SONGS[1])
    run_job()
    album = add(URL, edits=EDITS)
    assert [t.youtube_id for t in album.tracks.all()] == [SONGS[0]]
    assert album.edits == EDITS["album"]


def test_share_without_owners(youtube, fake_utunes, music_dir, monkeypatch):
    album = back_from_utunes(fake_utunes)
    set_edits(album.pk, EDITS)

    def refuse(*_args):
        raise PermissionError("not permitted")

    monkeypatch.setattr("music.src.tags.os.chown", refuse)
    present.apply_action(album.pk, "send")
    assert tags_of(music_dir, SONGS[1])["title"] == ["Freddie"]


def test_downloaded_by_the_version_before(youtube, fake_utunes, music_dir):
    """its tags are read from the file, so that a change can be undone"""
    album = add(URL)
    run_job()
    fake_utunes.batches[1]["status"] = "discarded"
    handoff.poll()
    MusicTrack.objects.update(tags={})
    set_edits(album.pk, {"album": {"album": "Other"}})
    present.apply_action(album.pk, "send")
    track = MusicTrack.objects.get(youtube_id=SONGS[1])
    assert track.tags == {
        "title": "Title 2",
        "artists": ["Miles Davis", "Bill Evans"],
        "album": "Kind Of Blue",
        "album_artist": "Miles Davis",
        "year": 1959,
        "track": 2,
        "total": 2,
    }
    assert tags_of(music_dir, SONGS[1])["album"] == ["Other"]


def test_file_is_damaged(youtube, fake_utunes, music_dir):
    """it says so, and the folder keeps a token that the album knows"""
    album = add(URL)
    run_job()
    fake_utunes.batches[1]["status"] = "discarded"
    handoff.poll()
    (folder,) = music_dir.iterdir()
    first, second = sorted(folder.glob("*.m4a"))
    kept = music_dir.parent / "kept.m4a"
    shutil.copyfile(second, kept)
    second.write_bytes(b"no music")
    with pytest.raises(MusicError, match="Title 2"):
        present.apply_action(album.pk, "send")
    album.refresh_from_db()
    assert folder.is_dir() and album.token in folder.name
    # a file that is gone is for utunes' answer to tell
    second.unlink()
    present.apply_action(album.pk, "send")
    assert first.name in [f.name for f in music_dir.glob("*/*.m4a")]


def back_from_utunes(fake_utunes) -> MusicAlbum:
    """an album that was discarded there"""
    album = add(URL)
    run_job()
    fake_utunes.batches[1]["status"] = "discarded"
    handoff.poll()
    album.refresh_from_db()
    return album


def test_record_cant_be_saved(youtube, fake_utunes, music_dir, monkeypatch):
    """after the rename; the folder gets the name back that is known"""
    album = back_from_utunes(fake_utunes)
    normal = MusicAlbum.save

    def fail(self, *args, **kwargs):
        if self.status == AlbumStatus.READY:
            raise OSError("no space")
        return normal(self, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(MusicAlbum, "save", fail)
        with pytest.raises(MusicError, match="no space"):
            present.apply_action(album.pk, "send")
    (folder,) = music_dir.iterdir()
    assert album.token in folder.name
    present.apply_action(album.pk, "send")
    album.refresh_from_db()
    (folder,) = music_dir.iterdir()
    assert album.token in folder.name


def test_undone_after_a_failure(youtube, fake_utunes, music_dir):
    """the first song was changed already; YouTube's tags are kept before"""
    album = back_from_utunes(fake_utunes)
    MusicTrack.objects.update(tags={})
    set_edits(album.pk, {"album": {"album": "Other"}})
    (folder,) = music_dir.iterdir()
    last = sorted(folder.glob("*.m4a"))[-1]
    normal = download.change_tags

    def fail(path, tags):
        if path == last:
            raise download.MutagenError("no answer")
        normal(path, tags)

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(download, "change_tags", fail)
        with pytest.raises(MusicError, match="Title 2: no answer"):
            present.apply_action(album.pk, "send")
    assert tags_of(music_dir, SONGS[0])["album"] == ["Other"]
    set_edits(album.pk, {})
    present.apply_action(album.pk, "send")
    for youtube_id in SONGS[:2]:
        assert tags_of(music_dir, youtube_id)["album"] == ["Kind Of Blue"]


def test_old_song_cant_be_read(youtube, fake_utunes, music_dir):
    """one is damaged, one is gone; only the damaged one is in the way"""
    album = back_from_utunes(fake_utunes)
    MusicTrack.objects.update(tags={})
    (folder,) = music_dir.iterdir()
    first, second = sorted(folder.glob("*.m4a"))
    second.unlink()
    good = first.read_bytes()
    first.write_bytes(b"no music")
    with pytest.raises(MusicError, match="Title 1"):
        present.apply_action(album.pk, "send")
    first.write_bytes(good)
    present.apply_action(album.pk, "send")
    assert MusicTrack.objects.get(youtube_id=SONGS[0]).tags["year"] == 1959


def test_stopped_while_writing(youtube, fake_utunes, music_dir, monkeypatch):
    """there is only one copy of a song: it is replaced, never changed"""
    album = back_from_utunes(fake_utunes)
    set_edits(album.pk, EDITS)
    (folder,) = music_dir.iterdir()
    before = {f.name: f.read_bytes() for f in folder.iterdir()}

    def fail(self, *_args, **_kwargs):
        with open(self.filename, "wb") as file:
            file.write(b"half")
        raise OSError("disk full")

    monkeypatch.setattr(MP4, "save", fail)
    with pytest.raises(MusicError, match="disk full"):
        present.apply_action(album.pk, "send")
    assert before == {f.name: f.read_bytes() for f in folder.iterdir()}


def test_not_metadata(youtube, music_dir, admin_client):
    for edits in (
        {"album": {"year": 12}},
        {"tracks": [{"title": "no id"}]},
        {"tracks": [{"youtube_id": SONGS[0], "track": 0}]},
        {"tracks": [{"youtube_id": "no-such-song", "title": "x"}]},
        {"album": {"nickname": "x"}},
        {"songs": []},
        ["album"],
    ):
        bad = admin_client.post(
            "/api/music/", {"url": ALBUM, "edits": edits}, format="json"
        )
        assert bad.status_code == 400
    assert not MusicAlbum.objects.exists()
    gone = admin_client.put("/api/music/99/edits/", {}, format="json")
    assert gone.status_code == 404


def test_stopped_before_the_status_was_saved(
    youtube, fake_utunes, music_dir, monkeypatch
):
    """the folder has its last name already, a change still gets into it"""
    album = add(URL)
    normal = MusicAlbum.save

    def crash(self, *args, **kwargs):
        if self.status == AlbumStatus.READY:
            # nothing can put the name back when the container stops
            patch.setattr(download.os, "replace", lambda *_: None)
            raise SystemExit
        return normal(self, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(MusicAlbum, "save", crash)
        with pytest.raises(SystemExit):
            run_job()
    assert len(list(music_dir.glob("[!.]*/*.m4a"))) == 2
    set_edits(album.pk, EDITS)
    album.refresh_from_db()
    download.complete(album, load())
    assert tags_of(music_dir, SONGS[1])["title"] == ["Freddie"]
