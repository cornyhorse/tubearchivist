"""
functionality:
- base class to make all calls to yt-dlp
- handle yt-dlp errors
"""

import re
from datetime import datetime
from http import cookiejar
from io import StringIO
from os import path

import yt_dlp
from appsettings.src.config import AppConfig
from common.src.env_settings import EnvironmentSettings
from common.src.helper import deep_merge, rand_sleep
from common.src.ta_redis import RedisArchivist
from django.conf import settings
from yt_dlp.networking.exceptions import RequestError

# YouTube's final answers about an item
GONE_MESSAGES = re.compile(
    r"video unavailable|private video|is private|does not exist"
    r"|has been (removed|terminated)|no longer (available|exists)"
    r"|webpage: HTTP Error 404|requested entity was not found",
    re.IGNORECASE,
)
# ... unless the same message says it's only about this request
NOT_GONE_MESSAGES = re.compile(
    r"try again later|rate-limited|captcha|in your country"
    r"|video is not available"
    r"|HTTP Error (403|429)",
    re.IGNORECASE,
)


class ExtractionFailed(LookupError):
    """YouTube gave no usable answer, that says nothing about the item"""


def is_gone(error: str | None) -> bool:
    """the error says that the item is removed, private or terminated"""
    if not error or NOT_GONE_MESSAGES.search(error):
        return False

    return bool(GONE_MESSAGES.search(error))


class YtWrap:
    """wrap calls to yt"""

    BOT_MESSAGES = [
        "not a bot",
    ]
    BOT_ERROR_LOG = "YouTube bot detection, abort!"

    OBS_BASE = {
        "default_search": "ytsearch",
        "quiet": True,
        "socket_timeout": 10,
        "extractor_retries": 3,
        "retries": 10,
        "cachedir": path.abspath(
            path.join(EnvironmentSettings.CACHE_DIR, "ytdlp")
        ),
        "plugin_dirs": [],
    }

    def __init__(self, obs_request, config=False):
        self.obs_request = obs_request
        self.config = config
        self.cookie_key = ""
        self.loaded_cookie: str | None = None
        self.build_obs()

    def build_obs(self):
        """build yt-dlp obs"""
        self.obs = self.OBS_BASE.copy()
        deep_merge(self.obs, self.obs_request)
        if self.config:
            self._add_cookie()
            self._add_potoken_url()

        if getattr(settings, "DEBUG", False):
            del self.obs["quiet"]
            print(self.obs)

    def _add_cookie(self):
        """add cookie if enabled"""
        if self.config["downloads"]["cookie_import"]:
            self.cookie_key = "cookie"
        else:
            self.cookie_key = "cookie_temp"

        handler = CookieHandler(self.config)
        self.obs["cookiefile"] = handler.get(self.cookie_key)
        self.loaded_cookie = handler.stored

    def _add_potoken_url(self):
        """add bgutils token url"""
        if pot_provider_url := self.config["downloads"].get(
            "pot_provider_url"
        ):
            deep_merge(
                self.obs,
                {
                    "extractor_args": {
                        "youtubepot-bgutilhttp": {
                            "base_url": [pot_provider_url]
                        }
                    }
                },
            )
            return

        # from fork: https://github.com/bbilly1/bgutil-ytdlp-pot-provider
        deep_merge(
            self.obs,
            {
                "extractor_args": {
                    "youtubepot-bgutilhttp": {"disable": ["True"]}
                }
            },
        )

    def download(self, url):
        """make download request"""
        self.obs.update({"check_formats": "selected"})
        with yt_dlp.YoutubeDL(self.obs) as ydl:
            try:
                ydl.download([url])
            except yt_dlp.utils.DownloadError as err:
                print(f"{url}: failed to download with message {err}")
                if "Temporary failure in name resolution" in str(err):
                    raise ConnectionError("lost the internet, abort!") from err
                if any(m in str(err) for m in self.BOT_MESSAGES):
                    print(self.BOT_ERROR_LOG)
                    if self.config:
                        rand_sleep(self.config)
                    raise ConnectionError(self.BOT_ERROR_LOG) from err

                return False, str(err)

        self.store_cookie()

        return True, True

    def fetch_text(self, url: str) -> tuple[str | None, str | None]:
        """fetch a URL as UTF-8 text in memory, returning text and error"""
        try:
            with yt_dlp.YoutubeDL(self.obs) as ydl:
                with ydl.urlopen(url) as response:
                    text = response.read().decode("utf-8")
        except (
            RequestError,
            cookiejar.LoadError,
            yt_dlp.utils.DownloadError,
            UnicodeDecodeError,
        ) as err:
            print(f"{url}: failed to fetch text: {err}")
            return None, str(err)

        self.store_cookie()

        return text, None

    def extract(self, url) -> tuple[dict | None, str | None]:
        """
        make extract request
        returns response, error
        """
        with yt_dlp.YoutubeDL(self.obs) as ydl:
            try:
                response = ydl.extract_info(url)
            except cookiejar.LoadError as err:
                print(f"cookie file is invalid: {err}")
                return None, str(err)
            except yt_dlp.utils.ExtractorError as err:
                print(f"{url}: failed to extract: {err}, continue...")
                return None, str(err)
            except yt_dlp.utils.DownloadError as err:
                if "This channel does not have a" in str(err):
                    return None, None

                print(f"{url}: failed to get info from youtube: {err}")
                if "Temporary failure in name resolution" in str(err):
                    raise ConnectionError("lost the internet, abort!") from err
                if any(m in str(err) for m in self.BOT_MESSAGES):
                    print(self.BOT_ERROR_LOG)
                    if self.config:
                        rand_sleep(self.config)
                    raise ConnectionError(self.BOT_ERROR_LOG) from err

                return None, str(err)

        self.store_cookie()

        return response, None

    def store_cookie(self):
        """
        write a refreshed cookie back for next use, unless the stored one
        was replaced or revoked since this one was loaded
        """
        if not self.obs.get("cookiefile"):
            # empty in tests
            return

        self.obs["cookiefile"].seek(0)
        new_cookie = self.obs["cookiefile"].read().strip("\x00")

        if not new_cookie or new_cookie == self.loaded_cookie:
            return

        is_temp = self.cookie_key == "cookie_temp"
        stored = RedisArchivist().get_message_str(self.cookie_key)
        # the temp cookie expires by itself
        if stored != self.loaded_cookie and not (is_temp and stored is None):
            print(f"{self.cookie_key} was changed meanwhile, keep that")
            return

        print(f"refreshed stored {self.cookie_key}")
        RedisArchivist().set_message(
            self.cookie_key,
            new_cookie,
            expire=60 * 30 if is_temp else False,
            save=True,
        )
        self.loaded_cookie = new_cookie


class CookieHandler:
    """handle youtube cookie for yt-dlp"""

    COOKIE_EMPTY = "# Netscape HTTP Cookie File\n"

    def __init__(self, config):
        self.cookie_io = False
        self.stored: str | None = None
        self.config = config

    def get(self, message_str: str = "cookie"):
        """get cookie io stream"""
        self.stored = RedisArchivist().get_message_str(message_str)
        self.cookie_io = StringIO(self.stored or self.COOKIE_EMPTY)
        return self.cookie_io

    def set_cookie(self, cookie):
        """set cookie str and activate in config"""
        cookie_clean = cookie.strip("\x00")
        RedisArchivist().set_message("cookie", cookie_clean, save=True)
        RedisArchivist().del_message("cookie:valid")
        AppConfig().update_config({"downloads": {"cookie_import": True}})
        self.config["downloads"]["cookie_import"] = True
        print("[cookie]: activated and stored in Redis")

    @staticmethod
    def revoke():
        """revoke cookie"""
        RedisArchivist().del_message("cookie")
        RedisArchivist().del_message("cookie:valid")
        AppConfig().update_config({"downloads": {"cookie_import": False}})
        print("[cookie]: revoked")

    def validate(self) -> bool:
        """validate cookie using the liked videos playlist"""
        validation = RedisArchivist().get_message_dict("cookie:valid")
        if validation:
            print("[cookie]: used cached cookie validation")
            return bool(validation["status"])

        print("[cookie] validating cookie")
        obs_request = {
            "skip_download": True,
            "extract_flat": True,
        }
        validator = YtWrap(obs_request, self.config)
        response, error = validator.extract("LL")
        self.store_validation(bool(response))

        if not response:
            # YouTube can refresh the cookie anyway, extract keeps it if ok
            validator.store_cookie()
            mess_dict = {
                "status": "message:download",
                "id": "cookie-validation",
                "group": "download:cookie",
                "api_start": False,
                "api_stop": False,
                "level": "error",
                "title": "Cookie validation failed, exiting...",
                "messages": [str(error or "no answer from YouTube")],
            }
            RedisArchivist().set_message(
                "message:download", mess_dict, expire=4
            )
            print("[cookie]: validation failed, exiting...")

        print(f"[cookie]: validation success: {bool(response)}")
        return bool(response)

    @staticmethod
    def store_validation(response):
        """remember last validation"""
        now = datetime.now()
        message = {
            "status": response,
            "validated": int(now.timestamp()),
            "validated_str": now.strftime("%Y-%m-%d %H:%M"),
        }
        RedisArchivist().set_message("cookie:valid", message, expire=3600)
