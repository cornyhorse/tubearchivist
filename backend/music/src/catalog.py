"""
Functionality:
- find artists on YouTube Music, and list their albums, EPs and singles
- say which of them are in the record

yt-dlp finds them as well, but returns bare ids without a title.
"""

import re
from collections.abc import Callable

import requests
from common.src.ta_redis import RedisArchivist
from music.models import MusicAlbum
from music.src.errors import MusicError
from music.src.library import mark_releases
from music.src.links import parse_link
from music.src.lookup import CACHE_SECONDS
from music.src.present import state_of
from ytmusicapi import YTMusic
from ytmusicapi.exceptions import YTMusicError

ARTIST_ID = re.compile(r"(MPLA)?UC[\w-]{22}")
MAX_ARTISTS = 12
# an album can have the name of its single: this many songs at most
MOST_SONGS = {"single": 3, "ep": 8}
# as YouTube Music calls them, by the section of the artist's page
SECTIONS = {"albums": "album", "singles": "single"}
TYPES = ["album", "ep", "single"]


def _ask(key: str, question: Callable[[YTMusic], list | dict]):
    """the answer of YouTube Music, kept for 10 minutes"""
    redis = RedisArchivist()
    answer = redis.get_message_dict(f"music:{key}")
    if answer:
        return answer["found"]
    try:
        found = question(YTMusic())
    except requests.RequestException as err:
        reason = err.__class__.__name__
        raise MusicError(f"can't reach YouTube Music: {reason}") from err
    except YTMusicError as err:
        raise MusicError(f"YouTube Music: {err}") from err
    except (AttributeError, LookupError, TypeError, ValueError) as err:
        # its pages have no fixed form
        raise MusicError(
            "YouTube Music gave an answer that TA can't read"
        ) from err
    redis.set_message(f"music:{key}", {"found": found}, expire=CACHE_SECONDS)
    return found


def _picture(item: dict) -> str:
    """address of the largest picture"""
    pictures = item.get("thumbnails") or []
    return pictures[-1]["url"] if pictures else ""


def find_artists(query: str) -> list[dict]:
    """artists with that name, the best match first"""
    query = " ".join(query.split())
    if not query:
        raise MusicError("say which artist")

    def question(client: YTMusic) -> list:
        return [
            {
                "id": item["browseId"],
                "name": item["artist"],
                "image_url": _picture(item),
            }
            for item in client.search(query, filter="artists")
            if ARTIST_ID.fullmatch(item.get("browseId") or "")
        ][:MAX_ARTISTS]

    return _ask(f"artists:{query.casefold()}", question)


def _release(item: dict, section: str) -> dict | None:
    """one album, EP or single; None if there is no way to download it"""
    source_id = (
        item.get("playlistId")
        or item.get("audioPlaylistId")
        or item.get("browseId")
        or ""
    )
    try:
        if parse_link(source_id).kind != "album" or not item.get("title"):
            return None
    except ValueError:
        return None
    kind = (item.get("type") or "").lower()
    year = str(item.get("year") or "")
    return {
        "source_id": source_id,
        "title": item["title"],
        "type": kind if kind in TYPES else SECTIONS[section],
        "year": int(year) if year.isdecimal() else None,
        "cover_url": _picture(item),
    }


def _read_artist(client: YTMusic, artist_id: str) -> dict:
    page = client.get_artist(artist_id)
    releases: dict[str, dict] = {}
    for section in SECTIONS:
        shown = page.get(section) or {}
        items = shown.get("results") or []
        if shown.get("params"):
            # the page itself has only the first ten
            items = client.get_artist_albums(
                shown["browseId"], shown["params"], limit=None
            )
        for item in items:
            if release := _release(item, section):
                releases.setdefault(release["source_id"], release)
    return {
        "id": artist_id,
        "name": page["name"],
        "image_url": _picture(page),
        "releases": list(releases.values()),
    }


def artist_releases(artist_id: str) -> dict:
    """an artist with all releases, and what the record and the library have"""
    if not ARTIST_ID.fullmatch(artist_id):
        raise MusicError("not an artist on YouTube Music")
    artist = _ask(
        f"artist:{artist_id}", lambda client: _read_artist(client, artist_id)
    )
    releases = artist["releases"]
    by_id = {
        album.source_id: album
        for album in MusicAlbum.objects.filter(
            source_id__in=[r["source_id"] for r in releases]
        )
    }
    # YouTube doesn't always say the id that the record has
    named = MusicAlbum.objects.filter(
        kind="album", artist__iexact=artist["name"]
    )
    by_title = {
        (kind, album.title.casefold()): album
        for album in named
        for kind, most in MOST_SONGS.items()
        if album.track_total <= most
    }
    for release in releases:
        album = by_id.get(release["source_id"])
        if not album and release["source_id"].startswith("MPREb_"):
            album = by_title.get(
                (release["type"], release["title"].casefold())
            )
        release["album_id"] = album.pk if album else None
        release["state"] = state_of(album) if album else None
    mark_releases(artist)
    return artist
