"""
functionality:
- get metadata from youtube for a video
- index and update in the database
"""

import json
import os
from datetime import datetime

import requests
from channel.src import index as ta_channel
from common.src.env_settings import EnvironmentSettings
from common.src.helper import get_duration_sec, get_duration_str
from common.src.index_generic import YouTubeItem
from django.conf import settings
from download.src.thumbnails import ThumbManager
from playlist.src import index as ta_playlist
from ryd_client import ryd_client
from video.models import Video
from video.src.comments import Comments
from video.src.constants import VideoTypeEnum
from video.src.media_streams import MediaStreamExtractor
from video.src.media_write import TA_TAG, write_tags
from video.src.subtitle import YoutubeSubtitle, save_subtitle_lines


class SponsorBlock:
    """handle sponsor block integration"""

    API = "https://sponsor.ajay.app/api"

    def __init__(self):
        self.user_agent = f"{settings.TA_UPSTREAM} {settings.TA_VERSION}"
        self.last_refresh = int(datetime.now().timestamp())

    def get_timestamps(self, youtube_id):
        """get timestamps from the API, False if it didn't answer"""
        url = f"{self.API}/skipSegments"
        headers = {"User-Agent": self.user_agent}
        categories = [
            "sponsor",
            "selfpromo",
            "interaction",
            "intro",
            "outro",
            "preview",
            "music_offtopic",
            "poi_highlight",
            "filler",
        ]
        params = {
            "videoID": youtube_id,
            "category": categories,
        }
        print(f"{youtube_id}: get sponsorblock timestamps")
        try:
            response = requests.get(
                url, headers=headers, params=params, timeout=10
            )
            if response.status_code == 404:
                # no segments for this video
                return {
                    "last_refresh": self.last_refresh,
                    "is_enabled": True,
                    "segments": [],
                }

            response.raise_for_status()
            all_segments = response.json()
        except requests.RequestException as err:
            print(f"{youtube_id}: sponsorblock API error: {str(err)}")
            return False

        return self._get_sponsor_dict(all_segments)

    def _get_sponsor_dict(self, all_segments):
        """format and process response"""
        has_unlocked = not any(i.get("locked") for i in all_segments)

        # Set only sponsor to skip (retain legacy behaviour)
        categories_skip = ["sponsor"]
        for segment in all_segments:
            segment_category = segment["category"]
            if segment_category in categories_skip:
                segment["actionType"] = "skip"
            else:
                segment["actionType"] = "none"

        sponsor_dict = {
            "last_refresh": self.last_refresh,
            "has_unlocked": has_unlocked,
            "is_enabled": True,
            "segments": all_segments,
        }
        return sponsor_dict


class YoutubeVideo(YouTubeItem, YoutubeSubtitle):
    """represents a single youtube video"""

    model = Video
    yt_base = "https://www.youtube.com/watch?v="

    def __init__(self, youtube_id, video_type=VideoTypeEnum.VIDEOS):
        super().__init__(youtube_id)
        self.channel_id = False
        self.video_type = video_type
        self.offline_import = False
        # asked for segments without getting an answer
        self.sponsorblock_failed = False
        # subtitle lines found while building, written by save_to_db
        self.pending_subtitle_lines: list[dict] = []

    def save_to_db(self):
        """save the video, then its pending subtitle lines"""
        super().save_to_db()
        save_subtitle_lines(self.youtube_id, self.pending_subtitle_lines)
        self.pending_subtitle_lines = []

    def build_json(self, youtube_meta_overwrite=False, media_path=False):
        """build json dict of video"""
        try:
            self.get_from_youtube()
        except Exception:  # pylint: disable=broad-except
            if not youtube_meta_overwrite:
                # only raise if we don't have youtube_meta_overwrite
                raise

        if not self.youtube_meta and not youtube_meta_overwrite:
            return

        if not self.youtube_meta:
            self.youtube_meta = youtube_meta_overwrite
            self.offline_import = True

        self.process_youtube_meta()
        self._add_channel()
        self._add_stats()
        self.add_file_path()
        self.add_player(media_path)
        self.add_streams(media_path)
        if self.config["downloads"]["integrate_ryd"]:
            self._get_ryd_stats()

        if self._check_get_sb():
            self._get_sponsorblock()

        return

    def _check_get_sb(self):
        """check if need to run sponsor block"""
        integrate = self.config["downloads"]["integrate_sponsorblock"]

        overwrite = self.json_data["channel"].get("channel_overwrites") or {}
        if "integrate_sponsorblock" in overwrite:
            return overwrite.get("integrate_sponsorblock")

        return integrate

    def process_youtube_meta(self):
        """extract relevant fields from youtube"""
        self._validate_id()
        self.channel_id = self.youtube_meta["channel_id"]
        last_refresh = int(datetime.now().timestamp())
        self.json_data = {
            "active": True,
            "category": self.youtube_meta.get("categories", []),
            "date_downloaded": last_refresh,
            "published": self._build_published(),
            "tags": self.youtube_meta.get("tags", []),
            "title": self.youtube_meta["title"],
            "vid_last_refresh": last_refresh,
            "vid_thumb_url": self.youtube_meta["thumbnail"],
            "vid_type": self.video_type.value,
            "youtube_id": self.youtube_id,
        }

        if description := self.youtube_meta.get("description"):
            self.json_data["description"] = description

    def _build_published(self) -> int | str:
        """build published date or timestamp"""
        timestamp = self.youtube_meta.get("timestamp")
        if timestamp and isinstance(timestamp, int):
            return timestamp

        if timestamp and isinstance(timestamp, float):
            return int(timestamp)

        if timestamp and isinstance(timestamp, str):
            try:
                # scientific string
                return int(float(timestamp))
            except (TypeError, ValueError):
                pass

        upload_date = self.youtube_meta["upload_date"]
        if not upload_date:
            raise ValueError(
                f"Could not extract published date for {self.youtube_id}"
            )
        upload_date_time = datetime.strptime(upload_date, "%Y%m%d")
        published = upload_date_time.strftime("%Y-%m-%d")

        return published

    def _validate_id(self):
        """validate expected video ID, raise value error on mismatch"""
        remote_id = self.youtube_meta["id"]

        if not self.youtube_id == remote_id:
            # unexpected redirect
            message = (
                f"[reindex][{self.youtube_id}] got an unexpected redirect "
                + f"to {remote_id}, you are probably getting blocked by YT. "
                "See FAQ for more details."
            )
            raise ValueError(message)

    def _add_channel(self):
        """add channel dict to video json_data"""
        channel = ta_channel.YoutubeChannel(self.channel_id)
        channel.build_json(upload=True, fallback=self.youtube_meta)
        self.json_data.update({"channel": channel.json_data})

    def _add_stats(self):
        """add stats dicst to json_data"""
        stats = {
            "view_count": self.youtube_meta.get("view_count") or 0,
            "like_count": self.youtube_meta.get("like_count") or 0,
            "dislike_count": self.youtube_meta.get("dislike_count") or 0,
            "average_rating": self.youtube_meta.get("average_rating") or 0,
        }
        self.json_data.update({"stats": stats})

    def build_dl_cache_path(self):
        """find video path in dl cache"""
        cache_dir = EnvironmentSettings.CACHE_DIR
        video_id = self.json_data["youtube_id"]
        cache_path = f"{cache_dir}/download/{video_id}.mp4"
        if os.path.exists(cache_path):
            return cache_path

        channel_path = os.path.join(
            EnvironmentSettings.MEDIA_DIR,
            self.json_data["channel"]["channel_id"],
            f"{video_id}.mp4",
        )
        if os.path.exists(channel_path):
            return channel_path

        raise FileNotFoundError

    def add_player(self, media_path=False):
        """add player information for new videos"""
        vid_path = media_path or self.build_dl_cache_path()
        duration = get_duration_sec(vid_path)

        self.json_data.update(
            {
                "player": {
                    "duration": duration,
                    "duration_str": get_duration_str(duration),
                    "watched": False,
                }
            }
        )

    def add_streams(self, media_path=False):
        """add stream metadata"""
        vid_path = media_path or self.build_dl_cache_path()
        media = MediaStreamExtractor(vid_path)
        self.json_data.update(
            {
                "streams": media.extract_metadata(),
                "media_size": media.get_file_size(),
            }
        )

    def add_file_path(self):
        """build media_url for where file will be located"""
        self.json_data["media_url"] = os.path.join(
            self.json_data["channel"]["channel_id"],
            self.json_data["youtube_id"] + ".mp4",
        )

    def delete_media_file(self):
        """delete video file, subtitle files and the video in the index"""
        print(f"{self.youtube_id}: delete video")
        self.get_from_db()
        if not self.json_data:
            raise FileNotFoundError

        video_base = EnvironmentSettings.MEDIA_DIR
        media_url = self.json_data.get("media_url")
        file_path = os.path.join(video_base, media_url)
        try:
            os.remove(file_path)
        except FileNotFoundError:
            print(f"{self.youtube_id}: failed {media_url}, continue.")

        YoutubeSubtitle(self).delete_files()
        self.drop_from_index()

    def drop_from_index(self):
        """delete the video in the index, files stay; json_data is loaded"""
        self.del_in_playlists()
        self.delete_from_db()

    def del_in_playlists(self):
        """
        remove from custom playlists; regular playlists keep the entry,
        and downloaded is derived from the video existing
        """
        for playlist_id in self.json_data.get("playlist") or []:
            playlist = ta_playlist.YoutubePlaylist(playlist_id)
            playlist.get_from_db()
            if (
                playlist.json_data
                and playlist.json_data["playlist_type"] == "custom"
            ):
                print(f"{playlist_id}: delete video {self.youtube_id}")
                playlist.del_video(self.youtube_id)
                playlist.save_to_db()

    def _get_ryd_stats(self):
        """get optional stats from returnyoutubedislikeapi.com"""
        # pylint: disable=broad-except
        try:
            print(f"{self.youtube_id}: get ryd stats")
            result = ryd_client.get(self.youtube_id)
        except Exception as err:
            print(f"{self.youtube_id}: failed to query ryd api {err}")
            return

        if result["status"] == 404:
            return

        dislikes = {
            "dislike_count": result.get("dislikes") or 0,
            "average_rating": result.get("rating") or 0,
        }
        self.json_data["stats"].update(dislikes)

    def _get_sponsorblock(self):
        """get optional sponsorblock timestamps from sponsor.ajay.app"""
        sponsorblock = SponsorBlock().get_timestamps(self.youtube_id)
        self.sponsorblock_failed = not sponsorblock
        if sponsorblock:
            self.json_data["sponsorblock"] = sponsorblock

    def check_subtitles(self, subtitle_files=False):
        """optionally add subtitles"""
        if self.offline_import and subtitle_files:
            indexed = self._offline_subtitles(subtitle_files)
            self.json_data["subtitles"] = indexed
            return

        if not self.youtube_meta:
            print(f"{self.youtube_id}: skip subtitle check without metadata")
            return

        handler = YoutubeSubtitle(self)
        subtitles = handler.get_subtitles()
        if subtitles:
            indexed = handler.download_subtitles(relevant_subtitles=subtitles)
            self.json_data["subtitles"] = indexed

    def _offline_subtitles(self, subtitle_files):
        """import offline subtitles"""
        base_name, _ = os.path.splitext(self.json_data["media_url"])
        subtitles = []
        for subtitle in subtitle_files:
            lang = subtitle.split(".")[-2]
            subtitle_media_url = f"{base_name}.{lang}.vtt"
            to_add = {
                "ext": "vtt",
                "url": None,
                "name": lang,
                "lang": lang,
                "source": "file",
                "media_url": subtitle_media_url,
            }
            subtitles.append(to_add)

        return subtitles

    def embed_metadata(self):
        """embed metadata for video"""
        if not self.json_data:
            self.get_from_db()

        if not self.json_data:
            print(f"{self.youtube_id}: skip embed, video not indexed")
            return

        if self.json_data.get("source") == "archive":
            # the file is the user's own, possibly hardlinked to the original
            return

        if not self.config["downloads"].get("add_metadata"):
            return

        file_path = os.path.join(
            EnvironmentSettings.MEDIA_DIR, self.json_data["media_url"]
        )
        if not os.path.exists(file_path):
            print(f"{self.youtube_id}: skip embed, file not found")
            return

        print(f"{self.youtube_id}: embed metadata")
        try:
            tags = self._get_text_tags()
            tags.update(
                ThumbManager(self.youtube_id).get_art_tags(self.json_data)
            )
            if not write_tags(file_path, tags):
                print(f"{self.youtube_id}: metadata is already embedded")
        except Exception as err:  # pylint: disable=broad-except
            print(f"{self.youtube_id}: embed failed, file unchanged: {err}")

    def _get_text_tags(self) -> dict:
        """text metadata as mp4 tags"""
        tags = {
            "\xa9nam": [self.json_data["title"]],
            "\xa9ART": [self.json_data["channel"]["channel_name"]],
            TA_TAG: [self._get_to_embed().encode("utf-8")],
        }
        if description := self.json_data.get("description"):
            tags["desc"] = [description]
            # synopsis
            tags["ldes"] = [description]

        return tags

    def _get_to_embed(self) -> str:
        """get metadata json str to embed"""
        comments = None
        if self.json_data.get("comment_count"):
            comments = Comments(self.youtube_id).get_comments()

        subtitles = None
        if self.json_data.get("subtitles"):
            subtitles = YoutubeSubtitle(video=self).get_indexed_subtitles()

        playlists = None
        if self.json_data.get("playlist"):
            playlists = []
            for playlist_id in self.json_data["playlist"]:
                playlist = ta_playlist.YoutubePlaylist(playlist_id)
                playlist.get_from_db()
                playlists.append(playlist.json_data)

        to_embed = json.dumps(
            {
                "video": self.json_data,
                "comments": comments,
                "subtitles": subtitles,
                "playlists": playlists,
                "version": settings.TA_VERSION,
            }
        )

        return to_embed


def index_new_video(youtube_id, video_type=VideoTypeEnum.VIDEOS):
    """combined classes to create new video in index"""
    from appsettings.src.reindex import Reindex

    video = YoutubeVideo(youtube_id, video_type=video_type)
    video.get_from_db()
    if video.json_data:
        # reindex only for force redownload
        video = Reindex().reindex_single_video(
            youtube_id=youtube_id, from_download=True
        )
        if not video:
            raise ValueError("failed to get metadata for " + youtube_id)

        return video.json_data

    video.build_json()

    if not video.json_data:
        raise ValueError("failed to get metadata for " + youtube_id)

    video.check_subtitles()
    url = video.json_data["vid_thumb_url"]
    ThumbManager(item_id=video.youtube_id).download_video_thumb(url=url)
    video.save_to_db()

    return video.json_data
