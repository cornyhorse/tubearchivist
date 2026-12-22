"""
functionality:
- handle download and caching for thumbnails
- check for missing thumbnails
"""

import os
from time import sleep

import requests
from common.src.env_settings import EnvironmentSettings
from common.src.helper import is_missing
from mutagen.mp4 import MP4Cover
from PIL import Image, ImageFile, UnidentifiedImageError

ImageFile.LOAD_TRUNCATED_IMAGES = True


class ThumbManagerBase:
    """base class for thumbnail management"""

    CACHE_DIR = EnvironmentSettings.CACHE_DIR
    MEDIA_DIR = EnvironmentSettings.MEDIA_DIR
    VIDEO_DIR = os.path.join(CACHE_DIR, "videos")
    CHANNEL_DIR = os.path.join(CACHE_DIR, "channels")
    PLAYLIST_DIR = os.path.join(CACHE_DIR, "playlists")

    def __init__(self, item_id, item_type, fallback=False):
        self.item_id = item_id
        self.item_type = item_type
        self.fallback = fallback

    def download_raw(self, url):
        """download image from url, the fallback if there is none"""
        return self._download_image(url) or self.get_fallback()

    def _download_to(self, url, path):
        """
        image to store at path; None if the download failed and there is
        already one, a placeholder never replaces it
        """
        img_raw = self._download_image(url)
        if not img_raw and url and os.path.exists(path):
            print(f"{self.item_id}: keep existing {self.item_type} image")
            return None

        return img_raw or self.get_fallback()

    def _download_image(self, url):
        """download image from url, None if that failed"""
        if not url:
            return None

        for i in range(3):
            try:
                response = requests.get(url, stream=True, timeout=5)
                if response.ok:
                    try:
                        img = Image.open(response.raw)
                        return img if isinstance(img, Image.Image) else None

                    except (UnidentifiedImageError, OSError):
                        print(f"failed to open thumbnail: {url}")
                        return None

                if response.status_code == 404:
                    return None

            except (
                requests.exceptions.RequestException,
                requests.exceptions.ReadTimeout,
            ):
                print(f"{self.item_id}: retry thumbnail download {url}")
                sleep((i + 1) ** i)

        return None

    def get_fallback(self):
        """get fallback thumbnail if not available"""
        print(f"{self.item_id}: failed to extract thumbnail, use fallback")
        if self.fallback:
            img_raw = Image.open(self.fallback)
            return img_raw

        app_root = EnvironmentSettings.APP_DIR
        default_map = {
            "video": os.path.join(
                app_root, "static/img/default-video-thumb.jpg"
            ),
            "playlist": os.path.join(
                app_root, "static/img/default-playlist-thumb.jpg"
            ),
            "icon": os.path.join(
                app_root, "static/img/default-channel-icon.jpg"
            ),
            "banner": os.path.join(
                app_root, "static/img/default-channel-banner.jpg"
            ),
            "tvart": os.path.join(
                app_root, "static/img/default-channel-art.jpg"
            ),
        }

        img_raw = Image.open(default_map[self.item_type])

        return img_raw


class ThumbManager(ThumbManagerBase):
    """handle thumbnails related functions"""

    def __init__(self, item_id, item_type="video", fallback=False):
        super().__init__(item_id, item_type, fallback=fallback)

    def download(self, url):
        """download thumbnail"""
        print(f"{self.item_id}: download {self.item_type} thumbnail")
        if self.item_type == "video":
            self.download_video_thumb(url)
        elif self.item_type == "channel":
            self.download_channel_art(url)
        elif self.item_type == "playlist":
            self.download_playlist_thumb(url)

    def delete(self):
        """delete thumbnail file"""
        print(f"{self.item_id}: delete {self.item_type} thumbnail")
        if self.item_type == "video":
            self.delete_video_thumb()
        elif self.item_type == "channel":
            self.delete_channel_thumb()
        elif self.item_type == "playlist":
            self.delete_playlist_thumb()

    def download_video_thumb(self, url, skip_existing=False):
        """pass url for video thumbnail"""
        folder_path = os.path.join(self.VIDEO_DIR, self.item_id[0].lower())
        thumb_path = self.vid_thumb_path(absolute=True)

        if skip_existing and os.path.exists(thumb_path):
            return

        os.makedirs(folder_path, exist_ok=True)
        img_raw = self._download_to(url, thumb_path)
        if not img_raw:
            return

        width, height = img_raw.size

        if not width / height == 16 / 9:
            new_height = width / 16 * 9
            offset = (height - new_height) / 2
            img_raw = img_raw.crop((0, offset, width, height - offset))

        img_raw.convert("RGB").save(thumb_path)

    def vid_thumb_path(self, absolute=False, create_folder=False):
        """build expected path for video thumbnail from youtube_id"""
        folder_name = self.item_id[0].lower()
        folder_path = os.path.join("videos", folder_name)
        thumb_path = os.path.join(folder_path, f"{self.item_id}.jpg")
        if absolute:
            thumb_path = os.path.join(self.CACHE_DIR, thumb_path)

        if create_folder:
            folder_path = os.path.join(self.CACHE_DIR, folder_path)
            os.makedirs(folder_path, exist_ok=True)

        return thumb_path

    def download_channel_art(self, urls, skip_existing=False):
        """pass tuple of channel thumbnails"""
        channel_thumb, channel_banner, channel_tv = urls
        self._download_channel_thumb(channel_thumb, skip_existing)
        self._download_channel_banner(channel_banner, skip_existing)
        self._download_channel_tv(channel_tv, skip_existing)

    def _download_channel_thumb(self, channel_thumb, skip_existing):
        """download channel thumbnail"""

        thumb_path = os.path.join(
            self.CHANNEL_DIR, f"{self.item_id}_thumb.jpg"
        )
        self.item_type = "icon"

        if skip_existing and os.path.exists(thumb_path):
            return

        if img_raw := self._download_to(channel_thumb, thumb_path):
            img_raw.convert("RGB").save(thumb_path)

    def _download_channel_banner(self, channel_banner, skip_existing):
        """download channel banner"""

        banner_path = os.path.join(
            self.CHANNEL_DIR, self.item_id + "_banner.jpg"
        )
        self.item_type = "banner"
        if skip_existing and os.path.exists(banner_path):
            return

        if img_raw := self._download_to(channel_banner, banner_path):
            img_raw.convert("RGB").save(banner_path)

    def _download_channel_tv(self, channel_tv, skip_existing):
        """download channel tv art"""
        art_path = os.path.join(self.CHANNEL_DIR, self.item_id + "_tvart.jpg")
        self.item_type = "tvart"
        if skip_existing and os.path.exists(art_path):
            return

        if img_raw := self._download_to(channel_tv, art_path):
            img_raw.convert("RGB").save(art_path)

    def download_playlist_thumb(self, url, skip_existing=False):
        """pass thumbnail url"""
        thumb_path = os.path.join(self.PLAYLIST_DIR, f"{self.item_id}.jpg")
        if skip_existing and os.path.exists(thumb_path):
            return

        img_raw = (
            self._download_to(url, thumb_path)
            if not isinstance(url, str) or url.startswith("http")
            else Image.open(os.path.join(self.CACHE_DIR, url))
        )
        if not img_raw:
            return

        width, height = img_raw.size

        if not width / height == 16 / 9:
            new_height = width / 16 * 9
            offset = (height - new_height) / 2
            img_raw = img_raw.crop((0, offset, width, height - offset))
        img_raw = img_raw.resize((336, 189))
        img_raw.convert("RGB").save(thumb_path)

    def get_art_tags(self, json_data: dict) -> dict:
        """cached artwork of the video, its channel and playlists as tags"""
        channel_id = json_data["channel"]["channel_id"]
        channel_art = os.path.join(self.CHANNEL_DIR, channel_id)
        art_paths = {
            "covr": self.vid_thumb_path(absolute=True),
            "channel_banner": f"{channel_art}_banner.jpg",
            "channel_icon": f"{channel_art}_thumb.jpg",
            "channel_tv": f"{channel_art}_tvart.jpg",
        }
        for playlist_id in json_data.get("playlist") or []:
            art_paths[f"playlist_{playlist_id}"] = os.path.join(
                self.PLAYLIST_DIR, f"{playlist_id}.jpg"
            )

        tags = {}
        for key, art_path in art_paths.items():
            if not os.path.exists(art_path):
                continue

            with open(art_path, "rb") as f:
                cover = MP4Cover(f.read(), imageformat=MP4Cover.FORMAT_JPEG)

            tag = key if key == "covr" else f"----:com.tubearchivist:{key}"
            tags[tag] = [cover]

        return tags

    def delete_video_thumb(self):
        """delete video thumbnail if exists"""
        thumb_path = self.vid_thumb_path()
        to_delete = os.path.join(self.CACHE_DIR, thumb_path)
        if os.path.exists(to_delete):
            os.remove(to_delete)

    def delete_channel_thumb(self):
        """delete all artwork of channel"""
        thumb = os.path.join(self.CHANNEL_DIR, f"{self.item_id}_thumb.jpg")
        banner = os.path.join(self.CHANNEL_DIR, f"{self.item_id}_banner.jpg")
        tv = os.path.join(self.CHANNEL_DIR, f"{self.item_id}_tvart.jpg")
        if os.path.exists(thumb):
            os.remove(thumb)
        if os.path.exists(banner):
            os.remove(banner)
        if os.path.exists(tv):
            os.remove(tv)

    def delete_playlist_thumb(self):
        """delete playlist thumbnail"""
        thumb_path = os.path.join(self.PLAYLIST_DIR, f"{self.item_id}.jpg")
        if os.path.exists(thumb_path):
            os.remove(thumb_path)


def _progress(task, label: str, idx: int, total: int) -> None:
    """send progress for a long running loop every 100 items"""
    if task and (idx % 100 == 0 or idx == total):
        message = [f"Processing {label} {idx}/{total}"]
        task.send_progress(message, progress=idx / total)


class ThumbValidator:
    """validate thumbnails"""

    def __init__(self, task=False):
        self.task = task

    def validate(self):
        """download missing artwork of active items and pending downloads"""
        # pylint: disable=import-outside-toplevel
        from channel.models import Channel
        from download.models import Download
        from playlist.models import Playlist
        from video.models import Video

        videos = list(
            Video.objects.filter(active=True, source="youtube").values_list(
                "youtube_id", "vid_thumb_url"
            )
        ) + list(
            Download.objects.filter(status="pending").values_list(
                "youtube_id", "vid_thumb_url"
            )
        )
        print("ta_video: validate artwork")
        for idx, (youtube_id, url) in enumerate(videos, start=1):
            ThumbManager(youtube_id).download_video_thumb(
                url, skip_existing=True
            )
            _progress(self.task, "Videos", idx, len(videos))

        channels = list(Channel.objects.filter(active=True, source="youtube"))
        print("ta_channel: validate artwork")
        for idx, channel in enumerate(channels, start=1):
            urls = (channel.thumb_url, channel.banner_url, channel.tvart_url)
            handler = ThumbManager(channel.channel_id)
            handler.download_channel_art(urls, skip_existing=True)
            _progress(self.task, "Channels", idx, len(channels))

        playlists = list(Playlist.objects.filter(active=True))
        print("ta_playlist: validate artwork")
        for idx, playlist in enumerate(playlists, start=1):
            handler = ThumbManager(playlist.playlist_id)
            handler.download_playlist_thumb(
                playlist.thumbnail, skip_existing=True
            )
            _progress(self.task, "Playlists", idx, len(playlists))

    def clean_up(self):
        """clean up all thumbs"""
        self._clean_up_vids()
        self._clean_up_channels()
        self._clean_up_playlists()

    def _clean_up_vids(self):
        """clean unneeded vid thumbs"""
        video_dir = os.path.join(EnvironmentSettings.CACHE_DIR, "videos")
        video_folders = os.listdir(video_dir)
        for video_folder in video_folders:
            folder_path = os.path.join(video_dir, video_folder)
            thumbs_is = {i.split(".")[0] for i in os.listdir(folder_path)}
            thumbs_should = self._get_vid_thumbs_should(video_folder)
            to_delete = thumbs_is - thumbs_should
            for thumb in to_delete:
                delete_path = os.path.join(folder_path, f"{thumb}.jpg")
                os.remove(delete_path)

            if to_delete:
                message = (
                    f"[thumbs][video][{video_folder}] "
                    + f"delete {len(to_delete)} unused thumbnails"
                )
                print(message)
                if self.task:
                    self.task.send_progress([message])

    @staticmethod
    def _get_vid_thumbs_should(video_folder: str) -> set[str]:
        """ids of videos and queue items whose thumb lives in video_folder"""
        # pylint: disable=import-outside-toplevel
        from download.models import Download
        from video.models import Video

        thumbs_should = set()
        for model in (Video, Download):
            thumbs_should.update(
                model.objects.filter(
                    youtube_id__istartswith=video_folder
                ).values_list("youtube_id", flat=True)
            )

        return thumbs_should

    def _clean_up_channels(self):
        """clean unneeded channel thumbs"""
        channel_dir = os.path.join(EnvironmentSettings.CACHE_DIR, "channels")
        channel_art = os.listdir(channel_dir)
        thumbs_is = {"_".join(i.split("_")[:-1]) for i in channel_art}
        to_delete = is_missing(list(thumbs_is), "ta_channel", "channel_id")
        for channel_thumb in channel_art:
            # <channel id>_<kind>.jpg; ids are not all 24 characters long
            if channel_thumb.rsplit("_", 1)[0] in to_delete:
                delete_path = os.path.join(channel_dir, channel_thumb)
                os.remove(delete_path)

        if to_delete:
            message = (
                "[thumbs][channel] "
                + f"delete {len(to_delete)} unused channel art"
            )
            print(message)
            if self.task:
                self.task.send_progress([message])

    def _clean_up_playlists(self):
        """clean up unneeded playlist thumbs"""
        playlist_dir = os.path.join(EnvironmentSettings.CACHE_DIR, "playlists")
        playlist_art = os.listdir(playlist_dir)
        thumbs_is = {i.split(".")[0] for i in playlist_art}
        to_delete = is_missing(list(thumbs_is), "ta_playlist", "playlist_id")
        for playlist_id in to_delete:
            delete_path = os.path.join(playlist_dir, f"{playlist_id}.jpg")
            os.remove(delete_path)

        if to_delete:
            message = (
                "[thumbs][playlist] "
                + f"delete {len(to_delete)} unused playlist art"
            )
            print(message)
            if self.task:
                self.task.send_progress([message])
