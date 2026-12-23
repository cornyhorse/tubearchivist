"""
Functionality:
- take complete albums to utunes, and follow them until they landed
- a person reviews and lands them in utunes, TA never does; when they said
  that the metadata is finished, TA has it approved before
- delete TA's copies once every song is accounted for; the record stays

Each step can be repeated: a handoff is found again by its token, so an
answer that got lost doesn't lead to a second batch.
"""

from datetime import datetime

from django.utils import timezone
from jobs.src.locks import LockBusy, music_lock
from music.models import WITH_UTUNES, AlbumStatus, MusicAlbum, TrackStatus
from music.src.approval import OPEN, Approval, catch_up
from music.src.download import check_folder, folder_name, remove_copies
from music.src.settings import MusicSettings, load
from music.src.utunes import (
    UtunesClient,
    UtunesDown,
    UtunesError,
    UtunesNotFound,
    UtunesRefused,
    UtunesSlow,
)

NOTE_LENGTH = 200
# timeouts in a row before the other albums wait for the next poll
SLOW_LIMIT = 2
GONE = "utunes doesn't have it any more"
LOST = "the downloaded songs are gone"
NOT_PREPARED = "utunes could not prepare it: "


def note(album: MusicAlbum) -> str:
    """what the batch is called in utunes, with the token"""
    end = f" [{album.token}]"
    text = f"TubeArchivist: {album}"
    return text[: NOTE_LENGTH - len(end)] + end


class Handoff:
    """one album on its way to the music library"""

    def __init__(
        self, album: MusicAlbum, config: MusicSettings, client: UtunesClient
    ):
        self.album = album
        self.config = config
        self.client = client

    def advance(self) -> None:
        """
        one step further, if there is one; UtunesError or OSError if it
        didn't work, the next time tries again
        """
        if self.album.status == AlbumStatus.READY:
            self._send()
        else:
            self._follow()

    def _set(self, status: str, message: str = "") -> None:
        self.album.status = status
        self.album.message = message
        self.album.save()

    def _send(self) -> None:
        album = self.album
        batch = self.client.find_batch(album.token)
        if not batch:
            check_folder(self.config)
            if not self.config.handoff(folder_name(album)).is_dir():
                self._set(AlbumStatus.RETURNED, LOST)
                return
            path = self.config.as_utunes_sees(folder_name(album))
            batch = self.client.start_batch(path, note(album))
        album.batch_id = batch["id"]
        self._set(AlbumStatus.PROCESSING)

    def _follow(self) -> None:
        album = self.album
        try:
            batch = self.client.batch(album.batch_id)
        except UtunesNotFound:
            self._set(AlbumStatus.RETURNED, GONE)
            return
        if album.token not in (batch.get("note") or ""):
            # utunes started over and gave the number to something else
            self._set(AlbumStatus.RETURNED, GONE)
            return

        status = batch["status"]
        seen = self._record(batch)
        catch_up(album, batch)
        if status == "landed":
            self._landed(seen)
        elif status == "discarded":
            self._discarded(batch)
        elif status in OPEN and self._is_to_approve():
            self._approve(batch)
        elif status == "scanned" and album.status == AlbumStatus.PROCESSING:
            self._prepare()
        elif status == "ready":
            self._set(AlbumStatus.REVIEW)
        elif status == "scanned":
            self._set(AlbumStatus.REVIEW, self._not_prepared(batch))
        else:
            self._set(album.status, self._job_error(batch))

    def _is_to_approve(self) -> bool:
        """once, like the preparation"""
        album = self.album
        return (
            album.status == AlbumStatus.PROCESSING
            and bool(album.finished)
            and not album.approval
        )

    def _approve(self, batch: dict) -> None:
        """whatever comes of it, the album goes on"""
        try:
            is_new = Approval(self.album, self.client).settle(batch)
        except UtunesNotFound:
            self._set(AlbumStatus.RETURNED, GONE)
            return
        if is_new or batch["status"] == "scanned":
            self._prepare()
        else:
            self._set(AlbumStatus.REVIEW)

    def _prepare(self) -> None:
        """
        once: when the batch is changed in utunes later on, that is for the
        person who does it
        """
        message = ""
        try:
            self.client.prepare(self.album.batch_id)
        except UtunesRefused as err:
            message = f"{NOT_PREPARED}{err}"
        self._set(AlbumStatus.REVIEW, message)

    def _not_prepared(self, batch: dict) -> str:
        """why it isn't ready, for as long as that is so"""
        if self.album.message.startswith(NOT_PREPARED):
            return self.album.message
        return self._job_error(batch)

    @staticmethod
    def _job_error(batch: dict) -> str:
        """why the work of utunes on the batch stopped, if it did"""
        job = batch.get("job") or {}
        if job.get("status") not in ("failed", "cancelled"):
            return ""
        reason = job.get("error") or job.get("message") or "look there"
        return f"utunes stopped working on it: {reason}"

    def _record(self, batch: dict) -> dict[int, dict]:
        """
        store which songs landed and where; returns what utunes has, by the
        id of TA's track
        """
        rows = {
            row["name"].rpartition("/")[2]: row
            for row in batch.get("track_list") or []
        }
        seen = {}
        for track in self.album.tracks.exclude(file_name=""):
            row = rows.get(track.file_name)
            if not row:
                continue
            seen[track.pk] = row
            if row["status"] == "landed" and (
                track.status != TrackStatus.LANDED
            ):
                track.status = TrackStatus.LANDED
                track.message = ""
                track.landed_at = timezone.now()
                track.landed_as = row.get("landed_as") or ""
                track.save()
        return seen

    def _landed(self, seen: dict[int, dict]) -> None:
        """
        utunes is done with it. A song that isn't in the library was left
        out there, by a person or because the library has it. One that
        utunes never got would be lost, then nothing is deleted.
        """
        rest = self.album.tracks.filter(status=TrackStatus.DOWNLOADED)
        missing = [track.title for track in rest if track.pk not in seen]
        if missing:
            self._set(
                AlbumStatus.RETURNED,
                f"utunes did not take: {', '.join(missing)}",
            )
            return
        for track in rest:
            left_out = seen[track.pk].get("left_out")
            track.status = TrackStatus.NOT_LANDED
            track.message = (
                "left out in utunes" if left_out else "in the library already"
            )
            track.save()
        self._finish(timezone.now())

    def _finish(self, landed_at: datetime) -> None:
        # if this fails the album stays as it is and the next poll repeats it
        remove_copies(self.config, self.album)
        self.album.landed_at = landed_at
        self._set(AlbumStatus.LANDED)

    def _discarded(self, batch: dict) -> None:
        message = "discarded in utunes"
        if batch.get("change_id"):
            message += ", after some of it landed; look there first"
        self._set(AlbumStatus.RETURNED, message)


def poll() -> int:
    """
    move every album that is with utunes one step on; returns how many
    there were. What goes wrong is written on the album
    """
    albums = MusicAlbum.objects.filter(status__in=WITH_UTUNES).order_by("id")
    config = load()
    if not config.ready or not albums.exists():
        return 0
    client = UtunesClient(config)
    try:
        with music_lock():
            return _poll(list(albums), config, client)
    except LockBusy:
        return 0


def _poll(
    albums: list[MusicAlbum], config: MusicSettings, client: UtunesClient
) -> int:
    # those that were slow the last time can't keep the others waiting
    albums = sorted(albums, key=lambda a: a.message == UtunesSlow.MESSAGE)
    slow = 0
    for position, album in enumerate(albums):
        try:
            Handoff(album, config, client).advance()
            slow = 0
        except UtunesDown as err:
            # the others would wait for the same answer
            _tell(albums[position:], err)
            break
        except (UtunesError, OSError) as err:
            _tell([album], err)
            slow = slow + 1 if isinstance(err, UtunesSlow) else 0
            if slow == SLOW_LIMIT:
                break
    return len(albums)


def _tell(albums: list[MusicAlbum], err: Exception) -> None:
    """what is in the way now"""
    rows = MusicAlbum.objects.filter(pk__in=[album.pk for album in albums])
    if isinstance(err, UtunesError):
        # why utunes couldn't prepare it matters for longer
        rows = rows.exclude(message__startswith=NOT_PREPARED)
    rows.update(message=str(err))
