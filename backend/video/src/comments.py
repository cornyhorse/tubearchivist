"""
Functionality:
- Download comments
- Index comments in the database
- Retrieve comments as the legacy comment document
"""

from datetime import datetime, timezone

from appsettings.src.config import AppConfig
from common.src.db import from_epoch, to_epoch
from common.src.helper import rand_sleep
from common.src.ta_redis import RedisQueue
from django.db import transaction
from download.src.yt_dlp_base import YtWrap


class Comments:
    """interact with comments per video"""

    def __init__(self, youtube_id, config=False):
        self.youtube_id = youtube_id
        self.json_data = False
        self.config = config
        self.is_activated = False
        self.comments_format = False

    def build_json(self, upload: bool = False):
        """build comment document"""
        print(f"{self.youtube_id}: get comments")
        self.check_config()
        if not self.is_activated:
            return

        comments_raw, channel_id = self.get_yt_comments()
        if not comments_raw and not channel_id:
            return

        self.format_comments(comments_raw)

        self.json_data = {
            "comment_channel_id": channel_id,
            "comment_comments": self.comments_format,
            "comment_last_refresh": int(datetime.now().timestamp()),
            "youtube_id": self.youtube_id,
        }
        if upload:
            self.upload_comments()

    def check_config(self):
        """read config if not attached"""
        if not self.config:
            self.config = AppConfig().config

        self.is_activated = bool(self.config["downloads"]["comment_max"])

    def build_yt_obs(self):
        """
        get extractor config
        max-comments,max-parents,max-replies,max-replies-per-thread
        """
        max_comments = self.config["downloads"]["comment_max"]
        max_comments_list = [i.strip() for i in max_comments.split(",")]
        comment_sort = self.config["downloads"]["comment_sort"]

        yt_obs = {
            "check_formats": None,
            "skip_download": True,
            "getcomments": True,
            "ignoreerrors": True,
            "extractor_args": {
                "youtube": {
                    "max_comments": max_comments_list,
                    "comment_sort": [comment_sort],
                }
            },
        }

        return yt_obs

    def get_yt_comments(self):
        """get comments from youtube"""
        yt_obs = self.build_yt_obs()
        info_json, _ = YtWrap(yt_obs, config=self.config).extract(
            self.youtube_id
        )
        if not info_json:
            return False, False

        comments_raw = info_json.get("comments")
        channel_id = info_json.get("channel_id")
        return comments_raw, channel_id

    def format_comments(self, comments_raw):
        """process comments to match format"""
        comments = []

        if comments_raw:
            for comment in comments_raw:
                cleaned_comment = self.clean_comment(comment)
                if not cleaned_comment:
                    continue

                comments.append(cleaned_comment)

        self.comments_format = comments

    def clean_comment(self, comment):
        """parse metadata from comment for indexing"""
        if not comment.get("text"):
            # comment text can be empty
            print(f"{self.youtube_id}: Failed to extract text, {comment}")
            return False

        author_id = comment.get("author_id")
        author = comment.get("author") or author_id or "Unknown"
        timestamp = comment.get("timestamp")

        is_uploader = comment.get("author_is_uploader", False)

        cleaned_comment = {
            "comment_author": author,
            "comment_author_id": author_id,
            "comment_author_is_uploader": is_uploader,
            "comment_author_thumbnail": comment.get("author_thumbnail"),
            "comment_id": comment["id"],
            "comment_is_favorited": comment.get("is_favorited", False),
            "comment_likecount": comment.get("like_count", None),
            "comment_parent": comment.get("parent"),
            "comment_text": comment["text"].replace("\xa0", ""),
            "comment_time_text": self._get_time_text(timestamp),
            "comment_timestamp": timestamp,
        }

        return cleaned_comment

    @staticmethod
    def _get_time_text(timestamp: int | None) -> str | None:
        """date, and time if there is one; YouTube can leave out both"""
        if timestamp is None:
            return None

        date_time = datetime.fromtimestamp(timestamp, tz=timezone.utc)
        if date_time.hour == 0 and date_time.minute == 0:
            return date_time.strftime("%Y-%m-%d")

        return date_time.strftime("%Y-%m-%d %H:%M")

    def upload_comments(self):
        """replace the stored comments of the video with json_data"""
        # pylint: disable=import-outside-toplevel
        from video.models import Comment, CommentRefresh, Video

        print(f"{self.youtube_id}: upload comments")
        comments = Comment.unique_docs(self.json_data["comment_comments"])
        with transaction.atomic():
            Comment.objects.filter(video_id=self.youtube_id).delete()
            Comment.objects.bulk_create(
                Comment(
                    video_id=self.youtube_id, **Comment.fields_from_doc(c, i)
                )
                for i, c in enumerate(comments)
            )
            CommentRefresh.objects.update_or_create(
                video_id=self.youtube_id,
                defaults={
                    "last_refresh": from_epoch(
                        self.json_data["comment_last_refresh"]
                    )
                },
            )
            Video.objects.filter(youtube_id=self.youtube_id).update(
                comment_count=len(comments)
            )

    def get_comments(self) -> dict | bool:
        """legacy comment document of the video, False if never fetched"""
        # pylint: disable=import-outside-toplevel
        from video.models import Comment, CommentRefresh

        refresh = (
            CommentRefresh.objects.select_related("video")
            .filter(video_id=self.youtube_id)
            .first()
        )
        if not refresh:
            print(f"comments: not found {self.youtube_id}")
            return False

        comments = Comment.objects.filter(video_id=self.youtube_id)
        return {
            "youtube_id": self.youtube_id,
            "comment_channel_id": refresh.video.channel_id,
            "comment_last_refresh": to_epoch(refresh.last_refresh),
            "comment_comments": [c.to_doc() for c in comments],
        }

    def reindex_comments(self):
        """update comments from youtube"""
        self.check_config()
        if not self.is_activated:
            return

        self.build_json()
        if not self.json_data:
            return

        if not self.comments_format:
            # don't overwrite stored comments with an empty result
            return

        self.upload_comments()


class CommentList:
    """interact with comments in group"""

    COMMENT_QUEUE = "index:comment"

    def __init__(self, task=False):
        self.task = task
        self.config = AppConfig().config

    def add(self, video_ids: list[str]) -> None:
        """add list of videos to get comments, if enabled in config"""
        if not self.config["downloads"].get("comment_max"):
            return

        RedisQueue(self.COMMENT_QUEUE).add_list(video_ids)

    def index(self):
        """run comment index"""
        queue = RedisQueue(self.COMMENT_QUEUE)
        while True:
            total = queue.max_score()
            youtube_id, idx = queue.get_next()
            if not youtube_id or not idx or not total:
                break

            if self.task:
                self.notify(idx, total)

            try:
                self._index_single(youtube_id)
            except ConnectionError:
                # no connection or blocked: the rest waits for the next run
                queue.add(youtube_id)
                raise
            except Exception as err:  # pylint: disable=broad-except
                print(f"{youtube_id}: failed to index comments: {err}")

    def _index_single(self, youtube_id: str) -> None:
        """get and store comments of one video"""
        # pylint: disable=import-outside-toplevel
        from video.models import Video

        if not Video.objects.filter(youtube_id=youtube_id).exists():
            print(f"{youtube_id}: skip comments, video not indexed")
            return

        comment = Comments(youtube_id, config=self.config)
        comment.build_json()
        if comment.json_data:
            comment.upload_comments()

        rand_sleep(self.config)

    def notify(self, idx, total_videos):
        """send notification on task"""
        message = [f"Add comments for new videos {idx}/{total_videos}"]
        progress = idx / total_videos
        self.task.send_progress(message, progress=progress)
