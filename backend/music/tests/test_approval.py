"""finished metadata that is approved in utunes, and what utunes asks"""

from contextlib import contextmanager

import pytest
import requests
from jobs.src.locks import LockBusy
from music.models import AlbumStatus, ApprovalState, MusicAlbum, MusicTrack
from music.src import approval, metadata, utunes
from music.src.approval import finished_tags
from music.src.lookup import MusicError, add
from music.src.settings import load
from music.src.utunes import UtunesClient
from music.tests.conftest import PLAYLIST, SONGS, entry, listing
from music.tests.test_music import URL, run_job, step
from mutagen.mp4 import MP4

pytestmark = pytest.mark.django_db
FINISHED = {"library_id": "j1", "library": "Jazz"}
GENRE = {"album": {"genre": "Jazz - Trombone; Jazz"}, "tracks": []}
APPROVE = "approve_ingest_batch"
PREPARE = "prepare_ingest_batch"


def handed_over(fake_utunes, edits=None, finished=None) -> MusicAlbum:
    """an album that utunes has scanned"""
    album = add(URL, edits=edits or GENRE, finished=finished or FINISHED)
    run_job()
    album.refresh_from_db()
    assert album.status == AlbumStatus.PROCESSING
    fake_utunes.batches[album.batch_id]["status"] = "scanned"
    fake_utunes.calls.clear()
    return album


@pytest.fixture(autouse=True)
def fixture_youtube_always(youtube):
    """every album here comes from the fake YouTube"""
    # pylint: disable=unused-argument


def sent(fake_utunes) -> list[dict]:
    """what TA sent to have it approved"""
    return [body for name, body in fake_utunes.calls if name == APPROVE]


def refuse(fake_utunes, *problems, status=409, **details):
    """utunes refuses the approval; problems: (file_id, field, reason)"""
    tracks = [
        {
            "file_id": file_id,
            "name": "x",
            "problems": [{"field": field, "reason": reason}],
        }
        for file_id, field, reason in problems
    ]
    if tracks:
        details["tracks"] = tracks
    body = {"ok": False, "error": "Nothing was approved"}
    if details:
        body["details"] = details
    fake_utunes.instead[APPROVE] = (status, body)


def once(fake_utunes, change):
    """call change() after the first approval was refused"""
    operation, instead = fake_utunes.get_ingest_batch, []

    def read(**arguments):
        if sent(fake_utunes) and not instead:
            instead.append(fake_utunes.instead.pop(APPROVE, None))
            change()
        return operation(**arguments)

    fake_utunes.get_ingest_batch = read


def test_choice_is_off(youtube, fake_utunes):
    """as before: a person approves it in utunes"""
    album = add(URL, edits=GENRE)
    run_job()
    album.refresh_from_db()
    fake_utunes.batches[1]["status"] = "scanned"
    fake_utunes.calls.clear()
    step(album)
    assert (album.status, album.finished, album.approval) == ("review", {}, "")
    assert fake_utunes.names() == ["get_ingest_batch", PREPARE]


def test_approved(fake_utunes, music_dir):
    """sent, approved, prepared; a person only has to land it"""
    album = handed_over(
        fake_utunes, finished={**FINISHED, "folder": "/m/jazz"}
    )
    step(album)
    assert (album.status, album.message) == (AlbumStatus.REVIEW, "")
    assert album.approval == ApprovalState.APPROVED
    assert fake_utunes.names() == ["get_ingest_batch", APPROVE, PREPARE]
    common = {
        "artist": ["Miles Davis", "Bill Evans"],
        "album_artist": ["Miles Davis"],
        "album": "Kind Of Blue",
        "genre": ["Jazz - Trombone", "Jazz"],
        "year": 1959,
    }
    assert sent(fake_utunes) == [
        {
            "batch_id": 1,
            "library_id": "j1",
            "folder": "/m/jazz",
            "tracks": [
                {
                    "file_id": number,
                    "seen": f"seen{number}",
                    "tags": {
                        "title": f"Title {number + 1}",
                        "track": number + 1,
                        **common,
                    },
                }
                for number in (0, 1)
            ],
        }
    ]
    # a change in utunes afterwards is the person's
    fake_utunes.batches[1]["status"] = "scanned"
    fake_utunes.batches[1]["track_list"][0].update(approved=False, seen="x")
    step(album)
    assert album.status == AlbumStatus.REVIEW
    fake_utunes.land()
    assert step(album).status == AlbumStatus.LANDED
    assert "land_ingest_batch" not in fake_utunes.names()
    assert len(sent(fake_utunes)) == 1
    assert not list(music_dir.iterdir())
    # the next time it is off again
    assert not add(URL, again=True).finished


def test_what_is_sent(youtube):
    """only what is known, and a semicolon stays in a name"""
    album = MusicAlbum(
        title="x", edits={"album_artist": "AC;DC"}, finished=FINISHED
    )
    track = MusicTrack(
        tags={
            "title": " One; two\n\x07",
            "artists": ["AC;DC", "\u200b", " "],
            "album": None,
            "track": 0,
            "year": None,
            "genre": " ; ",
        },
        edits={"disc": 2},
    )
    assert finished_tags(album, track) == {
        "title": "One; two",
        "artist": ["AC;DC"],
        "album_artist": ["AC;DC"],
        "disc": 2,
    }


def test_title_with_semicolon(youtube, fake_utunes):
    youtube.infos[SONGS[0]] = {"track": "Medley: So What; All Blues"}
    step(handed_over(fake_utunes))
    (request,) = sent(fake_utunes)
    assert request["tracks"][0]["tags"]["title"] == (
        "Medley: So What; All Blues"
    )


def test_more_than_one_disc(fake_utunes, music_dir):
    """in the file as well: utunes may not get to approve it"""
    songs = [{"youtube_id": SONGS[1], "disc": 2, "track": 1}]
    album = handed_over(fake_utunes, edits={**GENRE, "tracks": songs})
    (file,) = music_dir.glob(f"*/*{SONGS[1]}*.m4a")
    assert MP4(file)["disk"] == [(2, 0)]
    step(album)
    assert sent(fake_utunes)[0]["tracks"][1]["tags"]["disc"] == 2


@pytest.mark.parametrize("no_genre", [True, False])
def test_flags(fake_utunes, no_genre):
    finished = {**FINISHED, "no_genre": no_genre, "placeholders_ok": True}
    step(handed_over(fake_utunes, {"album": {}, "tracks": []}, finished))
    (request,) = sent(fake_utunes)
    assert request.get("no_genre", False) == no_genre
    assert request["placeholders_ok"] is True
    assert "genre" not in request["tracks"][0]["tags"]


def test_genre_or_none(youtube, fake_utunes):
    """not both, also for a single song"""
    no_genre = {**FINISHED, "no_genre": True}
    song = {"tracks": [{"youtube_id": SONGS[0], "genre": "Jazz"}]}
    for edits in (GENRE, song):
        with pytest.raises(MusicError, match="not both"):
            add(URL, edits=edits, finished=no_genre)
    assert not MusicAlbum.objects.exists()


def test_token_without_the_scope(fake_utunes):
    """it was taken away since the choice was made"""
    album = handed_over(fake_utunes)
    fake_utunes.instead[APPROVE] = (
        403,
        {"ok": False, "error": "This token has no music:approve"},
    )
    step(album)
    assert fake_utunes.names()[-1] == PREPARE
    assert album.status == AlbumStatus.REVIEW
    assert album.approval == ApprovalState.GIVEN_UP
    assert album.approval_note == "utunes: This token has no music:approve"


@pytest.mark.parametrize(
    "problems,note",
    [
        (
            [(0, "genre", "missing"), (1, "genre", "missing")],
            "genre is missing (2 songs)",
        ),
        ([(1, "track", "missing")], "track number is missing"),
        ([(0, "title", "placeholder")], "title looks like a placeholder"),
        ([(0, "year", "guessed")], "year is only a guess of utunes"),
        # one that this version of TA doesn't know
        ([(0, None, "odd")], "a song odd"),
        # the one that needs a person counts
        (
            [(0, None, "changed"), (1, "title", "missing")],
            "title is missing",
        ),
    ],
)
def test_utunes_asks(fake_utunes, admin_client, problems, note):
    """the album waits on the Pending page and TA says why, once"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, *problems)
    step(album)
    assert fake_utunes.names() == ["get_ingest_batch", APPROVE, PREPARE]
    assert album.status == AlbumStatus.REVIEW
    assert (album.approval, album.approval_note) == ("given_up", note)
    shown = admin_client.get(f"/api/music/{album.pk}/").json()
    assert shown["approval_note"] == note
    assert shown["can_answer"] is True
    assert shown["problems"][0].keys() == {"youtube_id", "field", "reason"}
    assert shown["problems"][0]["youtube_id"] in SONGS
    fake_utunes.instead.clear()
    step(album)
    assert len(sent(fake_utunes)) == 1
    assert album.approval_note == note


def test_answer(fake_utunes, admin_client):
    """a person fills it in, here, and it is approved"""
    album = handed_over(fake_utunes, {"album": {}, "tracks": []})
    path = f"/api/music/{album.pk}/edits/"
    choice = {**FINISHED, "folder": "/m/b"}
    # not while utunes has it
    refused = admin_client.put(path, {"finished": choice}, format="json")
    assert "change them in utunes" in refused.json()["error"]
    refuse(fake_utunes, status=400, folders=["/m/a", "/m/b"])
    step(album)
    shown = admin_client.get(f"/api/music/{album.pk}/").json()
    assert shown["folders"] == ["/m/a", "/m/b"]
    assert "choose one" in shown["approval_note"]
    # without the choice it is a change like any other
    refused = admin_client.put(path, {"finished": None}, format="json")
    assert refused.status_code == 400

    fake_utunes.instead.clear()
    answered = admin_client.put(
        path, {**GENRE, "finished": choice}, format="json"
    )
    assert answered.status_code == 200
    shown = answered.json()
    assert (shown["state"], shown["approval"]) == ("processing", "")
    assert shown["finished"]["folder"] == "/m/b"
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    request = sent(fake_utunes)[-1]
    assert request["folder"] == "/m/b"
    assert request["tracks"][0]["tags"]["genre"][0] == "Jazz - Trombone"
    # the changed tags have to be written
    assert fake_utunes.names()[-1] == PREPARE
    with pytest.raises(MusicError, match="doesn't ask"):
        metadata.answer(album.pk, GENRE, FINISHED)


@pytest.mark.parametrize("when", ["before", "after"])
def test_changed_there_and_answered_here(fake_utunes, when):
    """what a person did in utunes is never written over"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, "genre", "missing"))
    step(album)
    fake_utunes.instead.clear()
    row = fake_utunes.batches[1]["track_list"][0]
    if when == "before":
        row["seen"] = "other"
    metadata.answer(album.pk, GENRE, FINISHED)
    if when == "after":
        row["seen"] = "other"
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert "finish it there" in album.approval_note
    assert len(sent(fake_utunes)) == 1
    with pytest.raises(MusicError, match="doesn't ask"):
        metadata.answer(album.pk, GENRE, FINISHED)
    # they do, and don't want the other song
    rows = fake_utunes.batches[1]["track_list"]
    rows[0]["approved"] = True
    rows[1]["left_out"] = True
    step(album)
    assert (album.approval, album.approval_note) == ("approved", "")


@pytest.mark.parametrize(
    "field,value", [("genre", ["Jazz"]), ("disc", 2), ("year", 1959)]
)
def test_taken_away_in_the_answer(fake_utunes, field, value):
    """utunes would keep it and approve it"""
    album = handed_over(fake_utunes)
    MusicTrack.objects.update(tags={"title": "x", "artists": ["y"]})
    MusicAlbum.objects.update(
        edits={}, finished={**FINISHED, "no_genre": True}
    )
    fake_utunes.batches[1]["track_list"][1]["tags"] = {field: value}
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note.startswith(f"{field} is in utunes and not in")
    assert not sent(fake_utunes)


def test_older_utunes(fake_utunes):
    """it doesn't say what TA has seen; the other albums aren't held up"""
    album = handed_over(fake_utunes)
    for row in fake_utunes.batches[1]["track_list"]:
        del row["seen"]
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note == "this version of utunes can't do it"


def test_answer_while_ta_asks(fake_utunes, monkeypatch):
    album = handed_over(fake_utunes)

    @contextmanager
    def busy(_wait):
        raise LockBusy("utunes is being asked already")
        yield  # pylint: disable=unreachable

    monkeypatch.setattr(metadata, "music_lock", busy)
    with pytest.raises(MusicError, match="again in a minute"):
        metadata.answer(album.pk, GENRE, FINISHED)


def test_lost_answer(fake_utunes):
    """utunes did it, TA doesn't know: the repeat changes nothing"""
    album = handed_over(fake_utunes)
    approve = fake_utunes.approve_ingest_batch

    def lose(**arguments):
        approve(**arguments)
        raise requests.ReadTimeout()

    fake_utunes.approve_ingest_batch = lose
    step(album)
    assert album.status == AlbumStatus.PROCESSING
    assert album.message == "utunes didn't answer in time"
    assert PREPARE not in fake_utunes.names()
    fake_utunes.batches[1]["pending_albums"] = 1
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    assert "Pending" in album.approval_note
    assert len(sent(fake_utunes)) == 1
    assert fake_utunes.names()[-1] == PREPARE


def test_lost_answer_of_the_preparation(fake_utunes):
    """the approval isn't repeated"""
    album = handed_over(fake_utunes)
    fake_utunes.instead[PREPARE] = requests.ReadTimeout()
    step(album)
    assert (album.status, album.approval) == ("processing", "approved")
    fake_utunes.instead.clear()
    step(album)
    assert (album.status, album.message) == ("review", "")
    assert len(sent(fake_utunes)) == 1


@pytest.mark.parametrize("status", ["scanned", "ready"])
def test_a_person_was_first(fake_utunes, status):
    """approved in utunes already: nothing is sent"""
    album = handed_over(fake_utunes)
    batch = fake_utunes.batches[1]
    batch["status"] = status
    for row in batch["track_list"]:
        row["approved"] = True
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    assert not sent(fake_utunes)
    assert (PREPARE in fake_utunes.names()) == (status == "scanned")


def test_a_person_approved_some(fake_utunes):
    """theirs stay as they are, and so does the library they chose"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, None, "approved_by_person"))
    rows = fake_utunes.batches[1]["track_list"]
    once(fake_utunes, lambda: rows[0].update(approved=True))
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    first, second = sent(fake_utunes)
    assert len(first["tracks"]) == 2
    assert [track["file_id"] for track in second["tracks"]] == [1]
    assert "library_id" not in second


def test_a_person_is_at_work(fake_utunes):
    """someone changed the tags in utunes: the album is theirs"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, None, "changed"))
    rows = fake_utunes.batches[1]["track_list"]
    once(fake_utunes, lambda: rows[0].update(seen="other"))
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note == "it was changed in utunes, finish it there"
    assert len(sent(fake_utunes)) == 1


def test_changed_between_two_polls(fake_utunes):
    """also when TA had to wait after its first look"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, status=502)
    step(album)
    assert album.status == AlbumStatus.PROCESSING
    assert album.message == "utunes: Nothing was approved"
    fake_utunes.instead.clear()
    fake_utunes.batches[1]["track_list"][1]["seen"] = "other"
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert len(sent(fake_utunes)) == 1


@pytest.mark.parametrize(
    "reason,status",
    [
        ("not_in_batch", 404),
        ("not_audio", 409),
        ("landed", 409),
        ("left_out", 409),
    ],
)
def test_song_to_leave_out(fake_utunes, reason, status):
    """the others are approved"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, None, reason), status=status)
    once(fake_utunes, lambda: None)
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    assert [t["file_id"] for t in sent(fake_utunes)[1]["tracks"]] == [1]
    assert sent(fake_utunes)[1]["library_id"] == "j1"


def test_songs_that_do_not_land(fake_utunes):
    """known before: they aren't sent"""
    album = handed_over(fake_utunes)
    first, second = fake_utunes.batches[1]["track_list"]
    first["left_out"] = True
    second["status"] = "landed"
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    assert not sent(fake_utunes)


def test_busy(fake_utunes, monkeypatch):
    """try again at the next poll, but not forever"""
    monkeypatch.setattr(approval, "TRIES", 3)
    album = handed_over(fake_utunes)
    refuse(fake_utunes)
    for _ in range(2):
        step(album)
        assert (album.status, album.approval) == ("processing", "")
        assert "Nothing was approved" in album.message
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note == "utunes: Nothing was approved"
    assert fake_utunes.names()[-1] == PREPARE


def test_utunes_is_down(fake_utunes, monkeypatch):
    """that doesn't count: nothing else works either"""
    monkeypatch.setattr(approval, "TRIES", 1)
    album = handed_over(fake_utunes)
    fake_utunes.instead[APPROVE] = requests.ConnectionError()
    step(album)
    assert (album.status, album.approval) == ("processing", "")
    fake_utunes.instead.clear()
    assert step(album).approval == ApprovalState.APPROVED


@pytest.mark.parametrize("ends", ["converting", "scanned"])
def test_songs_keep_moving(fake_utunes, ends):
    """a job began in utunes, or it says the same again"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, None, "changed"))
    batch = fake_utunes.batches[1]
    operation = fake_utunes.get_ingest_batch

    def read(**arguments):
        if sent(fake_utunes):
            batch["status"] = ends
        return operation(**arguments)

    fake_utunes.get_ingest_batch = read
    step(album)
    assert (album.status, album.approval) == ("processing", "")
    assert album.message == "utunes is busy with it"
    assert len(sent(fake_utunes)) == (1 if ends == "converting" else 3)


def test_bad_value(fake_utunes):
    album = handed_over(fake_utunes)
    refuse(fake_utunes, status=400)
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note == "utunes: Nothing was approved"


@pytest.mark.parametrize("is_there", [True, False])
def test_not_found(fake_utunes, is_there):
    """the batch is gone, or only the operation isn't known"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, status=404)
    if not is_there:
        operation = fake_utunes.get_ingest_batch

        def read(**arguments):
            if sent(fake_utunes):
                raise utunes.UtunesNotFound("utunes: No such batch")
            return operation(**arguments)

        fake_utunes.get_ingest_batch = read
    step(album)
    if is_there:
        assert (album.status, album.approval) == ("review", "given_up")
    else:
        assert album.status == AlbumStatus.RETURNED
        assert "doesn't have it any more" in album.message


def test_sent_again(fake_utunes, admin_client):
    """discarded there: the new batch is approved like the first one"""
    album = handed_over(fake_utunes)
    refuse(fake_utunes, (0, "genre", "missing"))
    step(album)
    fake_utunes.batches[1]["status"] = "discarded"
    fake_utunes.instead.clear()
    assert step(album).status == AlbumStatus.RETURNED
    admin_client.post(
        f"/api/music/{album.pk}/actions/", {"action": "send"}, format="json"
    )
    album.refresh_from_db()
    assert (album.approval, album.approval_note) == ("", "")
    step(album)
    fake_utunes.batches[2]["status"] = "scanned"
    assert step(album).approval == ApprovalState.APPROVED


def test_playlist_without_numbers(youtube, fake_utunes):
    """its songs have no track numbers: they are left out, not made up"""
    url = f"https://www.youtube.com/playlist?list={PLAYLIST}"
    found = listing(PLAYLIST, "Mix")
    found["entries"].append(entry(SONGS[2], "Else"))
    youtube.listings[url] = found
    album = add(PLAYLIST, edits=GENRE, finished=FINISHED)
    run_job()
    album.refresh_from_db()
    fake_utunes.batches[1]["status"] = "scanned"
    refuse(fake_utunes, *[(n, "track", "missing") for n in range(3)])
    step(album)
    (request,) = sent(fake_utunes)
    assert all("track" not in track["tags"] for track in request["tracks"])
    assert album.approval_note == "track number is missing (3 songs)"
    # made an album, here, they have them
    fake_utunes.instead.clear()
    edits = {"album": {**GENRE["album"], "album": "Mix"}}
    metadata.answer(album.pk, edits, FINISHED)
    step(album)
    songs = sent(fake_utunes)[1]["tracks"]
    assert sorted(song["tags"]["track"] for song in songs) == [1, 2, 3]
    assert {tuple(song["tags"]["album_artist"]) for song in songs} == {
        ("Various Artists",)
    }


def test_other_files_in_the_batch(fake_utunes):
    """approved, but it can't land yet"""
    album = handed_over(fake_utunes)
    fake_utunes.approve_ingest_batch = lambda **_: {
        "ok": True,
        "result": {"albums_pending": ["other"]},
    }
    step(album)
    assert (album.status, album.approval) == ("review", "approved")
    assert "Pending page" in album.approval_note


def test_none_of_the_songs(fake_utunes):
    album = handed_over(fake_utunes)
    fake_utunes.batches[1].update(track_list=[], tracks_total=0)
    step(album)
    assert (album.status, album.approval) == ("review", "given_up")
    assert album.approval_note == "utunes has none of the songs"


def test_long_batch(fake_utunes):
    """more songs than one answer has; a short answer ends it"""
    fake_utunes.page = 1
    album = handed_over(fake_utunes)
    step(album)
    assert len(sent(fake_utunes)[0]["tracks"]) == 2
    fake_utunes.batches[1]["tracks_total"] = 5
    assert len(UtunesClient(load()).batch(1)["track_list"]) == 2


def test_choice_can_be_changed(fake_utunes, admin_client):
    """while TA has the songs; what isn't mentioned stays"""
    album = add(URL)
    path = f"/api/music/{album.pk}/edits/"

    def put(**body):
        answer = admin_client.put(path, body, format="json")
        return answer.status_code, answer.json()

    assert put(finished=FINISHED)[1]["finished"] == {
        **FINISHED,
        "folder": "",
        "no_genre": False,
        "placeholders_ok": False,
    }
    assert put(album={"genre": "Jazz"})[1]["finished"]["library"] == "Jazz"
    assert put(finished=None)[1]["finished"] is None
    assert put(finished={"library_id": "../x"})[0] == 400
    assert put(finished={})[0] == 400


def test_libraries_and_genres(
    fake_utunes, admin_client, user_client, monkeypatch
):
    """offered only when utunes lets the token do it"""
    libraries, genres = "/api/music/libraries/", "/api/music/genres/"
    assert user_client.get(libraries).status_code == 403
    assert user_client.get(genres).status_code == 403
    found = admin_client.get(libraries).json()
    assert found["available"] is True and found["error"] == ""
    assert [library["name"] for library in found["libraries"]] == [
        "Jazz",
        "Rock",
    ]
    found = admin_client.get(genres, {"library_id": "j1"})
    assert found.json() == ["Jazz - Trombone"]
    assert admin_client.post("/api/music/setup/").json()["can_approve"]

    down = (503, {"ok": False, "error": "no media server"})
    fake_utunes.instead.update(list_libraries=down, list_genres=down)
    found = admin_client.get(libraries).json()
    assert (found["libraries"], found["error"]) == (
        [],
        "utunes: no media server",
    )
    found = admin_client.get(genres, {"library_id": "j1"})
    assert (found.status_code, found.json()) == (
        400,
        {"error": "utunes: no media server"},
    )
    assert admin_client.get(genres).status_code == 400

    # everything else works without it
    fake_utunes.may_approve = False
    nothing = {"available": False, "libraries": [], "error": ""}
    assert admin_client.get(libraries).json() == nothing
    tested = admin_client.post("/api/music/setup/").json()
    assert (tested["ok"], tested["can_approve"]) == (True, False)
    monkeypatch.delenv("TA_UTUNES_TOKEN")
    assert "TA_UTUNES_TOKEN" in admin_client.get(libraries).json()["error"]
