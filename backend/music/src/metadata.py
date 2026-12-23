"""
Functionality:
- what is written into a song: what YouTube says, changed by a person
- changes can be made until utunes has the songs; after that the metadata is
  utunes' own, unless utunes asked for something that was missing

A change of a song counts before one of its album, and that before YouTube.
"""

from collections.abc import Iterable

from django.db import transaction
from jobs.src.locks import LockBusy, music_lock
from music.models import AlbumStatus, ApprovalState, MusicAlbum, MusicTrack
from music.src.errors import MusicError

VARIOUS = "Various Artists"
# seconds that an answer waits for a poll to end
LOCK_WAIT = 10

ALBUM_FIELDS = ["album", "album_artist", "year", "genre"]
TRACK_FIELDS = ["title", "artists", *ALBUM_FIELDS, "track", "disc"]
# TA has the files, or will have them
EDITABLE = [
    AlbumStatus.DOWNLOADING,
    AlbumStatus.INCOMPLETE,
    AlbumStatus.RETURNED,
]


def _changes(given: dict, fields: list[str]) -> dict:
    """only what is filled in, an empty field is left to YouTube"""
    return {key: given[key] for key in fields if given.get(key)}


def effective(album: MusicAlbum, track: MusicTrack) -> dict:
    """the tags of a song, as they go to utunes"""
    tags = {**track.tags, **album.edits}
    if album.kind == "playlist" and album.edits.get("album"):
        # a playlist that is made an album: one artist, one year and a
        # number for each song, or utunes makes several folders of it
        tags = {
            **tags,
            "album_artist": album.edits.get("album_artist") or VARIOUS,
            "year": album.edits.get("year"),
            "track": track.position,
            "total": album.track_total,
        }
    tags.update(track.edits)
    if tags.get("track", 0) > (tags.get("total") or 0):
        # "7 of 1" would be wrong, only the number is known
        tags["total"] = 0
    return tags


def edits_dict(album: MusicAlbum | None) -> dict:
    """the changes that were made, in the form set_edits takes them"""
    if not album:
        return {"album": {}, "tracks": []}
    return {
        "album": album.edits,
        "tracks": [
            {"youtube_id": track.youtube_id, **track.edits}
            for track in album.tracks.all()
            if track.edits
        ],
    }


def store_edits(
    album: MusicAlbum, edits: dict, listed: Iterable[str] = ()
) -> None:
    """
    replace all changes of an album; the caller holds its row
    listed: songs that belong to it and aren't downloaded with it, e.g.
    because they came with a single; there is nothing to change for them
    """
    tracks = {track.youtube_id: track for track in album.tracks.all()}
    given = {row["youtube_id"]: row for row in edits.get("tracks") or []}
    if unknown := given.keys() - tracks.keys() - set(listed):
        names = ", ".join(sorted(unknown))
        raise MusicError(f"not a song of {album}: {names}")
    album.edits = _changes(edits.get("album") or {}, ALBUM_FIELDS)
    album.save(update_fields=["edits"])
    for youtube_id, track in tracks.items():
        track.edits = _changes(given.get(youtube_id, {}), TRACK_FIELDS)
        track.save(update_fields=["edits"])


def store_choice(album: MusicAlbum, finished: dict | None) -> None:
    """
    whether the metadata is finished, so that it is approved in utunes
    without the Pending page; None: it isn't. After the edits, the caller
    holds the row
    """
    if finished and finished.get("no_genre"):
        songs = album.tracks.filter(edits__genre__isnull=False)
        if album.edits.get("genre") or songs.exists():
            raise MusicError("choose a genre, or no genre, not both")
    album.finished = finished or {}
    album.save(update_fields=["finished"])


def can_answer(album: MusicAlbum) -> bool:
    """
    utunes asked something about the finished metadata, and nobody changed
    it there: that would be written over
    """
    return (
        album.status == AlbumStatus.REVIEW
        and album.approval == ApprovalState.GIVEN_UP
        and not album.approval_details.get("is_touched")
    )


def set_edits(
    album_id: int, edits: dict, finished: dict | None | bool = False
) -> MusicAlbum:
    """
    change the metadata of an album that is with TA; it is written into the
    files when they are handed over
    finished: see store_choice, False leaves it as it is
    MusicAlbum.DoesNotExist, or MusicError with the reason
    """
    with transaction.atomic():
        album = MusicAlbum.objects.select_for_update().get(pk=album_id)
        if album.status not in EDITABLE:
            raise MusicError(
                f"TA doesn't have the songs of {album} any more, change "
                "them in utunes"
            )
        store_edits(album, edits)
        store_choice(album, album.finished if finished is False else finished)
    return album


def answer(album_id: int, edits: dict, finished: dict) -> MusicAlbum:
    """
    send finished metadata again, with what utunes asked for: the next poll
    does it. MusicAlbum.DoesNotExist, or MusicError with the reason
    """
    try:
        # a poll that began before would write over it
        with music_lock(LOCK_WAIT), transaction.atomic():
            album = MusicAlbum.objects.select_for_update().get(pk=album_id)
            if not can_answer(album):
                raise MusicError(f"utunes doesn't ask anything about {album}")
            store_edits(album, edits)
            store_choice(album, finished)
            marks = album.approval_details.get("marks", {})
            album.forget_approval()
            # what a person changes there from the first look on is theirs
            album.approval_details = {"marks": marks}
            album.status = AlbumStatus.PROCESSING
            album.message = ""
            album.save()
    except LockBusy as err:
        raise MusicError(f"{err}, try again in a minute") from err
    return album
