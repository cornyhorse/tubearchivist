"""
Functionality:
- what a pasted YouTube Music link is: an album, a playlist or a song
- only ever YouTube itself: the address is rebuilt from the id
"""

import re
from dataclasses import dataclass
from urllib.parse import parse_qs, urlparse

from common.src.urlparser import SHORT_HOSTS, YOUTUBE_HOSTS

ALBUM_ID = re.compile(r"OLAK5uy_[\w-]{20,50}")
PLAYLIST_ID = re.compile(r"(PL|RDCLAK5uy_)[\w-]{10,60}")
BROWSE_ID = re.compile(r"MPREb_[\w-]{5,40}")
SONG_ID = re.compile(r"[\w-]{11}")


@dataclass(frozen=True)
class MusicLink:
    """kind: album, playlist or song"""

    kind: str
    source_id: str

    @property
    def url(self) -> str:
        """address to read it from"""
        if self.source_id.startswith("MPREb_"):
            return f"https://music.youtube.com/browse/{self.source_id}"
        if self.kind == "song":
            return f"https://www.youtube.com/watch?v={self.source_id}"
        return f"https://www.youtube.com/playlist?list={self.source_id}"


def _by_id(item_id: str) -> MusicLink | None:
    if ALBUM_ID.fullmatch(item_id) or BROWSE_ID.fullmatch(item_id):
        return MusicLink("album", item_id)
    if PLAYLIST_ID.fullmatch(item_id):
        return MusicLink("playlist", item_id)
    if SONG_ID.fullmatch(item_id):
        return MusicLink("song", item_id)
    return None


def _ids_of_url(url: str) -> list[str]:
    """ids in the link, the one that counts most first"""
    parsed = urlparse(url)
    host = parsed.netloc.lower()
    if parsed.scheme not in ("http", "https"):
        return []
    path = parsed.path.strip("/")
    if host in SHORT_HOSTS:
        return [path]
    if host not in YOUTUBE_HOSTS:
        return []
    query = parse_qs(parsed.query)
    listed, song = query.get("list", [""])[0], query.get("v", [""])[0]
    if song and not ALBUM_ID.fullmatch(listed):
        # a song that plays from a playlist or a mix: just the song
        return [song]
    return [listed, path.removeprefix("browse/")]


def parse_link(text: str) -> MusicLink:
    """what a link or an id is; ValueError if it isn't music"""
    text = text.strip()
    for item_id in _ids_of_url(text) if "/" in text else [text]:
        if link := _by_id(item_id):
            return link
    raise ValueError("not a link to an album, a playlist or a song")
