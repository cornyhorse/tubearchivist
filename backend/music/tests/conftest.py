"""fixtures: a fake YouTube and a fake utunes, real files"""

import json
import shutil
from pathlib import Path
from types import SimpleNamespace

import pytest
import requests

# pylint: disable=unused-import
from download.tests.conftest import (  # noqa: F401
    fixture_app_config,
    fixture_cache_dir,
)
from music.src import download, lookup, utunes
from PIL import Image
from task.tests.helpers import (  # noqa: F401
    fixture_admin_client,
    fixture_no_broker,
    fixture_redis_ns,
    fixture_user_client,
)

ALBUM = "OLAK5uy_kQdrECE-ozwNQzDlLQT2vsgVQp8DfHElE"
PLAYLIST = "PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf"
# five seconds of AAC
AUDIO = Path(__file__).parent / "tone.m4a"
SONGS = ["song0000001", "song0000002", "song0000003"]


def entry(youtube_id: str, title: str, **extra) -> dict:
    """a flat entry of yt-dlp"""
    return {
        "id": youtube_id,
        "title": title,
        "duration": 5.0,
        "channel": "Miles Davis - Topic",
        **extra,
    }


def listing(source_id: str = ALBUM, title: str = "Album - Kind Of Blue"):
    """an album as yt-dlp lists it"""
    return {
        "id": source_id,
        "title": title,
        "thumbnails": [
            {"url": "https://i9.ytimg.com/s_p/A/small.jpg?s=1", "width": 180},
            {"url": "https://i9.ytimg.com/s_p/A/large.jpg?s=1", "width": 640},
            # this one doesn't exist
            {"url": "https://i9.ytimg.com/s_p/A/max.jpg", "width": 1200},
            {"url": "https://i.ytimg.com/unknown"},
        ],
        "entries": [
            entry(SONGS[0], "So What"),
            entry(SONGS[1], "Freddie Freeloader"),
        ],
    }


class FakeYoutube:
    """answers in place of YtWrap"""

    def __init__(self):
        self.audio = AUDIO
        # url -> listing, or None
        self.listings: dict = {}
        # youtube_id -> what yt-dlp knows of the song
        self.infos: dict = {}
        # youtube_id -> error text, or an exception
        self.errors: dict = {}
        self.downloaded: list[str] = []
        self.read: list[str] = []
        self.requests: list[dict] = []

    def wrap(self, request, _config):
        """stands in for YtWrap(...)"""
        self.requests.append(request)
        return SimpleNamespace(
            extract=self.extract,
            download=lambda url: self.download(request, url),
        )

    def extract(self, url):
        """a listing"""
        self.read.append(url)
        if isinstance(self.errors.get(url), Exception):
            raise self.errors[url]
        found = self.listings.get(url)
        return found, None if found else self.errors.get(url)

    def download(self, request, url):
        """a file and a call of the progress hook"""
        youtube_id = url.rpartition("=")[2]
        error = self.errors.get(youtube_id)
        if isinstance(error, Exception):
            raise error
        if error:
            return False, error
        info = {
            "duration": 5.0,
            "track": f"Title {youtube_id[-1]}",
            "artists": ["Miles Davis", "Bill Evans"],
            "album": "Kind Of Blue",
            "release_year": 1959,
            "thumbnail": "https://i.ytimg.com/song",
            **self.infos.get(youtube_id, {}),
        }
        shutil.copyfile(self.audio, request["outtmpl"].replace("%%", "%"))
        for hook in request["progress_hooks"]:
            hook({"info_dict": info, "_percent_str": " 50% "})
        self.downloaded.append(youtube_id)
        return True, True


@pytest.fixture(name="youtube")
def fixture_youtube(app_config, redis_ns, cache_dir, monkeypatch):
    """no network: albums, songs and covers come from here"""
    # pylint: disable=unused-argument
    fake = FakeYoutube()
    fake.listings[f"https://www.youtube.com/playlist?list={ALBUM}"] = listing()
    monkeypatch.setattr(lookup, "YtWrap", fake.wrap)
    monkeypatch.setattr(download, "YtWrap", fake.wrap)
    cover = cache_dir / "cover.jpg"
    Image.new("RGB", (8, 8), "blue").save(cover)
    monkeypatch.setattr(
        download,
        "fetch_cover",
        lambda url: cover.read_bytes() if url else None,
    )
    return fake


class FakeUtunes:
    """the operations of the utunes API, answered at the level of requests"""

    def __init__(self, seen_as: Path, folder: Path):
        self.seen_as = str(seen_as)
        self.folder = folder
        self.batches: dict[int, dict] = {}
        self.calls: list[tuple[str, dict]] = []
        self.token = "ut_secret"
        # the token has the scope music:approve
        self.may_approve = True
        # what the library has, as query_metadata gives it
        self.items: list[dict] = []
        self.synced: str | None = "2026-01-01T00:00:00+00:00"
        # questions about the library, apart from the hand-over
        self.asked: list[tuple[str, dict]] = []
        # operation -> (status, body) or an exception, instead of the answer
        self.instead: dict = {}
        # tracks in one answer
        self.page = 1000

    def request(self, method, url, headers, json, timeout, allow_redirects):
        """stands in for requests.request"""
        # pylint: disable=redefined-outer-name,too-many-arguments
        # pylint: disable=too-many-positional-arguments
        assert timeout and not allow_redirects
        operation = url.removeprefix("http://utunes:8000/api/v1/").strip("/")
        asks = operation == "query_metadata"
        (self.asked if asks else self.calls).append((operation, json))
        instead = self.instead.get(operation)
        if isinstance(instead, Exception):
            raise instead
        if instead:
            return answer(*instead)
        if headers["Authorization"] != f"Bearer {self.token}":
            return answer(401, {"ok": False, "error": "Send an API token"})
        if method == "GET":
            can = [*utunes.NEEDED, *[utunes.APPROVE] * self.may_approve]
            names = [{"name": name} for name in can]
            return answer(
                200, {"ok": True, "version": "1.2", "operations": names}
            )
        return answer(200, getattr(self, operation)(**json))

    def own(self, album: str, artist: str, *songs: str, year: int = 2000):
        """an album in the library that didn't come from TA"""
        fields = {"album": album, "album_artist": artist, "artist": [artist]}
        rows = [("MusicAlbum", album), *(("Audio", song) for song in songs)]
        self.items += [
            {
                "type": kind,
                "name": name,
                "year": year,
                "library_name": "Jazz",
                "fields": fields,
            }
            for kind, name in rows
        ]

    def query_metadata(self, filter, start, limit):
        """items of the library, two on a page"""
        # pylint: disable=redefined-builtin
        assert filter["kind"] == "music" and limit
        (kind,) = filter["item_types"]
        found = [
            item
            for item in self.items
            if item["type"] == kind
            and filter.get("search", "").lower() in item["name"].lower()
            and filter.get("fields", {}).items() <= item["fields"].items()
        ]
        return ok(
            {
                "total": len(found),
                "store": {"last_full_at": self.synced},
                "items": found[start : start + 2],
            }
        )

    def list_ingest_batches(self, limit, include_discarded):
        """newest first"""
        assert limit and include_discarded
        return ok(list(reversed(self.batches.values())))

    def ingest_folder(self, path, note):
        """a batch with the audio files of the folder"""
        name = path.removeprefix(self.seen_as + "/")
        files = sorted((self.folder / name).glob("[!.]*.m4a"))
        batch = {
            "id": len(self.batches) + 1,
            "status": "scanning",
            "note": note,
            "change_id": None,
            "track_list": [
                {
                    "id": number,
                    "name": f"{name}/{file.name}",
                    "status": "scanned",
                    "landed_as": None,
                    "left_out": False,
                    "seen": f"seen{number}",
                    "approved": False,
                }
                for number, file in enumerate(files)
            ],
            "tracks_total": len(files),
        }
        self.batches[batch["id"]] = batch
        return ok(batch)

    def get_ingest_batch(self, batch_id, limit, offset=0):
        """one batch, with some of its tracks"""
        batch = self.batches[batch_id]
        if "track_list" not in batch:
            # discarded, there is nothing more to say
            return ok({k: v for k, v in batch.items() if k != "tracks_total"})
        end = offset + min(limit, self.page)
        rows = batch["track_list"][offset:end]
        return ok({**batch, "track_list": rows})

    def list_libraries(self):
        """two of them"""
        return ok([{"id": "j1", "name": "Jazz"}, {"id": "r2", "name": "Rock"}])

    def list_genres(self, library_id):
        """as the library has them"""
        assert library_id == "j1"
        return ok([{"id": "g1", "name": "Jazz - Trombone"}])

    def approve_ingest_batch(self, batch_id, tracks, **_choice):
        """all or nothing; nothing is guessed or missing here"""
        rows = {r["id"]: r for r in self.batches[batch_id]["track_list"]}
        for track in tracks:
            row = rows[track["file_id"]]
            assert row["approved"] or row["seen"] == track["seen"]
            row.update(approved=True, seen=f"{row['seen']} sent")
        return ok({"approved": len(tracks), "albums_pending": []})

    def prepare_ingest_batch(self, batch_id, format):
        """ready at once"""
        # pylint: disable=redefined-builtin
        assert format == "keep"
        self.batches[batch_id]["status"] = "ready"
        return ok({})

    def land(self, batch_id=1, only=None):
        """a person lands a batch, or some of its songs"""
        batch = self.batches[batch_id]
        rows = batch["track_list"]
        for row in rows if only is None else rows[:only]:
            row["status"] = "landed"
            row["landed_as"] = f"/music/{row['id']}.m4a"
        batch["status"] = "landed"

    def names(self) -> list[str]:
        """the operations that were called"""
        return [name for name, _ in self.calls]


def ok(result) -> dict:
    """body of a good answer"""
    return {"ok": True, "result": result}


def answer(status: int, body) -> requests.Response:
    """a real response; text is sent as it is"""
    response = requests.Response()
    response.status_code = status
    text = body if isinstance(body, str) else json.dumps(body)
    response._content = text.encode()  # pylint: disable=protected-access
    return response


@pytest.fixture(name="music_dir")
def fixture_music_dir(tmp_path, monkeypatch) -> Path:
    """everything is set up"""
    folder = tmp_path / "handoff"
    folder.mkdir()
    monkeypatch.setenv("TA_MUSIC_DIR", f"{folder}/")
    monkeypatch.setenv("TA_UTUNES_PATH", "/incoming/ta")
    monkeypatch.setenv("TA_UTUNES_URL", "http://utunes:8000/")
    monkeypatch.setenv("TA_UTUNES_WEB_URL", "https://utunes.example")
    monkeypatch.setenv("TA_UTUNES_TOKEN", "ut_secret")
    return folder


@pytest.fixture(name="fake_utunes")
def fixture_fake_utunes(music_dir, monkeypatch) -> FakeUtunes:
    """utunes, which sees the folder under another path"""
    fake = FakeUtunes(Path("/incoming/ta"), music_dir)
    monkeypatch.setattr(utunes.requests, "request", fake.request)
    return fake
