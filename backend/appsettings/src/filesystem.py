"""
Functionality:
- scan the filesystem to delete or index
"""

import os

from appsettings.src.config import AppConfig
from channel.models import Source
from common.src.env_settings import EnvironmentSettings
from common.src.helper import ignore_filelist, rand_sleep
from download.src.queue_interact import PendingInteract
from video.models import Video
from video.src.archive import is_archive_id
from video.src.comments import Comments
from video.src.index import YoutubeVideo, index_new_video
from video.src.meta_embed import IndexFromEmbed


class Scanner:
    """scan index and filesystem"""

    VIDEOS: str = EnvironmentSettings.MEDIA_DIR
    MAX_REMOVE = 10
    MAX_REMOVE_SHARE = 0.05
    MAX_REMOVE_LARGE = 50

    def __init__(
        self,
        task=False,
        ignore_error: bool = False,
        prefer_local: bool = False,
        allow_large_removal: bool = False,
    ) -> None:
        """
        allow_large_removal: also remove when more than MAX_REMOVE videos
        that are more than MAX_REMOVE_SHARE of the index, or in any case
        more than MAX_REMOVE_LARGE, are missing on disk
        """
        self.task = task
        self.ignore_error = ignore_error
        self.prefer_local = prefer_local
        self.allow_large_removal = allow_large_removal
        self.config = None
        self.to_delete: set[tuple[str, str]] = set()
        self.to_index: set[tuple[str, str]] = set()

    def scan(self) -> None:
        """scan the filesystem, raises if the result can't be trusted"""
        # index first: a video downloaded during the scan is then not
        # taken for a missing one
        indexed = self._get_indexed()
        downloaded = self._get_downloaded()
        to_delete = indexed - downloaded
        self._check_removal(len(to_delete), len(indexed))
        self.to_index = downloaded - indexed
        self.to_delete = to_delete

    def _check_removal(self, missing: int, indexed: int) -> None:
        """a share that is not or only partly there isn't a clean up"""
        if missing and self._is_media_empty():
            raise ValueError(
                f"the media folder is empty but {indexed} videos are "
                "indexed, is it mounted? Nothing was changed"
            )

        normal = max(self.MAX_REMOVE, indexed * self.MAX_REMOVE_SHARE)
        if (
            missing > min(normal, self.MAX_REMOVE_LARGE)
            and not self.allow_large_removal
        ):
            raise ValueError(
                f"{missing} of {indexed} indexed videos are missing in the "
                "media folder, that looks like a problem with the folder. "
                "Nothing was changed; if they are really gone, run again "
                "with 'Allow removing many videos'"
            )

    def _is_media_empty(self) -> bool:
        """nothing in the media folder"""
        return not ignore_filelist(os.listdir(self.VIDEOS))

    def _get_downloaded(self) -> set[tuple[str, str]]:
        """get downloaded ids"""
        if self.task:
            self.task.send_progress(["Scan your filesystem for videos."])

        downloaded: set = set()
        channels = ignore_filelist(os.listdir(self.VIDEOS))
        for channel in channels:
            folder = os.path.join(self.VIDEOS, channel)
            files = ignore_filelist(os.listdir(folder))
            downloaded.update(
                {
                    (i.split(".")[0], f"{channel}/{i}")
                    for i in files
                    if i.endswith(".mp4") and not is_archive_id(i)
                }
            )

        return downloaded

    def _get_indexed(self) -> set[tuple[str, str]]:
        """get all indexed ids"""
        if self.task:
            self.task.send_progress(["Get all videos indexed."])

        # archived videos have no YouTube metadata and can be any container,
        # the scanner neither indexes nor removes them
        return set(
            Video.objects.filter(source=Source.YOUTUBE).values_list(
                "youtube_id", "media_url"
            )
        )

    def apply(self) -> None:
        """apply all changes"""
        if not self.config:
            self.config = AppConfig().config

        self.delete()
        self.index()

    def delete(self) -> None:
        """delete missing videos from index, never touches files"""
        if not self.to_delete:
            print("[scanner] nothing to delete")
            return

        if self.task:
            self.task.send_progress(
                [f"Remove {len(self.to_delete)} videos from index."]
            )

        for youtube_id, media_url in self.to_delete:
            video = YoutubeVideo(youtube_id)
            video.get_from_db()
            if not video.json_data:
                continue

            if video.json_data["media_url"] != media_url or os.path.exists(
                os.path.join(self.VIDEOS, media_url)
            ):
                print(f"{youtube_id}: changed since the scan, keep")
                continue

            if self._is_media_empty():
                raise ValueError("the media folder went away, stopping")

            video.drop_from_index()

    def index(self) -> None:
        """index new"""
        if not self.to_index:
            print("[scanner] nothing to index")
            return

        total = len(self.to_index)
        for idx, (youtube_id, media_url) in enumerate(self.to_index):
            self._notify(total, youtube_id, idx)
            if Video.objects.filter(youtube_id=youtube_id).exists():
                print(f"{youtube_id}: indexed since the scan, skip")
                continue

            try:
                self._index_single(youtube_id, media_url)
            except ConnectionError:
                # lost the internet or blocked, all others would fail too
                raise
            except Exception as err:  # pylint: disable=broad-except
                if not self.ignore_error:
                    raise

                self._notify_error(youtube_id, err)
                rand_sleep(self.config)

    def _index_single(self, youtube_id: str, media_url: str) -> None:
        """index from youtube or from the embedded metadata"""
        file_path = os.path.join(self.VIDEOS, media_url)
        if self.prefer_local and self._index_from_embed(file_path, youtube_id):
            return

        try:
            index_new_video(youtube_id)
        except ValueError:
            # fallback to index from embed
            if self._index_from_embed(file_path, youtube_id):
                return

            raise

        self._cleanup(youtube_id)
        Comments(youtube_id).build_json(upload=True)
        YoutubeVideo(youtube_id).embed_metadata()
        rand_sleep(self.config)

    def _index_from_embed(self, file_path: str, youtube_id: str) -> bool:
        """index from embedded metadata"""
        json_data = IndexFromEmbed(
            file_path, use_user_conf=True, config=self.config
        ).run_index()
        if json_data:
            self._cleanup(youtube_id)

        return bool(json_data)

    @staticmethod
    def _cleanup(youtube_id: str) -> None:
        """clean up from queue"""
        PendingInteract(youtube_id=youtube_id).delete_item()

    def _notify(self, total, youtube_id, idx):
        """send notification"""
        if not self.task:
            return

        self.task.send_progress(
            message_lines=[
                f"Index missing video {youtube_id}, {idx + 1}/{total}"
            ],
            progress=(idx + 1) / total,
        )

    def _notify_error(self, youtube_id, err):
        """notify error"""
        message = f"[scanner] Failed to index {youtube_id}, {err}"
        print(message)
        if not self.task:
            return

        self.task.send_progress(
            message_lines=[message, "Continue..."],
            level="error",
        )
