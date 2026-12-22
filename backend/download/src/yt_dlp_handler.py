"""
functionality:
- handle yt_dlp
- build options and post processor
- download video files
- move to archive
"""

import os
import shutil
from datetime import datetime, timedelta, timezone
from typing import Callable

import yt_dlp
from appsettings.src.config import AppConfig
from channel.models import Source
from channel.src.index import YoutubeChannel
from common.src.env_settings import EnvironmentSettings
from common.src.helper import (
    get_channel_overwrites,
    get_duration_str,
    get_playlists,
    ignore_filelist,
    rand_sleep,
)
from common.src.ta_redis import RedisQueue
from download.models import Download, DownloadStatus
from download.src.yt_dlp_base import YtWrap
from playlist.models import Playlist
from playlist.src.index import YoutubePlaylist
from video.models import Video
from video.src.comments import CommentList
from video.src.constants import VideoTypeEnum
from video.src.index import YoutubeVideo, index_new_video


class DownloaderBase:
    """base class for shared config"""

    CACHE_DIR = EnvironmentSettings.CACHE_DIR
    MEDIA_DIR = EnvironmentSettings.MEDIA_DIR
    CHANNEL_QUEUE = "download:channel"
    PLAYLIST_QUEUE = "download:playlist:full"
    PLAYLIST_QUICK = "download:playlist:quick"
    VIDEO_QUEUE = "download:video"

    def __init__(self, task=None):
        self.task = task
        self.config = AppConfig().config
        self.channel_overwrites = get_channel_overwrites()
        self.now = datetime.now(timezone.utc)


class VideoDownloader(DownloaderBase):
    """handle the video download functionality"""

    def __init__(self, task=False):
        super().__init__(task)
        self.obs = False
        self._build_obs()

    def download_one(self, video_data: dict) -> bool:
        """
        download, index and archive one queued video; post processing runs
        separately for everything downloaded since it last ran
        False if the download failed, the error is stored on the item
        """
        youtube_id = video_data["youtube_id"]
        channel_id = video_data["channel_id"]
        print(f"{youtube_id}: Downloading video")
        self._notify(video_data, "Validate download format")

        if not self._dl_single_vid(youtube_id, channel_id):
            return False

        self._notify(video_data, "Add video metadata to index", progress=1)
        video_type = VideoTypeEnum(video_data["vid_type"])
        vid_dict = index_new_video(youtube_id, video_type=video_type)
        RedisQueue(self.CHANNEL_QUEUE).add(channel_id)
        RedisQueue(self.VIDEO_QUEUE).add(youtube_id)

        self._notify(video_data, "Move downloaded file to archive")
        self.move_to_archive(vid_dict)
        self._delete_from_pending(youtube_id)
        return True

    def _notify(self, video_data, message, progress=False):
        """send progress notification to task"""
        if not self.task:
            return

        typ = VideoTypeEnum(video_data["vid_type"]).value.rstrip("s").title()
        title = video_data.get("title")
        self.task.send_progress(
            [f"Processing {typ}: {title}", message], progress=progress
        )

    def _progress_hook(self, response):
        """process the progress_hooks from yt_dlp, stops a stopped job"""
        if self.task and self.task.is_stopped():
            raise yt_dlp.utils.DownloadCancelled("stopped")

        progress = False
        try:
            size = response.get("_total_bytes_str")
            if size.strip() == "N/A":
                size = response.get("_total_bytes_estimate_str", "N/A")

            percent = response["_percent_str"]
            progress = float(percent.strip("%")) / 100
            speed = response["_speed_str"]
            eta = response["_eta_str"]
            message = f"{percent} of {size} at {speed} - time left: {eta}"
            detail = {
                "speed": speed.strip(),
                "eta_seconds": response.get("eta"),
            }
        except KeyError:
            message = "processing"
            detail = {}

        if self.task:
            title = response["info_dict"]["title"]
            self.task.send_progress(
                [title, message], progress=progress, **detail
            )

    def _build_obs(self):
        """collection to build all obs passed to yt-dlp"""
        self._build_obs_basic()
        self._build_obs_user()
        self._build_obs_postprocessors()

    def _build_obs_basic(self):
        """initial obs"""
        self.obs = {
            "merge_output_format": "mp4",
            "outtmpl": (self.CACHE_DIR + "/download/%(id)s.mp4"),
            "progress_hooks": [self._progress_hook],
            "noprogress": True,
            "continuedl": True,
            "writethumbnail": False,
            "noplaylist": True,
            "color": "no_color",
        }

    def _build_obs_user(self):
        """build user customized options"""
        if self.config["downloads"]["format"]:
            self.obs["format"] = self.config["downloads"]["format"]
        if self.config["downloads"]["format_sort"]:
            format_sort = self.config["downloads"]["format_sort"]
            format_sort_list = [i.strip() for i in format_sort.split(",")]
            self.obs["format_sort"] = format_sort_list
        if self.config["downloads"]["limit_speed"]:
            self.obs["ratelimit"] = (
                self.config["downloads"]["limit_speed"] * 1024
            )

        throttle = self.config["downloads"]["throttledratelimit"]
        if throttle:
            self.obs["throttledratelimit"] = throttle * 1024

    def _build_obs_postprocessors(self):
        """add postprocessor to obs"""
        postprocessors = []

        if self.config["downloads"]["add_metadata"]:
            # full metadata is added in DownloadPostProcess
            postprocessors.append(
                {
                    "key": "FFmpegMetadata",
                    "add_chapters": True,
                }
            )

        self.obs["postprocessors"] = postprocessors

    def _set_overwrites(self, obs: dict, channel_id: str) -> None:
        """add overwrites to obs"""
        overwrites = self.channel_overwrites.get(channel_id)
        if overwrites and overwrites.get("download_format"):
            obs["format"] = overwrites.get("download_format")

    def _dl_single_vid(self, youtube_id: str, channel_id: str) -> bool:
        """download single video"""
        obs = self.obs.copy()
        self._set_overwrites(obs, channel_id)
        dl_cache = os.path.join(self.CACHE_DIR, "download")

        success, message = YtWrap(obs, self.config).download(youtube_id)
        if not success:
            self._handle_error(youtube_id, message)

        if self.obs["writethumbnail"]:
            # webp files don't get cleaned up automatically
            all_cached = ignore_filelist(os.listdir(dl_cache))
            to_clean = [i for i in all_cached if not i.endswith(".mp4")]
            for file_name in to_clean:
                file_path = os.path.join(dl_cache, file_name)
                os.remove(file_path)

        return success

    @staticmethod
    def _handle_error(youtube_id, message):
        """store error message"""
        Download.objects.filter(youtube_id=youtube_id).update(message=message)

    def move_to_archive(self, vid_dict):
        """move downloaded video from cache to archive"""
        host_uid = EnvironmentSettings.HOST_UID
        host_gid = EnvironmentSettings.HOST_GID
        # make folder
        folder = os.path.join(
            self.MEDIA_DIR, vid_dict["channel"]["channel_id"]
        )
        if not os.path.exists(folder):
            os.makedirs(folder)
            if host_uid and host_gid:
                os.chown(folder, host_uid, host_gid)
        # move media file
        media_file = vid_dict["youtube_id"] + ".mp4"
        old_path = os.path.join(self.CACHE_DIR, "download", media_file)
        new_path = os.path.join(self.MEDIA_DIR, vid_dict["media_url"])
        # move media file and fix permission
        shutil.move(old_path, new_path, copy_function=shutil.copyfile)
        if host_uid and host_gid:
            os.chown(new_path, host_uid, host_gid)

    @staticmethod
    def _delete_from_pending(youtube_id):
        """delete downloaded video from the queue if its there"""
        Download.objects.filter(youtube_id=youtube_id).delete()


class DownloadPostProcess(DownloaderBase):
    """
    handle task to run after download queue finishes, for the videos
    downloaded until now; later ones are for the next run
    """

    def __init__(self, task=None):
        super().__init__(task)
        self.video_ids = RedisQueue(self.VIDEO_QUEUE).get_all()
        self.failed: list[str] = []

    def run(self):
        """
        run all functions, one that fails doesn't stop the others; raises
        after the last one if anything failed
        """
        for step in (
            self.auto_delete_all,
            self.auto_delete_overwrites,
            self.refresh_playlist,
            self.match_videos,
            self.get_comments,
            self.embed_metadata,
        ):
            try:
                step()
            except Exception as err:  # pylint: disable=broad-except
                self._fail([f"{step.__name__} failed", str(err)])

        self._clear_handled()
        if self.failed:
            raise RuntimeError("; ".join(self.failed))

    def _clear_handled(self) -> None:
        """a video that finished meanwhile stays in the queue"""
        if self.video_ids:
            queue = RedisQueue(self.VIDEO_QUEUE)
            queue.conn.zrem(queue.key, *self.video_ids)

    def _fail(self, message: list[str]) -> None:
        """show a failure, and remember it for the result of the run"""
        self.failed.append(": ".join(message))
        self._report(message)

    def _report(self, message: list[str]) -> None:
        """show a failure"""
        print(message)
        if self.task:
            self.task.send_progress(message, level="error")

    def _process_queue(
        self, queue_name: str, item_type: str, handle: Callable
    ) -> None:
        """
        call handle(item_id, position, total) for all in queue; an item that
        fails is reported and skipped, without a connection the rest waits
        for the next run
        """
        queue = RedisQueue(queue_name)
        while True:
            total = queue.max_score()
            item_id, idx = queue.get_next()
            if not item_id or not idx or not total:
                break

            try:
                handle(item_id, idx, total)
            except ConnectionError:
                queue.add(item_id)
                raise
            except Exception as err:  # pylint: disable=broad-except
                self._report(
                    [f"{item_id}: skip failed {item_type} import", str(err)]
                )

    def auto_delete_all(self):
        """handle auto delete"""
        autodelete_days = self.config["downloads"]["autodelete_days"]
        if not autodelete_days:
            return

        print(f"auto delete older than {autodelete_days} days")
        cutoff = self.now - timedelta(days=autodelete_days)
        videos = Video.objects.filter(
            watched=True,
            watched_date__lte=cutoff,
            channel__autodelete_days__isnull=True,
        ).order_by("watched_date")
        self._auto_delete_watched(videos)

    def auto_delete_overwrites(self):
        """handle per channel auto delete from overwrites"""
        for channel_id, value in self.channel_overwrites.items():
            autodelete_days = value.get("autodelete_days")
            if not autodelete_days or autodelete_days < 0:
                # never
                continue

            print(f"{channel_id}: delete older than {autodelete_days}d")
            cutoff = self.now - timedelta(days=autodelete_days)
            videos = Video.objects.filter(
                channel_id=channel_id, watched=True, watched_date__lte=cutoff
            ).order_by("-watched_date")
            self._auto_delete_watched(videos)

    def _auto_delete_watched(self, videos) -> None:
        """delete watched videos after x days"""
        # archived videos can't be downloaded again
        videos = videos.filter(source=Source.YOUTUBE)
        for video in videos.select_related("channel"):
            youtube_id = video.youtube_id
            print(f"{youtube_id}: auto delete video")
            try:
                # first, so it's not found as new once it's deleted
                self._ignore(video)
                YoutubeVideo(youtube_id).delete_media_file()
            except Exception as err:  # pylint: disable=broad-except
                self._fail([f"{youtube_id}: auto delete failed", str(err)])

    def _ignore(self, video: Video) -> None:
        """put a stored video on the ignore list"""
        Download.objects.update_or_create(
            youtube_id=video.youtube_id,
            defaults={
                "title": video.title,
                "channel_id": video.channel_id,
                "channel_name": video.channel.name,
                "vid_type": video.vid_type,
                "duration": get_duration_str(video.duration),
                "duration_seconds": video.duration,
                "published": video.published,
                "timestamp": self.now,
                "status": DownloadStatus.IGNORE,
                "vid_thumb_url": video.vid_thumb_url,
            },
        )

    def refresh_playlist(self) -> None:
        """match videos with playlists"""
        self.add_playlists_to_refresh()
        self._process_queue(
            self.PLAYLIST_QUEUE, "playlist", self._refresh_single_playlist
        )

    def _refresh_single_playlist(self, playlist_id, idx, total) -> None:
        """update one playlist from YouTube"""
        playlist = YoutubePlaylist(playlist_id)
        playlist.update_playlist(skip_on_empty=True)
        if not playlist.json_data:
            raise ValueError("no json data extracted for playlist")

        if not self.task:
            return

        channel_name = playlist.json_data["playlist_channel"]
        playlist_title = playlist.json_data["playlist_name"]
        message = [
            f"Post Processing Playlists for: {channel_name}",
            f"{playlist_title} [{idx}/{total}]",
        ]
        self.task.send_progress(message, progress=idx / total)
        rand_sleep(self.config)

    def add_playlists_to_refresh(self) -> None:
        """add playlists to refresh"""
        if self.task:
            message = ["Post Processing Playlists", "Scanning for Playlists"]
            self.task.send_progress(message)

        self._add_playlist_sub()
        self._add_channel_playlists()
        self._add_video_playlists()

    def _add_playlist_sub(self):
        """add subscribed playlists to refresh"""
        playlists = get_playlists(subscribed_only=True, source=["playlist_id"])
        to_add = [i["playlist_id"] for i in playlists]
        RedisQueue(self.PLAYLIST_QUEUE).add_list(to_add)

    def _add_channel_playlists(self):
        """add playlists from channels to refresh"""
        self._process_queue(
            self.CHANNEL_QUEUE, "channel", self._add_single_channel
        )

    def _add_single_channel(self, channel_id, *_) -> None:
        """add playlists of one channel, if enabled"""
        channel = YoutubeChannel(channel_id)
        channel.get_from_db()
        if not channel.json_data:
            print(f"{channel_id}: skip playlists, channel not indexed")
            return

        overwrites = channel.get_overwrites()
        if overwrites.get("index_playlists"):
            channel.get_all_playlists()
            to_add = [i[0] for i in channel.all_playlists]
            RedisQueue(self.PLAYLIST_QUEUE).add_list(to_add)

    def _add_video_playlists(self):
        """add other playlists for quick sync"""
        all_playlists = RedisQueue(self.PLAYLIST_QUEUE).get_all()
        to_add = list(
            Playlist.objects.filter(entries__youtube_id__in=self.video_ids)
            .exclude(playlist_id__in=all_playlists)
            .order_by("playlist_id")
            .values_list("playlist_id", flat=True)
            .distinct()
        )
        RedisQueue(self.PLAYLIST_QUICK).add_list(to_add)

    def match_videos(self) -> None:
        """scan rest of indexed playlists to match videos"""
        self._process_queue(
            self.PLAYLIST_QUICK, "playlist", self._match_single_playlist
        )

    def _match_single_playlist(self, playlist_id, idx, total) -> None:
        """match videos of one playlist"""
        playlist = YoutubePlaylist(playlist_id)
        playlist.get_from_db()
        if not playlist.json_data:
            print(f"{playlist_id}: skip match, playlist not indexed")
            return

        playlist.match_local()
        if not self.task:
            return

        message = [
            "Post Processing Playlists.",
            f"Validate Playlists: - {idx}/{total}",
        ]
        self.task.send_progress(message, progress=idx / total)

    def get_comments(self):
        """get comments from youtube"""
        comment_list = CommentList(task=self.task)
        comment_list.add(video_ids=self.video_ids)
        comment_list.index()

    def embed_metadata(self):
        """embed metadata in media file"""
        if not self.config["downloads"].get("add_metadata"):
            return

        total = len(self.video_ids)
        for idx, youtube_id in enumerate(self.video_ids, start=1):
            YoutubeVideo(youtube_id).embed_metadata()

            if not self.task:
                continue

            message = [
                "Post Processing Videos.",
                f"Embed metadata: - {idx}/{total}",
            ]
            self.task.send_progress(message, progress=idx / total)
