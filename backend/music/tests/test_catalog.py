"""artists on YouTube Music, and what the record has of them"""

import pytest
import requests
from music.models import AlbumStatus, MusicAlbum
from music.src import catalog
from music.tests.conftest import ALBUM
from ytmusicapi.exceptions import YTMusicServerError

pytestmark = pytest.mark.django_db
ARTIST = "UCIev2PktTH5mI-QlGmbUkiw"
OTHER = ALBUM[:-1] + "x"
PICTURES = [{"url": "https://yt3/small"}, {"url": "https://yt3/large"}]


class FakeMusic:
    """answers in place of YTMusic, in the form it gives"""

    asked: list = []
    page: dict = {}
    error: Exception | None = None

    def search(self, query, **filters):
        """artists, and one without a page"""
        assert filters == {"filter": "artists"}
        self.asked.append(query)
        if self.error:
            raise self.error
        return [
            {"artist": "Miles", "browseId": ARTIST, "thumbnails": PICTURES},
            {"artist": "Nobody", "browseId": None},
        ]

    def get_artist(self, artist_id):
        """page of the artist"""
        self.asked.append(artist_id)
        if self.error:
            raise self.error
        return self.page

    def get_artist_albums(self, channel_id, params, limit):
        """what the page has no room for"""
        assert (channel_id, params, limit) == ("MPAD1", "all", None)
        return [
            {
                "title": "Kind Of Blue",
                "type": "Album",
                "playlistId": ALBUM,
                "browseId": "MPREb_4pL8gzRtw1p",
                "year": "1959",
                "thumbnails": PICTURES,
            },
            {"title": "Kind Of Blue", "type": "Album", "playlistId": ALBUM},
            {"title": "Live", "type": "EP", "playlistId": OTHER, "year": "?"},
        ]


@pytest.fixture(name="music")
def fixture_music(redis_ns, monkeypatch):
    """YouTube Music with one artist"""
    # pylint: disable=unused-argument
    monkeypatch.setattr(FakeMusic, "asked", [])
    page = {
        "name": "Miles Davis",
        "thumbnails": PICTURES,
        "albums": {"browseId": "MPAD1", "params": "all", "results": [{}]},
        "singles": {
            "browseId": None,
            "results": [
                {"title": "So What", "browseId": "MPREb_9UAPsnjJDUi"},
                # these can't be downloaded
                {"title": "Song", "browseId": "song0000001"},
                {"title": "Nothing"},
                # and this one has no name
                {"browseId": "MPREb_9UAPsnjJDUx"},
            ],
        },
    }
    monkeypatch.setattr(FakeMusic, "page", page)
    monkeypatch.setattr(catalog, "YTMusic", FakeMusic)
    return FakeMusic


def test_find_artists(music, admin_client, user_client):
    """by name; asked again within minutes the answer is still there"""
    for query in ("miles  davis", " Miles Davis "):
        found = admin_client.get("/api/music/artists/", {"q": query})
        assert found.json() == [
            {
                "id": ARTIST,
                "name": "Miles",
                "image_url": "https://yt3/large",
            }
        ]
    assert music.asked == ["miles davis"]
    assert user_client.get("/api/music/artists/?q=x").status_code == 403
    assert admin_client.get("/api/music/artists/").status_code == 400
    with pytest.raises(catalog.MusicError, match="which artist"):
        catalog.find_artists("  ")


def test_releases(music, admin_client):
    """all of them, each once, with what the record has"""
    one = MusicAlbum.objects.create(
        source_id=ALBUM, kind="album", title="Kind Of Blue"
    )
    # found by its name, as YouTube names no playlist for it here
    two = MusicAlbum.objects.create(
        source_id="OLAK5uy_other",
        kind="album",
        title="So what",
        artist="Miles davis",
        status=AlbumStatus.LANDED,
    )
    url = f"/api/music/artists/{ARTIST}/"
    artist = admin_client.get(url).json()
    assert (artist["name"], artist["image_url"]) == (
        "Miles Davis",
        "https://yt3/large",
    )
    assert artist["releases"] == [
        {
            "source_id": ALBUM,
            "title": "Kind Of Blue",
            "type": "album",
            "year": 1959,
            "cover_url": "https://yt3/large",
            "album_id": one.pk,
            # no job works on it
            "state": "stopped",
            "in_library": False,
            "library_songs": 0,
        },
        {
            "source_id": OTHER,
            "title": "Live",
            "type": "ep",
            "year": None,
            "cover_url": "",
            "album_id": None,
            "state": None,
            "in_library": False,
            "library_songs": 0,
        },
        {
            "source_id": "MPREb_9UAPsnjJDUi",
            "title": "So What",
            "type": "single",
            "year": None,
            "cover_url": "",
            "album_id": two.pk,
            "state": "landed",
            "in_library": False,
            "library_songs": 0,
        },
    ]
    # the record is asked each time, YouTube isn't
    MusicAlbum.objects.filter(pk=one.pk).update(status=AlbumStatus.REVIEW)
    artist = admin_client.get(url).json()
    assert artist["releases"][0]["state"] == "review"
    assert music.asked == [ARTIST]


def test_album_named_like_its_single(music):
    """that one landed, the single didn't"""
    MusicAlbum.objects.create(
        source_id=OTHER,
        kind="album",
        title="So What",
        artist="Miles Davis",
        track_total=9,
        status=AlbumStatus.LANDED,
    )
    releases = catalog.artist_releases(ARTIST)["releases"]
    assert [r["state"] for r in releases] == [None, "landed", None]


def test_artist_without_releases(music):
    music.page.clear()
    music.page["name"] = "New"
    assert catalog.artist_releases(ARTIST)["releases"] == []


@pytest.mark.parametrize(
    "error, message",
    [
        (requests.ConnectTimeout(), "can't reach YouTube Music: Connect"),
        (YTMusicServerError("HTTP 400"), "YouTube Music: HTTP 400"),
        (KeyError("contents"), "an answer that TA can't read"),
        (AttributeError("get"), "an answer that TA can't read"),
    ],
)
def test_no_answer(music, admin_client, monkeypatch, error, message):
    monkeypatch.setattr(music, "error", error)
    for path in ("?q=miles", f"{ARTIST}/"):
        bad = admin_client.get(f"/api/music/artists/{path}")
        assert bad.status_code == 400
        assert message in bad.json()["error"]


def test_only_artists(music, admin_client):
    bad = admin_client.get("/api/music/artists/PL123/")
    assert (bad.status_code, music.asked) == (400, [])
