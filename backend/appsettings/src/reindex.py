"""
functionality:
- periodically refresh documents
- refresh indexed items from youtube
"""

import os
from datetime import datetime, timezone
from typing import Literal, TypedDict

from appsettings.src.config import AppConfig
from channel.models import Channel
from channel.src.index import YoutubeChannel
from channel.src.remote_query import get_last_channel_videos
from common.src.env_settings import EnvironmentSettings
from common.src.helper import rand_sleep
from common.src.index_generic import YouTubeItem
from common.src.ta_redis import RedisArchivist, RedisQueue
from django.db import transaction
from download.src.thumbnails import ThumbManager
from download.src.yt_dlp_base import CookieHandler, ExtractionFailed, is_gone
from playlist.models import Playlist, PlaylistEntry
from playlist.src.index import YoutubePlaylist
from task.models import CustomPeriodicTask
from video.models import Video
from video.src.archive import is_archive_id
from video.src.comments import Comments
from video.src.index import YoutubeVideo


class ReindexBase:
    """base config class for reindex task"""

    QUEUES: dict[str, str] = {
        "video": "reindex:ta_video",
        "channel": "reindex:ta_channel",
        "playlist": "reindex:ta_playlist",
    }
    # ids that failed lately, so they don't take the place of others
    FAILED_KEY = "reindex:failed:"
    FAILED_EXPIRE = 60 * 60 * 24 * 7

    MULTIPLY = 1.2
    DAYS3 = 60 * 60 * 24 * 3

    def __init__(self):
        self.config = AppConfig().config
        self.now = int(datetime.now().timestamp())

    def populate(self, name: str, all_ids: list[str]) -> None:
        """add all to reindex ids to redis queue"""
        RedisQueue(self.QUEUES[name]).add_list(all_ids)


class ReindexPopulate(ReindexBase):
    """add outdated and recent documents to reindex queue"""

    INTERVAL_DEFAULT: int = 90

    def __init__(self):
        super().__init__()
        self.interval = self.INTERVAL_DEFAULT

    def get_interval(self) -> None:
        """get reindex days interval from task"""
        try:
            task = CustomPeriodicTask.objects.get(name="check_reindex")
        except CustomPeriodicTask.DoesNotExist:
            return

        task_config = task.task_config
        if task_config.get("days"):
            self.interval = task_config.get("days")

    @staticmethod
    def _youtube(name: str):
        """items refreshed from YouTube: archived ones have nothing to ask"""
        if name == "playlist":
            return Playlist.objects.all()

        model = Video if name == "video" else Channel
        return model.objects.filter(source="youtube")

    def add_recent(self) -> None:
        """add videos published in the last 3 days to refresh"""
        since = datetime.fromtimestamp(self.now - self.DAYS3, tz=timezone.utc)
        all_ids = list(
            Video.objects.filter(
                active=True, source="youtube", published__gte=since
            )
            .order_by("-published")
            .values_list("youtube_id", flat=True)
        )
        self.populate("video", all_ids)

    def add_outdated(self) -> None:
        """
        add outdated documents; some of the inactive ones too, a video can
        be back or was taken for gone by mistake
        """
        keys = RedisArchivist().list_keys(self.FAILED_KEY)
        failed = [i.removeprefix(self.FAILED_KEY) for i in keys]
        for name in self.QUEUES:
            for active in (True, False):
                items = self._youtube(name).filter(active=active)
                daily_should = self._get_daily_should(items.count())
                all_ids = self._get_outdated_ids(
                    items.exclude(pk__in=failed), daily_should
                )
                self.populate(name, all_ids)

    def _get_daily_should(self, total_hits: int) -> int:
        """calc how many should reindex daily"""
        return int((total_hits // self.interval + 1) * self.MULTIPLY)

    def _get_outdated_ids(self, items, daily_should: int) -> list[str]:
        """the daily_should items refreshed longest ago"""
        cutoff = datetime.fromtimestamp(
            self.now - self.interval * 24 * 60 * 60, tz=timezone.utc
        )
        return list(
            items.filter(last_refresh__lte=cutoff)
            .order_by("last_refresh", "pk")
            .values_list("pk", flat=True)[:daily_should]
        )


class ReindexManual(ReindexBase):
    """
    manually add ids to reindex queue from API
    data_example = {
        "video": ["video1", "video2", "video3"],
        "channel": ["channel1", "channel2", "channel3"],
        "playlist": ["playlist1", "playlist2"],
    }
    extract_videos to also reindex all videos of channel/playlist
    """

    def __init__(self, extract_videos=False):
        super().__init__()
        self.extract_videos = extract_videos
        self.data = False

    def extract_data(self, data) -> None:
        """process data"""
        self.data = data
        for key, values in self.data.items():
            if key not in self.QUEUES:
                print(f"reindex type {key} not valid")
                raise ValueError

            self.populate(key, values)
            if self.extract_videos and key == "channel":
                for channel_id in values:
                    all_videos = self._get_channel_videos(channel_id)
                    self.populate("video", all_videos)
            elif self.extract_videos and key == "playlist":
                for playlist_id in values:
                    all_videos = self._get_playlist_videos(playlist_id)
                    self.populate("video", all_videos)

    @staticmethod
    def _get_channel_videos(channel_id: str) -> list[str]:
        """get all videos from channel"""
        return list(
            Video.objects.filter(channel_id=channel_id).values_list(
                "youtube_id", flat=True
            )
        )

    @staticmethod
    def _get_playlist_videos(playlist_id: str) -> list[str]:
        """get all downloaded videos of playlist"""
        entries = PlaylistEntry.objects.filter(playlist_id=playlist_id)
        return list(
            Video.objects.filter(
                youtube_id__in=entries.values("youtube_id")
            ).values_list("youtube_id", flat=True)
        )


class Reindex(ReindexBase):
    """reindex all documents from redis queue"""

    def __init__(self, task=False):
        super().__init__()
        self.task = task
        self.processed = {
            "videos": 0,
            "channels": 0,
            "playlists": 0,
        }
        self.failed = 0

    def reindex_all(self) -> None:
        """reindex all in queue"""
        if not self.cookie_is_valid():
            print("[reindex] cookie invalid, exiting...")
            return

        for name in self.QUEUES:
            self.reindex_type(name)

    def reindex_type(self, name: str) -> None:
        """
        reindex all of a single type, one that fails is reported and
        skipped; without a connection the rest waits for the next run
        """
        queue_name = self.QUEUES[name]
        queue = RedisQueue(queue_name)
        while True:
            total = queue.max_score()
            youtube_id, idx = queue.get_next()
            if not youtube_id or not idx or not total:
                break

            if self.task:
                self._notify(name, total, idx)

            if is_archive_id(youtube_id):
                # no YouTube metadata to refresh, and a failed lookup would
                # deactivate it
                continue

            self._mark_active(youtube_id, queue_name)
            try:
                self._reindex_single(name, youtube_id)
            except ConnectionError:
                queue.add(youtube_id)
                raise
            except Exception as err:  # pylint: disable=broad-except
                self._handle_failed(youtube_id, err)
            finally:
                self._clear_active(queue_name)

            rand_sleep(self.config)

    def _reindex_single(self, name: str, youtube_id: str) -> None:
        """reindex one item"""
        if name == "video":
            video = self.reindex_single_video(youtube_id)
            if video:
                self._reindex_video_related(video)
        elif name == "channel":
            self._reindex_single_channel(channel_id=youtube_id)
        else:
            self._reindex_single_playlist(playlist_id=youtube_id)

    def _handle_failed(self, youtube_id: str, err: Exception) -> None:
        """report, and let others go first for the next days"""
        message = f"{youtube_id}: reindex failed: {err}"
        print(f"[reindex] {message}")
        self.failed += 1
        RedisArchivist().set_message(
            f"{self.FAILED_KEY}{youtube_id}", message, self.FAILED_EXPIRE
        )
        if self.task:
            self.task.send_progress([message], level="error")

    @staticmethod
    def _deactivate_gone(item: YouTubeItem) -> None:
        """deactivate if YouTube says it's gone, raise on any other error"""
        if not is_gone(item.error):
            raise ExtractionFailed(item.error or "no answer from YouTube")

        item.deactivate()

    def _notify(self, name: str, total: int, idx: int) -> None:
        """send notification back to task"""
        message = [f"Reindexing {name.title()}s {idx}/{total}"]
        progress = idx / total
        self.task.send_progress(message, progress=progress)

    def _mark_active(self, youtube_id: str, queue_name: str) -> None:
        """mark current video as active for RedisQueue.get_position"""
        RedisArchivist().set_message(
            key=f"{queue_name}:active", message=youtube_id, expire=300
        )

    def _clear_active(self, queue_name: str) -> None:
        """clear from active key"""
        RedisArchivist().del_message(key=f"{queue_name}:active")

    def reindex_single_video(
        self, youtube_id: str, from_download=False
    ) -> YoutubeVideo | None:
        """refresh data for single video"""
        if is_archive_id(youtube_id):
            return None

        video = YoutubeVideo(youtube_id)

        # read current state
        video.get_from_db()
        if not video.json_data:
            return None

        media_url: str | bool
        if from_download:
            # use cache path for reindex media file
            media_url = False
        else:
            # use archive path for reindex media file
            media_url = os.path.join(
                EnvironmentSettings.MEDIA_DIR, video.json_data["media_url"]
            )

        video.build_json(media_path=media_url)
        if not video.youtube_meta:
            self._deactivate_gone(video)
            return None

        video.check_subtitles()

        # the fetch takes a while: add back what is stored now
        fresh = video.json_data
        with transaction.atomic():
            Video.objects.select_for_update().filter(pk=youtube_id).first()
            video.get_from_db()
            stored = video.json_data
            if not stored:
                print(f"{youtube_id}: deleted while refreshing")
                return None

            self._add_back_video(fresh, stored, video.sponsorblock_failed)
            video.json_data = fresh
            video.save_to_db()

        self.processed["videos"] += 1

        return video

    @staticmethod
    def _add_back_video(
        fresh: dict, stored: dict, sponsorblock_failed: bool
    ) -> None:
        """add what doesn't come from YouTube, or failed to, to fresh"""
        # keep stored languages unless refetched successfully
        subtitles = {
            subtitle["lang"]: subtitle
            for subtitle in (stored.get("subtitles") or [])
            + (fresh.get("subtitles") or [])
        }
        fresh["subtitles"] = list(subtitles.values())

        for key in ("player", "date_downloaded", "vid_type", "channel"):
            fresh[key] = stored.get(key)

        keep = ["playlist", "comment_count"]
        if sponsorblock_failed:
            keep.append("sponsorblock")
        for key in keep:
            if key in stored:
                fresh[key] = stored[key]

    def _reindex_video_related(self, video: YoutubeVideo) -> None:
        """reindex video related metadata and fields"""
        ThumbManager(video.youtube_id).download_video_thumb(
            video.json_data["vid_thumb_url"]
        )

        Comments(video.youtube_id, config=self.config).reindex_comments()
        video.get_from_db()
        video.embed_metadata()

    def _reindex_single_channel(self, channel_id: str) -> None:
        """refresh channel data and sync to videos"""
        # read current state
        channel = YoutubeChannel(channel_id)
        channel.get_from_db()
        if not channel.json_data:
            return

        # get new
        channel.get_from_youtube()
        if not channel.youtube_meta:
            self._deactivate_gone(channel)
            return

        channel.process_youtube_meta()
        channel.get_channel_art()

        # the fetch takes a while: add back what is stored now
        fresh = channel.json_data
        with transaction.atomic():
            Channel.objects.select_for_update().filter(pk=channel_id).first()
            channel.get_from_db()
            stored = channel.json_data
            if not stored:
                print(f"{channel_id}: deleted while refreshing")
                return

            for key in ("channel_subscribed", "channel_overwrites"):
                if key in stored:
                    fresh[key] = stored[key]

            channel.json_data = fresh
            channel.save_to_db()

        ChannelFullScan(channel_id, self.config).scan()
        self.processed["channels"] += 1

    def _reindex_single_playlist(self, playlist_id: str) -> None:
        """refresh playlist data"""
        playlist = YoutubePlaylist(playlist_id)
        playlist.get_from_db()
        if (
            not playlist.json_data
            or playlist.json_data["playlist_type"] == "custom"
        ):
            return

        is_active = playlist.update_playlist()
        if not is_active:
            self._deactivate_gone(playlist)
            return

        self.processed["playlists"] += 1

    def cookie_is_valid(self) -> bool:
        """return true if cookie is enabled and valid"""
        if not self.config["downloads"]["cookie_import"]:
            # is not activated, continue reindex
            return True

        valid = CookieHandler(self.config).validate()
        return valid

    def build_message(self) -> str:
        """build progress message"""
        message = ""
        for key, value in self.processed.items():
            if value:
                message = message + f"{value} {key}, "

        if message:
            message = f"reindexed {message.rstrip(', ')}"

        if self.failed:
            message = f"{message}, " if message else ""
            message = f"{message}{self.failed} failed"

        return message


ReindexStateType = Literal[
    "in_queue", "not_in_queue", "running", "empty", "processing"
]
RequestType = Literal["video", "channel", "playlist"]
QueueType = RequestType | Literal["all"]


class ReindexProgressType(TypedDict):
    """response type"""

    id: str | None
    total_queued: int
    queue_type: QueueType
    queue_position: int | None
    state: ReindexStateType


class ReindexProgress(ReindexBase):
    """
    get progress of reindex task
    request_type: key of self.QUEUES
    request_id: id of request_type
    """

    def __init__(
        self,
        request_type: RequestType | None = None,
        request_id: str | None = None,
    ):
        super().__init__()
        self.request_type = request_type
        self.request_id = request_id

    def get_progress(self) -> ReindexProgressType:
        """get progress from task"""
        queue_name, request_type = self._get_queue_name()
        total = self._get_total_in_queue(queue_name)
        queue_position, state = self._get_state(total, queue_name)

        progress: ReindexProgressType = {
            "id": self.request_id or None,
            "total_queued": total,
            "queue_type": request_type,
            "queue_position": queue_position,
            "state": state,
        }

        return progress

    def _get_queue_name(self) -> tuple[str, QueueType]:
        """return queue_name, queue_type, raise exception on error"""
        if self.request_type is None:
            return "all", "all"

        queue_name = self.QUEUES.get(self.request_type)
        if not queue_name:
            print(f"reindex type not found: {self.request_type}")
            raise ValueError

        return queue_name, self.request_type

    def _get_total_in_queue(self, queue_name):
        """get all items in queue"""
        total = 0
        if queue_name == "all":
            for queue in self.QUEUES.values():
                total += len(RedisQueue(queue).get_all())
        else:
            total += len(RedisQueue(queue_name).get_all())

        return total

    def _get_state(
        self, total, queue_name
    ) -> tuple[int | None, ReindexStateType]:
        """get state based on request_id"""
        if not self.request_id:
            return (None, "running") if total else (None, "empty")

        active_id = RedisArchivist().get_message_str(f"{queue_name}:active")
        if active_id == self.request_id:
            return None, "processing"

        rank = RedisQueue(queue_name).get_rank(self.request_id)
        if rank is not None:
            return rank, "in_queue"

        return None, "not_in_queue"


class ChannelFullScan:
    """full scan of channel to fix vid_type mismatch"""

    def __init__(self, channel_id, config):
        self.channel_id = channel_id
        self.config = config
        self.to_update = False

    def scan(self) -> None:
        """match local with remote"""
        print(f"{self.channel_id}: start full scan")
        all_local_videos = self._get_all_local()
        remote_types = {
            i["id"]: i["vid_type"]
            for i in get_last_channel_videos(
                self.channel_id, self.config, limit=None
            )
        }

        self.to_update = []
        for video in all_local_videos:
            video_id = video["youtube_id"]
            expected_type = remote_types.get(video_id)
            if not expected_type:
                print(f"{video_id}: no remote match found")
                continue

            if video["vid_type"] != expected_type:
                self.to_update.append(
                    {
                        "video_id": video_id,
                        "vid_type": expected_type,
                    }
                )

        self.update()

    def _get_all_local(self):
        """get all local indexed channel_videos"""
        channel = YoutubeChannel(self.channel_id)
        all_local_videos = channel.get_channel_videos()

        return all_local_videos

    def update(self):
        """build bulk query for updates"""
        if not self.to_update:
            print(f"{self.channel_id}: nothing to update")
            return

        print(f"{self.channel_id}: fixing {len(self.to_update)} videos")
        with transaction.atomic():
            for video in self.to_update:
                Video.objects.filter(youtube_id=video["video_id"]).update(
                    vid_type=video["vid_type"]
                )
