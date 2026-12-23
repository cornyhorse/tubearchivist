"""
Functionality:
- detect valid youtube ids and links from multi line string
- identify vid_type if possible
"""

from typing import Literal, NotRequired, TypedDict
from urllib.parse import parse_qs, quote, unquote, urlparse

from common.src.ta_redis import RedisArchivist
from download.src.yt_dlp_base import YtWrap
from video.src.constants import VideoTypeEnum

YOUTUBE_HOSTS = {
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
}
SHORT_HOSTS = {"youtu.be", "www.youtu.be"}
# albums aren't videos to archive, see the music app
MUSIC_PREFIXES = ("OLAK5uy_", "MPREb_")


class ParsedURLType(TypedDict):
    """represents single parsed url"""

    type: Literal["video", "channel", "playlist"]
    url: str
    vid_type: VideoTypeEnum
    limit: NotRequired[int | None]


class Parser:
    """
    take a multi line string and detect valid youtube ids
    channel handle lookup is cached, can be disabled for unittests
    """

    def __init__(self, url_str: str, use_cache: bool = True):
        self.url_list = [i.strip() for i in url_str.split()]
        self.use_cache = use_cache

    def parse(self) -> list[ParsedURLType]:
        """parse the list"""
        ids: list[ParsedURLType] = []
        for url in self.url_list:
            parsed = urlparse(url)
            if parsed.netloc:
                # is url
                identified = self.process_url(parsed)
            else:
                # is not url
                identified = self._find_valid_id(url)

            if "vid_type" not in identified:
                identified.update(self._detect_vid_type(parsed.path))

            ids.append(identified)

        return ids

    def process_url(self, parsed):
        """process as url"""
        # the whole netloc, so no lookalike, login or port gets through
        host = parsed.netloc.lower()
        if parsed.scheme not in ("http", "https") or (
            host not in YOUTUBE_HOSTS | SHORT_HOSTS
        ):
            raise ValueError(f"invalid domain: {parsed.netloc}")

        if host in SHORT_HOSTS:
            youtube_id = parsed.path.strip("/")
            return self._validate_expected(youtube_id, "video")

        query_parsed = parse_qs(parsed.query)
        if "v" in query_parsed:
            # video from v query str
            youtube_id = query_parsed["v"][0]
            return self._validate_expected(youtube_id, "video")

        if "list" in query_parsed:
            # playlist from list query str
            youtube_id = query_parsed["list"][0]
            return self._validate_expected(youtube_id, "playlist")

        return self._process_path(parsed.path.strip("/"))

    def _process_path(self, path):
        """identify by the path of a youtube.com url"""
        first, _, rest = path.partition("/")
        item_id = rest.split("/")[0]
        if first == "shorts":
            item = self._validate_expected(item_id, "video")
            item.update({"vid_type": VideoTypeEnum.SHORTS.value})
            return item

        if first == "channel":
            return self._validate_expected(item_id, "channel")

        if first == "browse" and item_id.startswith(MUSIC_PREFIXES):
            return self._find_valid_id(item_id)

        if first == "live":
            return self._validate_expected(item_id, "video")

        # detect channel, only ever ask youtube itself
        url = f"https://www.youtube.com/{quote(unquote(path), safe='/@')}"
        return {"type": "channel", "url": self._extract_channel_name(url)}

    def _validate_expected(self, youtube_id, expected_type):
        """raise value error if not matching"""
        matched = self._find_valid_id(youtube_id)
        if matched["type"] != expected_type:
            raise ValueError(
                f"{youtube_id} not of expected type {expected_type}"
            )

        return {"type": expected_type, "url": youtube_id}

    def _find_valid_id(self, id_str):
        """detect valid id from length of string"""
        if id_str.startswith(MUSIC_PREFIXES):
            raise ValueError(
                "this is an album on YouTube Music, add it on the Music page"
            )

        if id_str in ("LL", "WL"):
            return {"type": "playlist", "url": id_str}

        if id_str.startswith("@"):
            handle = quote(unquote(id_str), safe="/@")
            url = f"https://www.youtube.com/{handle}"
            channel_id = self._extract_channel_name(url)
            return {"type": "channel", "url": channel_id}

        len_id_str = len(id_str)
        if len_id_str == 11:
            item_type = "video"
        elif len_id_str == 24:
            item_type = "channel"
        elif len_id_str in (34, 26, 18, 13) or id_str.startswith(
            "TA_playlist_"
        ):
            item_type = "playlist"
        else:
            raise ValueError(f"not a valid id_str: {id_str}")

        return {"type": item_type, "url": id_str}

    def _extract_channel_name(self, url):
        """find channel id from channel name with yt-dlp help, cache result"""
        if self.use_cache:
            cached = self._get_cached(url)
            if cached:
                return cached

        obs_request = {
            "check_formats": None,
            "skip_download": True,
            "extract_flat": True,
            "playlistend": 0,
        }
        url_info, error = YtWrap(obs_request).extract(url)
        if not url_info:
            raise ValueError(f"failed to retrieve URL: {error}")

        channel_id = url_info.get("channel_id", False)
        if channel_id:
            if self.use_cache:
                self._set_cache(url, channel_id)

            return channel_id

        url = url_info.get("url", False)
        if url:
            # handle old channel name redirect with url path split
            channel_id = urlparse(url).path.strip("/").split("/")[1]

            return channel_id

        print(f"failed to extract channel id from {url}")
        raise ValueError

    @staticmethod
    def _get_cached(url) -> str | None:
        """get cached channel ID, if available"""
        path = urlparse(url).path.lstrip("/")
        if not path.startswith("@"):
            return None

        # the path starts with "@", so the handle is never empty
        handle = path.split("/")[0]

        cache_key = f"channel:handlesearch:{handle.lower()}"
        cached = RedisArchivist().get_message_dict(cache_key)
        if cached:
            return cached["channel_id"]

        return None

    @staticmethod
    def _set_cache(url, channel_id) -> None:
        """set cache"""
        path = urlparse(url).path.lstrip("/")
        if not path.startswith("@"):
            return

        # the path starts with "@", so the handle is never empty
        handle = path.split("/")[0]

        cache_key = f"channel:handlesearch:{handle.lower()}"
        message = {
            "channel_id": channel_id,
            "handle": handle,
        }
        RedisArchivist().set_message(cache_key, message, expire=3600 * 24 * 7)

    def _detect_vid_type(self, path):
        """try to match enum from path, needs to be serializable"""
        last = path.strip("/").split("/")[-1]
        try:
            vid_type = VideoTypeEnum(last).value
        except ValueError:
            vid_type = VideoTypeEnum.UNKNOWN.value

        return {"vid_type": vid_type}
