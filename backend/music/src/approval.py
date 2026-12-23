"""
Functionality:
- send the finished metadata of an album to utunes and have it approved, so
  that it doesn't wait on the Pending page there; only for an album that a
  person chose this for
- a refusal that needs a person is written on the album, which then goes on
  as without this step
- what a person did in utunes is never changed

Nothing is saved in utunes when it refuses, and a call can be repeated: when
an answer gets lost, the next time finds the songs approved.
"""

import unicodedata

from music.models import ApprovalState, MusicAlbum, MusicTrack
from music.src.metadata import effective
from music.src.utunes import (
    UtunesClient,
    UtunesDown,
    UtunesError,
    UtunesForbidden,
    UtunesNotFound,
    UtunesRefused,
)

# polls that fail, two minutes apart, before the album goes on without this
TRIES = 30
# calls in one poll, while the songs change in utunes
ROUNDS = 3
# the batch can be changed
OPEN = ("scanned", "ready")
IN_WORDS = {"album_artist": "album artist", "track": "track number"}
# a person has to say it
ASKS = {
    "missing": "is missing",
    "placeholder": "looks like a placeholder",
    "guessed": "is only a guess of utunes",
    # not from utunes, see _check_extra
    "extra": "is in utunes and not in TA, change it on one side",
}
# what a song can be without, so that nobody asks for it
OPTIONAL = ("genre", "year", "disc")
# there is nothing to approve about these
NOT_OURS = {"not_in_batch", "not_audio", "landed", "left_out"}
# read again: what is approved or changed by now shows there
MOVED = {"changed", "approved_by_person"}


class NeedsPerson(Exception):
    """utunes wants to know something that TA can't say"""

    def __init__(
        self,
        note: str,
        problems: list[dict] | None = None,
        folders: list[str] | None = None,
        is_touched: bool = False,
    ):
        super().__init__(note)
        # a person changed it in utunes: TA doesn't write over that
        self.is_touched = is_touched
        self.problems = problems or []
        self.folders = folders or []


def _clean(value) -> str:
    """text without what utunes refuses; empty if nothing is left to see"""
    text = " ".join(str(value or "").split())
    text = "".join(c for c in text if unicodedata.category(c) != "Cc").strip()
    if all(unicodedata.category(c)[0] in "CZ" for c in text):
        return ""
    return text


def _names(values) -> list[str]:
    return [name for value in values or [] if (name := _clean(value))]


def finished_tags(album: MusicAlbum, track: MusicTrack) -> dict:
    """the metadata of a song as utunes takes it, only what is known"""
    tags = effective(album, track)
    genre = "" if album.finished.get("no_genre") else tags.get("genre")
    values = {
        "title": _clean(tags.get("title")),
        # as lists: a semicolon is part of a name
        "artist": _names(tags.get("artists")),
        "album_artist": _names([tags.get("album_artist")]),
        "album": _clean(tags.get("album")),
        "genre": _names((genre or "").split(";")),
        "year": tags.get("year"),
        "track": tags.get("track"),
        "disc": tags.get("disc"),
    }
    return {key: value for key, value in values.items() if value}


def catch_up(album: MusicAlbum, batch: dict) -> None:
    """a person approved in utunes what was given up; the caller saves"""
    rows = [
        row
        for row in batch.get("track_list") or []
        if row["status"] != "landed" and not row.get("left_out")
    ]
    if (
        rows
        and album.approval == ApprovalState.GIVEN_UP
        and all(row.get("approved") for row in rows)
    ):
        album.approval = ApprovalState.APPROVED
        album.approval_note = ""
        album.approval_details = {}


def _in_words(problems: list[dict]) -> str:
    """what is wrong, each thing once"""
    counts: dict[str, int] = {}
    for problem in problems:
        field, reason = problem["field"], problem["reason"]
        words = (
            f"{IN_WORDS.get(field, field) or 'a song'} "
            f"{ASKS.get(reason, reason)}"
        )
        counts[words] = counts.get(words, 0) + 1
    return "; ".join(
        f"{words} ({count} songs)" if count > 1 else words
        for words, count in counts.items()
    )


class Approval:
    """the finished metadata of one album, on its way to utunes"""

    def __init__(self, album: MusicAlbum, client: UtunesClient):
        self.album = album
        self.client = client
        # ids of files that utunes wants left out
        self.skip: set[int] = set()

    def settle(self, batch: dict) -> bool:
        """
        approved, or given up: both are remembered, so that this isn't done
        again; returns whether something was approved now
        UtunesError if the next poll has to try again, UtunesNotFound if the
        batch is gone
        """
        try:
            is_new, note = self._approve(batch)
        except NeedsPerson as err:
            self._give_up(err)
            return False
        except UtunesForbidden as err:
            self._give_up(NeedsPerson(str(err)))
            return False
        except (UtunesDown, UtunesNotFound):
            raise
        except UtunesError as err:
            self._count(err)
            return False
        self._save(ApprovalState.APPROVED, note, {})
        return is_new

    def _save(self, approval: str, note: str, details: dict) -> None:
        self.album.approval = approval
        self.album.approval_note = note
        self.album.approval_details = details
        self.album.save(
            update_fields=["approval", "approval_note", "approval_details"]
        )

    def _give_up(self, err: NeedsPerson) -> None:
        details = {
            "problems": err.problems,
            "folders": err.folders,
            "is_touched": err.is_touched,
            # still counts when a person answers here
            "marks": self.album.approval_details.get("marks", {}),
        }
        self._save(ApprovalState.GIVEN_UP, str(err), details)

    def _count(self, err: UtunesError) -> None:
        """the hand-over doesn't wait for this step forever"""
        details = self.album.approval_details
        tries = details.get("tries", 0) + 1
        if tries >= TRIES:
            self._give_up(NeedsPerson(str(err)))
            return
        self._save("", "", {**details, "tries": tries})
        raise err

    def _approve(self, batch: dict) -> tuple[bool, str]:
        """
        returns whether there was something left to approve, and what a
        person should know
        """
        for _ in range(ROUNDS):
            rows = self._rows(batch)
            waiting = [
                (track, row) for track, row in rows if not row.get("approved")
            ]
            if not waiting:
                return False, self._others(batch.get("pending_albums"))
            self._check_untouched(waiting)
            request = self._request(waiting)
            self._check_extra(waiting, request)
            # who approved some of it has chosen the library as well
            if len(waiting) == len(rows):
                request |= self._library()
            try:
                answer = self.client.approve(self.album.batch_id, **request)
            except UtunesRefused as err:
                self._refused(err, rows)
            else:
                return True, self._others(answer.get("albums_pending"))
            batch = self.client.batch(self.album.batch_id)
            if batch["status"] not in OPEN:
                break
        raise UtunesError("utunes is busy with it")

    def _rows(self, batch: dict) -> list[tuple[MusicTrack, dict]]:
        """the songs that utunes has and that could land"""
        found = {
            row["name"].rpartition("/")[2]: row
            for row in batch.get("track_list") or []
        }
        songs = [
            (track, found[track.file_name])
            for track in self.album.tracks.exclude(file_name="")
            if track.file_name in found
        ]
        if not songs:
            raise NeedsPerson("utunes has none of the songs")
        return [
            (track, row)
            for track, row in songs
            if row["status"] != "landed"
            and not row.get("left_out")
            and row["id"] not in self.skip
        ]

    def _check_untouched(self, rows: list[tuple[MusicTrack, dict]]) -> None:
        """
        a person who changed something in utunes since TA first looked is at
        work there: the album is theirs
        """
        if any(not row.get("seen") for _, row in rows):
            raise NeedsPerson("this version of utunes can't do it")
        details = self.album.approval_details
        marks = details.get("marks", {})
        now = {str(row["id"]): row["seen"] for _, row in rows}
        if any(marks.get(key, seen) != seen for key, seen in now.items()):
            raise NeedsPerson(
                "it was changed in utunes, finish it there", is_touched=True
            )
        self._save("", "", {**details, "marks": {**marks, **now}})

    @staticmethod
    def _check_extra(
        rows: list[tuple[MusicTrack, dict]], request: dict
    ) -> None:
        """
        utunes keeps what isn't sent, e.g. a genre from before an answer
        that takes it away, and would approve it
        """
        extra = [
            {"youtube_id": track.youtube_id, "field": field, "reason": "extra"}
            for (track, row), song in zip(rows, request["tracks"])
            for field in OPTIONAL
            if row.get("tags", {}).get(field) and field not in song["tags"]
        ]
        if extra:
            raise NeedsPerson(_in_words(extra), problems=extra)

    def _library(self) -> dict:
        """where it goes"""
        choice = self.album.finished
        place = {"library_id": choice["library_id"]}
        if choice.get("folder"):
            place["folder"] = choice["folder"]
        return place

    def _request(self, rows: list[tuple[MusicTrack, dict]]) -> dict:
        """the arguments of the call"""
        request: dict = {
            "tracks": [
                {
                    "file_id": row["id"],
                    "seen": row["seen"],
                    "tags": finished_tags(self.album, track),
                }
                for track, row in rows
            ]
        }
        for key in ("no_genre", "placeholders_ok"):
            if self.album.finished.get(key):
                request[key] = True
        return request

    def _refused(
        self, err: UtunesRefused, rows: list[tuple[MusicTrack, dict]]
    ) -> None:
        """
        returns if it is worth another look at the batch; NeedsPerson, or
        the refusal if the batch is only busy
        """
        if folders := err.details.get("folders"):
            raise NeedsPerson(
                "the library has several folders, choose one", folders=folders
            )
        songs = {row["id"]: track.youtube_id for track, row in rows}
        problems = [
            {
                "youtube_id": songs.get(entry["file_id"], ""),
                "file_id": entry["file_id"],
                "field": problem.get("field") or "",
                "reason": problem["reason"],
            }
            for entry in err.details.get("tracks") or []
            for problem in entry["problems"]
        ]
        if not problems:
            self._refused_whole(err)
        asks = [p for p in problems if p["reason"] not in NOT_OURS | MOVED]
        if asks:
            for problem in asks:
                del problem["file_id"]
            raise NeedsPerson(_in_words(asks), problems=asks)
        self.skip |= {
            p["file_id"] for p in problems if p["reason"] in NOT_OURS
        }

    def _refused_whole(self, err: UtunesRefused) -> None:
        """a refusal that isn't about single songs"""
        if err.status == 409:
            raise err
        if isinstance(err, UtunesNotFound):
            # the batch; if that is there, this utunes can't do it
            self.client.batch(self.album.batch_id)
        raise NeedsPerson(str(err)) from err

    @staticmethod
    def _others(pending) -> str:
        """files that TA doesn't know keep the batch from landing"""
        if pending:
            return (
                "TA's songs are approved, others in the batch still wait on "
                "the Pending page"
            )
        return ""
