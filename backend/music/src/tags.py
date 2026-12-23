"""
Functionality:
- write the tags and the cover of a downloaded song, as utunes reads them
- make a square JPEG cover from YouTube's pictures
"""

import io
import re
from pathlib import Path
from urllib.parse import urlparse

import requests
from mutagen.mp4 import MP4, MP4Cover
from PIL import Image, UnidentifiedImageError

from common.src.helper import requests_headers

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


def write_tags(path: Path, tags: dict, cover: bytes | None) -> None:
    """
    tags: youtube_id, title, artists, album, album_artist, year, track,
    total; those that aren't known stay empty, utunes asks for them
    """
    song = MP4(path)
    song.delete()
    song = MP4(path)
    song["\xa9nam"] = [tags["title"]]
    song[SOURCE_TAG] = [tags["youtube_id"].encode()]
    if tags["artists"]:
        song["\xa9ART"] = tags["artists"]
    if tags["album"]:
        song["\xa9alb"] = [tags["album"]]
    if tags["album_artist"]:
        song["aART"] = [tags["album_artist"]]
    if tags["year"]:
        song["\xa9day"] = [str(tags["year"])]
    if tags["track"]:
        song["trkn"] = [(tags["track"], tags["total"])]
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
