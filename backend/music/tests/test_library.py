"""what the music library has already, wherever it came from"""

from types import SimpleNamespace

import pytest
import requests
from common.src.ta_redis import RedisArchivist
from music.models import MusicAlbum
from music.src import utunes
from music.src.library import fold_title, same_artist
from music.src.lookup import MusicError, add, preview
from music.src.settings import load
from music.tests.conftest import PLAYLIST, SONGS, entry, listing

# pylint: disable-next=unused-import
from music.tests.test_catalog import ARTIST, fixture_music  # noqa: F401
from music.tests.test_music import URL

pytestmark = pytest.mark.django_db


@pytest.mark.parametrize(
    "one, other",
    [
        ("Kind Of Blue", "Kind of Blue"),
        ("Kind of Blue (Legacy Edition)", "Kind of Blue"),
        ("Rumours [2004 Remaster]", "Rumours"),
        ("So What - Remastered 2009", "So What"),
        ("Homogénic", "Homogenic"),
        ("Don’t Stop", "Don't Stop"),
        ("Rock & Roll", "Rock and Roll"),
        ("Bad Kids (feat. Someone)", "Bad Kids"),
        ("(Deluxe Edition)", "[Deluxe Edition]"),
        ("÷", "÷"),
        ("Song (25th Anniversary Deluxe Edition)", "Song"),
        ("Song (Bonus Track Version)", "Song"),
        ("Song (Collector’s Edition)", "Song"),
        ("Album: Deluxe Edition", "Album"),
        ("Thing - EP", "Thing"),
        ("Thing - Single", "Thing"),
        ("Song feat. Someone", "Song"),
        ("Suite, Pt. 1", "Suite, Part 1"),
        ("Song (24-Bit Remaster)", "Song"),
        ("Song feat. X (Remastered)", "Song"),
        ("Song feat. X (Reprise)", "Song (Reprise)"),
        ("Song feat. X - Dub", "Song - Dub"),
    ],
)
def test_same_title(one, other):
    assert fold_title(one) == fold_title(other)


@pytest.mark.parametrize(
    "one, other",
    [
        ("Kind of Blue [Live]", "Kind of Blue"),
        ("Blue (Live, Remastered)", "Blue"),
        ("Blue - Live, Deluxe Edition", "Blue"),
        ("Red (Taylor's Version)", "Red"),
        ("Led Zeppelin II", "Led Zeppelin"),
        ("÷", "×"),
        ("Song (Demo, 2015 Remaster)", "Song"),
        ("Song (Acoustic Bonus Track)", "Song"),
        ("Song - Instrumental Remastered", "Song"),
        ("Song (Remix - Bonus Track)", "Song"),
        ("Song - 25th Anniversary Remix", "Song"),
        ("Song (BBC Session / Remastered)", "Song"),
        ("Album (Acoustic Edition)", "Album"),
        ("Album (Instrumental Edition)", "Album"),
        ("Song (feat. X - Live)", "Song"),
        ("Song feat. X Acoustic", "Song"),
        ("Song feat. X - Dub", "Song"),
        ("Song feat. X (Alternate Take)", "Song"),
        ("Song feat. X, Pt. 2", "Song"),
        ("Song (feat. X Dub)", "Song"),
        ("Blues for Ft. Worth", "Blues for"),
        ("Star Wars: Legacy", "Star Wars"),
        ("Untitled (Bonus Track 1)", "Untitled (Bonus Track 2)"),
    ],
)
def test_other_title(one, other):
    assert fold_title(one) != fold_title(other)


@pytest.mark.parametrize(
    "one, other, same",
    [
        ("The Beatles", "Beatles", True),
        ("Björk", "Bjork", True),
        ("Miles Davis Quintet", "Miles Davis", True),
        ("Rush", "Otis Rush", False),
        ("Rush", "Rushmore", False),
        ("Queen", "Queen Latifah", False),
        ("Prince", "Prince Royce", False),
        ("Chicago", "Chicago Symphony Orchestra", False),
        ("The Band", "Band of Horses", False),
        ("Miles Davis", "Conrad Herwig", False),
        ("Fire", "Earth, Wind & Fire", False),
        ("Prince", "Prince & The Revolution", True),
        ("Miles Davis", "Miles Davis All-Stars", True),
        ("John Coltrane", "Miles Davis & John Coltrane", True),
        ("", "Rush", False),
    ],
)
def test_same_artist(one, other, same):
    assert same_artist(one, other) is same
    assert same_artist(other, one) is same


def test_album_that_did_not_come_from_ta(
    youtube, fake_utunes, music_dir, admin_client
):
    """its songs are left out; one that is missing is new"""
    more = ("bbbbbbbbbb1", "bbbbbbbbbb2")
    page = youtube.listings[URL.replace("music.", "www.")]
    page["entries"] += [entry(key, f"Take {key[-1]}") for key in more]
    fake_utunes.own("Kind of Blue (Legacy Edition)", "Miles Davis", "So What")
    fake_utunes.own("Kind of Blue", "Conrad Herwig", "Freddie Freeloader")
    fake_utunes.own("Other", "Miles Davis", "Freddie Freeloader")
    found = admin_client.post(
        "/api/music/preview/", {"url": URL}, format="json"
    ).json()
    assert found["library_albums"] == [
        {
            "title": "Kind of Blue (Legacy Edition)",
            "artist": "Miles Davis",
            "year": 2000,
            "library": "Jazz",
        }
    ]
    assert [t["in_library"] for t in found["tracks"]] == [True] + [False] * 3
    assert (found["new_count"], found["library_error"]) == (3, "")
    # asked again, utunes isn't
    calls = len(fake_utunes.asked)
    preview(URL)
    assert len(fake_utunes.asked) == calls

    album = add(URL)
    assert [t.youtube_id for t in album.tracks.all()] == [SONGS[1], *more]
    MusicAlbum.objects.all().delete()
    album = add(URL, again=True)
    assert album.tracks.count() == 4


def test_all_of_it_is_there(youtube, fake_utunes, music_dir):
    fake_utunes.own(
        "Kind of Blue", "Miles Davis", "So What", "Freddie Freeloader"
    )
    with pytest.raises(MusicError, match="all of it already"):
        add(URL)


def lone(youtube, title: str) -> str:
    """a link to a song"""
    youtube.listings[f"https://www.youtube.com/watch?v={SONGS[0]}"] = entry(
        SONGS[0], title
    )
    return SONGS[0]


@pytest.mark.parametrize(
    "wanted, album, artist, has, owned",
    [
        ("So What", "Kind of Blue", "Miles Davis", "So What", True),
        ("So What (2009 Remaster)", "Best", "Miles Davis", "So What", True),
        ("So What", "Best", "Miles Davis", "So What (Remastered)", True),
        ("Déjà Vu", "Best", "Miles Davis", "Deja Vu", True),
        ("So What", "Best", "Someone Else", "So What", False),
        ("So What", "Best", "Miles Davis", "So What Else", False),
        ("So What", "Live in Stockholm", "Miles Davis", "So What", False),
        ("So What (Live)", "Live", "Miles Davis", "So What (Live)", False),
        ("Live Forever", "Live", "Miles Davis", "Live Forever", False),
        ("The End", "Best", "Miles Davis", "The End", True),
        ("÷", "Best", "Miles Davis", "÷", False),
    ],
)
def test_lone_song(
    youtube, fake_utunes, music_dir, wanted, album, artist, has, owned
):
    """on any album of the artist, but not another recording"""
    # pylint: disable=too-many-arguments,too-many-positional-arguments
    fake_utunes.own(album, artist, has)
    found = preview(lone(youtube, wanted))
    assert found["new_count"] == (0 if owned else 1)
    assert [a["title"] for a in found["library_albums"]] == [album] * owned


def test_single_is_on_another_album(youtube, fake_utunes, music_dir):
    fake_utunes.own("Best Of", "Miles Davis", "So What", "Freddie Freeloader")
    found = preview(URL)
    assert found["new_count"] == 0
    assert [a["title"] for a in found["library_albums"]] == ["Best Of"]


@pytest.mark.parametrize("title", ["Live in Stockholm", "Acoustic Sessions"])
def test_short_live_release(youtube, fake_utunes, music_dir, title):
    """its songs have plain names, but aren't those of the studio album"""
    youtube.listings[URL.replace("music.", "www.")]["title"] = title
    fake_utunes.own("Best Of", "Miles Davis", "So What", "Freddie Freeloader")
    assert preview(URL)["new_count"] == 2
    fake_utunes.own(title, "Miles Davis", "So What")
    RedisArchivist().del_message("music:library:albums")
    assert preview(URL)["new_count"] == 1


def test_kept_answer_counts_after_a_failure(youtube, fake_utunes, music_dir):
    fake_utunes.own("Kind of Blue", "Miles Davis", "So What")
    assert preview(URL)["new_count"] == 1
    fake_utunes.instead["query_metadata"] = requests.ReadTimeout()
    other = lone(youtube, "Nothing Else")
    assert preview(other)["library_error"]
    assert preview(URL)["new_count"] == 1


def test_exactly_the_songs_that_were_shown(
    youtube, fake_utunes, music_dir, admin_client
):
    """whatever utunes says by now"""
    fake_utunes.own("Kind of Blue", "Miles Davis", "So What")
    sent = {"url": URL, "songs": [SONGS[0]]}
    made = admin_client.post("/api/music/", sent, format="json")
    assert made.status_code == 201
    # the answer of utunes wouldn't be used
    assert not fake_utunes.asked
    (album,) = MusicAlbum.objects.all()
    assert [t.youtube_id for t in album.tracks.all()] == [SONGS[0]]
    with pytest.raises(MusicError, match="lists other songs now"):
        add(URL, songs=[SONGS[0], "gone"])


def test_failure_is_not_asked_again_at_once(youtube, fake_utunes, music_dir):
    fake_utunes.instead["query_metadata"] = requests.ReadTimeout()
    for _ in range(2):
        assert "in time" in preview(URL)["library_error"]
    assert len(fake_utunes.asked) == 1


def test_slow_pages_end(youtube, fake_utunes, music_dir, monkeypatch):
    """the patience is for the whole answer"""
    fake_utunes.own("Kind of Blue", "Miles Davis", "a", "b", "c")
    clock = iter(range(0, 100, 5))
    monkeypatch.setattr(
        utunes, "time", SimpleNamespace(monotonic=lambda: next(clock))
    )
    client = utunes.UtunesClient(load())
    with pytest.raises(utunes.UtunesSlow):
        client.library({"item_types": ["Audio"]}, end=4)
    assert len(fake_utunes.asked) == 1


def test_playlist_is_not_looked_up(youtube, fake_utunes, music_dir):
    youtube.listings[f"https://www.youtube.com/playlist?list={PLAYLIST}"] = (
        listing(PLAYLIST, "Road trip")
    )
    assert preview(PLAYLIST)["new_count"] == 2
    assert not fake_utunes.asked


@pytest.mark.parametrize("reason", ["down", "not synced", "not set up"])
def test_library_is_unknown(
    youtube, fake_utunes, music_dir, music, admin_client, monkeypatch, reason
):
    """searching and downloading go on, and it says why"""
    # pylint: disable=too-many-arguments,too-many-positional-arguments
    fake_utunes.own(
        "Kind of Blue", "Miles Davis", "So What", "Freddie Freeloader"
    )
    message = ""
    if reason == "down":
        fake_utunes.instead["query_metadata"] = requests.ConnectTimeout()
        message = "can't reach utunes: ConnectTimeout"
    elif reason == "not synced":
        fake_utunes.synced = None
        message = "utunes hasn't read your library yet"
    else:
        monkeypatch.delenv("TA_UTUNES_URL")
    found = preview(URL)
    assert (found["library_error"], found["new_count"]) == (message, 2)
    artist = admin_client.get(f"/api/music/artists/{ARTIST}/").json()
    assert artist["library_error"] == message
    assert not any(r["in_library"] for r in artist["releases"])
    assert add(URL).tracks.count() == 2


def test_releases_of_an_artist(music, fake_utunes, admin_client):
    fake_utunes.own("Kind of Blue", "Miles Davis Sextet", "So What", "Two")
    # a single of the album, which doesn't add up
    fake_utunes.own("Kind of Blue - Single", "Miles Davis Sextet", "So What")
    fake_utunes.own("So What", "Somebody")
    fake_utunes.own("Live [Deluxe Edition]", "Miles Davis")
    artist = admin_client.get(f"/api/music/artists/{ARTIST}/").json()
    assert artist["library_error"] == ""
    assert [
        (r["title"], r["in_library"], r["library_songs"])
        for r in artist["releases"]
    ] == [
        ("Kind Of Blue", True, 2),
        ("Live", True, 0),
        ("So What", False, 0),
    ]
