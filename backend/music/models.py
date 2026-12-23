"""
music models: what was downloaded from YouTube Music, kept for good

The songs themselves are handed to utunes and don't stay in TA. These rows
are the record of what was downloaded; nothing in TA deletes them.
"""

import secrets

from django.db import models


class AlbumStatus(models.TextChoices):
    """where the songs of an album are"""

    # waiting for the download job, or in it
    DOWNLOADING = "downloading"
    # some songs could not be downloaded, the others are kept
    INCOMPLETE = "incomplete"
    # complete in the handoff folder, utunes doesn't have it yet
    READY = "ready"
    # utunes copies, scans and prepares it
    PROCESSING = "processing"
    # waiting for a person in utunes
    REVIEW = "review"
    # in the music library, TA's copies are gone
    LANDED = "landed"
    # discarded in utunes, or it didn't take every song; TA keeps its copies
    RETURNED = "returned"
    # TA's copies were removed without landing
    REMOVED = "removed"


# TA has nothing left to do or to keep
SETTLED = [AlbumStatus.LANDED, AlbumStatus.REMOVED]
# utunes or the handoff is working on it
WITH_UTUNES = [
    AlbumStatus.READY,
    AlbumStatus.PROCESSING,
    AlbumStatus.REVIEW,
]


class TrackStatus(models.TextChoices):
    """where one song is"""

    WANTED = "wanted"
    DOWNLOADED = "downloaded"
    FAILED = "failed"
    LANDED = "landed"
    # utunes has it already, or it was left out there
    NOT_LANDED = "not_landed"
    REMOVED = "removed"


class ApprovalState(models.TextChoices):
    """
    what became of the finished metadata that was sent to utunes, for this
    handoff; empty as long as that is still to do
    """

    APPROVED = "approved"
    # utunes asked something, the album waits for a person there
    GIVEN_UP = "given_up"


def new_token() -> str:
    """names one handoff, so that a repeat of it can be recognised"""
    return f"ta-{secrets.token_hex(5)}"


class MusicAlbum(models.Model):
    """an album, a playlist or a single song, as it was added"""

    # YouTube's playlist or video id
    source_id = models.CharField(max_length=64, unique=True)
    kind = models.CharField(max_length=16)
    title = models.TextField()
    artist = models.TextField(blank=True, default="")
    year = models.IntegerField(null=True, blank=True)
    cover_url = models.TextField(blank=True, default="")
    # songs of the album on YouTube, also those that weren't wanted
    track_total = models.IntegerField(default=0)
    status = models.CharField(
        max_length=16,
        choices=AlbumStatus.choices,
        default=AlbumStatus.DOWNLOADING,
    )
    # what is in the way, in words
    message = models.TextField(blank=True, default="")
    # of the current or last handoff
    token = models.CharField(max_length=32, default=new_token, unique=True)
    batch_id = models.IntegerField(null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    landed_at = models.DateTimeField(null=True, blank=True)
    # metadata that a person changed, see music.src.metadata
    edits = models.JSONField(default=dict, blank=True)
    # a person says that the metadata is finished: it is approved in utunes
    # without the Pending page there. Empty: off; else library_id, library,
    # folder, no_genre and placeholders_ok
    finished = models.JSONField(default=dict, blank=True)
    approval = models.CharField(
        max_length=16, choices=ApprovalState.choices, blank=True, default=""
    )
    # why it was given up, in words
    approval_note = models.TextField(blank=True, default="")
    # see music.src.approval
    approval_details = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["-created_at", "-id"]
        indexes = [models.Index(fields=["status"])]

    def __str__(self):
        return f"{self.artist} - {self.title}" if self.artist else self.title

    def forget_approval(self) -> None:
        """it is still to do; the caller saves"""
        self.approval = ""
        self.approval_note = ""
        self.approval_details = {}


class MusicTrack(models.Model):
    """one song of an album"""

    album = models.ForeignKey(
        MusicAlbum, on_delete=models.CASCADE, related_name="tracks"
    )
    youtube_id = models.CharField(max_length=16, db_index=True)
    position = models.IntegerField()
    title = models.TextField()
    artist = models.TextField(blank=True, default="")
    duration_seconds = models.IntegerField(null=True, blank=True)
    status = models.CharField(
        max_length=16, choices=TrackStatus.choices, default=TrackStatus.WANTED
    )
    message = models.TextField(blank=True, default="")
    # name in the handoff folder
    file_name = models.TextField(blank=True, default="")
    # set once, kept whatever happens to the song later
    downloaded_at = models.DateTimeField(null=True, blank=True)
    landed_at = models.DateTimeField(null=True, blank=True)
    # path in the library, as utunes names it
    landed_as = models.TextField(blank=True, default="")
    # what YouTube says of the song, known when it is downloaded
    tags = models.JSONField(default=dict, blank=True)
    # what a person changed of it
    edits = models.JSONField(default=dict, blank=True)

    class Meta:
        ordering = ["position", "id"]
        constraints = [
            models.UniqueConstraint(
                fields=["album", "youtube_id"], name="music_track_once"
            )
        ]

    def __str__(self):
        return f"{self.position}. {self.title}"
