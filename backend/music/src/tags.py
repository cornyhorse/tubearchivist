"""
Functionality:
- write the tags and the cover of a downloaded song, as utunes reads them
- make a square JPEG cover from YouTube's pictures
"""

import io
import os
import re
import shutil
from contextlib import suppress
from pathlib import Path
from urllib.parse import urlparse

import requests
from common.src.helper import requests_headers
from mutagen.mp4 import MP4, MP4Cover
from PIL import Image, UnidentifiedImageError

COVER_HOSTS = (".ytimg.com", ".googleusercontent.com", ".ggpht.com")
COVER_BYTES = 10 * 1024 * 1024
COVER_SIZE = 1200
# album art comes in the size that the address asks for
ART_HOST = ".googleusercontent.com"
ART_SIZE = re.compile(r"=w\d+-h\d+")
SOURCE_TAG = "----:com.tubearchivist:youtube_id"
# a file this much shorter than the song is not complete
LENGTH_MARGIN = 3


class IncompleteSong(ValueError):
    """the file isn't the whole song"""


def album_art(info: dict) -> str:
    """address of the square cover in what yt-dlp knows of a song"""
    found = [
        picture["url"]
        for picture in info.get("thumbnails") or []
        if (urlparse(picture["url"]).hostname or "").endswith(ART_HOST)
    ]
    # the largest one is last
    return found[-1] if found else ""


def _square(data: bytes) -> bytes:
    """the middle of a picture, as JPEG"""
    with Image.open(io.BytesIO(data)) as image:
        side = min(image.size)
        left = (image.width - side) // 2
        top = (image.height - side) // 2
        square = image.crop((left, top, left + side, top + side))
        square = square.convert("RGB")
    square.thumbnail((COVER_SIZE, COVER_SIZE))
    output = io.BytesIO()
    square.save(output, format="JPEG", quality=92)
    return output.getvalue()


def fetch_cover(url: str | None) -> bytes | None:
    """a square cover, None if there is none: a song goes without"""
    host = urlparse(url or "").hostname or ""
    if not url or not url.startswith("https://"):
        return None
    if not host.endswith(COVER_HOSTS):
        return None
    try:
        with requests.get(
            ART_SIZE.sub(f"=w{COVER_SIZE}-h{COVER_SIZE}", url),
            headers=requests_headers(),
            timeout=15,
            stream=True,
            allow_redirects=False,
        ) as response:
            response.raise_for_status()
            data = response.raw.read(COVER_BYTES + 1, decode_content=True)
        if response.status_code != 200 or len(data) > COVER_BYTES:
            return None
        return _square(data)
    except (
        requests.RequestException,
        UnidentifiedImageError,
        Image.DecompressionBombError,
        OSError,
    ) as err:
        print(f"no cover from {host}: {err.__class__.__name__}")
        return None


def _atoms(tags: dict) -> dict:
    """the tags as an MP4 file has them, an empty list for none"""
    track = (tags.get("track"), tags.get("total") or 0)
    return {
        "\xa9nam": [tags["title"]],
        "\xa9ART": tags.get("artists") or [],
        "\xa9alb": [tags["album"]] if tags.get("album") else [],
        "aART": [tags["album_artist"]] if tags.get("album_artist") else [],
        "\xa9day": [str(tags["year"])] if tags.get("year") else [],
        "\xa9gen": [tags["genre"]] if tags.get("genre") else [],
        "trkn": [track] if track[0] else [],
        "disk": [(tags["disc"], 0)] if tags.get("disc") else [],
    }


def read_tags(path: Path) -> dict:
    """the tags of a song that TA wrote before"""
    song = MP4(path)

    def first(atom: str):
        return (song.get(atom) or [None])[0]

    track, total = first("trkn") or (0, 0)
    return {
        "title": first("\xa9nam"),
        "artists": song.get("\xa9ART") or [],
        "album": first("\xa9alb") or "",
        "album_artist": first("aART") or "",
        "year": int(first("\xa9day") or 0) or None,
        "track": track,
        "total": total,
    }


def change_tags(path: Path, tags: dict) -> None:
    """write other tags into a song that has some, if they are different"""
    song = MP4(path)
    changes = {
        atom: value
        for atom, value in _atoms(tags).items()
        if (song.get(atom) or []) != value
    }
    if not changes:
        return
    # there is no other copy: a stop halfway must not damage it. utunes
    # skips hidden files
    partial = path.with_name(f".{path.name}")
    try:
        shutil.copy2(path, partial)
        owner = path.stat()
        with suppress(PermissionError):
            # some shares have an owner of their own for everything
            os.chown(partial, owner.st_uid, owner.st_gid)
        song = MP4(partial)
        for atom, value in changes.items():
            if value:
                song[atom] = value
            else:
                del song[atom]
        song.save()
        os.replace(partial, path)
    finally:
        partial.unlink(missing_ok=True)


def write_tags(
    path: Path, youtube_id: str, tags: dict, cover: bytes | None
) -> None:
    """
    tags: title, artists, album, album_artist, year, genre, track, total, disc;
    those that aren't known stay empty, utunes asks for them
    """
    song = MP4(path)
    song.delete()
    song = MP4(path)
    song[SOURCE_TAG] = [youtube_id.encode()]
    for atom, value in _atoms(tags).items():
        if value:
            song[atom] = value
    if cover:
        song["covr"] = [MP4Cover(cover, imageformat=MP4Cover.FORMAT_JPEG)]
    song.save()


def check_length(path: Path, expected: float | None) -> None:
    """IncompleteSong if the file is shorter than YouTube says"""
    length = MP4(path).info.length
    if expected and length < expected - LENGTH_MARGIN:
        raise IncompleteSong(
            f"only {int(length)} of {int(expected)} seconds arrived"
        )
