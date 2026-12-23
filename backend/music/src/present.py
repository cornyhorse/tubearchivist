"""
Functionality:
- the music as the API returns it
- what a person can do with an album, and doing it
"""

import os

from django.db import transaction
from django.db.models import Count, Q
from jobs.models import CreatedBy
from jobs.src.engine import active_jobs
from jobs.src.present import job_dict
from music.models import AlbumStatus, MusicAlbum, TrackStatus, new_token
from music.src.download import (
    apply_edits,
    check_folder,
    finished_folder,
    folder_name,
    keep_tags,
    remove_copies,
    show,
)
from music.src.errors import MusicError
from music.src.lookup import JOB, queue_download
from music.src.metadata import EDITABLE, can_answer
from music.src.settings import MusicSettings, load
from music.src.utunes import UtunesClient, UtunesError

# the download was stopped or failed as a whole, no job works on it
STOPPED = "stopped"
STATES = [*AlbumStatus.values, STOPPED]
ACTIONS = ["retry", "send", "remove"]


def setup() -> dict:
    """what is set up, without asking utunes"""
    config = load()
    return {
        "ready": config.ready,
        "missing": config.missing,
        "folder": config.folder,
        "folder_ok": bool(config.folder)
        and os.access(config.folder, os.W_OK | os.X_OK),
        "utunes_path": config.utunes_path,
        "web_url": config.web_url,
    }


def test() -> dict:
    """ask utunes whether the token can do the work"""
    config = load()
    if not config.ready:
        error = f"set {', '.join(config.missing)} first"
        return _no(error)
    try:
        answer = UtunesClient(config).test()
    except UtunesError as err:
        return _no(str(err))
    return {"ok": True, **answer, "error": None}


def _no(error: str) -> dict:
    """the connection doesn't work"""
    return {
        "ok": False,
        "version": None,
        "can_approve": False,
        "error": error,
    }


def libraries() -> dict:
    """
    the choice of saying that metadata is finished: whether utunes lets TA
    do it, and the libraries to file it in
    """
    result = test()
    found = {
        "available": result["can_approve"],
        "libraries": [],
        "error": result["error"] or "",
    }
    if found["available"]:
        try:
            found["libraries"] = UtunesClient(load()).libraries()
        except UtunesError as err:
            found["error"] = str(err)
    return found


def genres(library_id: str) -> list[str]:
    """genres of a library; MusicError with the reason"""
    try:
        return UtunesClient(load()).genres(library_id)
    except UtunesError as err:
        raise MusicError(str(err)) from err


def state_of(album: MusicAlbum) -> str:
    """where an album is"""
    return _state(album, active_jobs(JOB, [str(album.pk)]))


def _state(album: MusicAlbum, job) -> str:
    if album.status == AlbumStatus.DOWNLOADING and not job:
        return STOPPED
    return album.status


def _allowed(state: str, downloaded: int | bool) -> list[str]:
    """actions for a state; downloaded: songs in the handoff folder"""
    if state == AlbumStatus.RETURNED and not downloaded:
        return ["retry", "remove"]
    if state == STOPPED:
        return ["retry", "remove"]
    if state == AlbumStatus.INCOMPLETE:
        return ["retry", "send", "remove"] if downloaded else ACTIONS[::2]
    if state == AlbumStatus.RETURNED:
        return ["send", "remove"]
    return []


def albums_dicts(albums: list[MusicAlbum]) -> list[dict]:
    """albums with their counts and running jobs"""
    config = load()
    ids = [album.pk for album in albums]
    jobs = active_jobs(JOB, [str(pk) for pk in ids])
    counts = {
        row["pk"]: row
        for row in MusicAlbum.objects.filter(pk__in=ids)
        .values("pk")
        .annotate(
            total=Count("tracks"),
            downloaded=Count("tracks", Q(tracks__downloaded_at__isnull=False)),
            landed=Count("tracks", Q(tracks__status=TrackStatus.LANDED)),
            held=Count("tracks", Q(tracks__status=TrackStatus.DOWNLOADED)),
        )
    }
    result = []
    for album in albums:
        job = jobs.get(str(album.pk))
        state = _state(album, job)
        count = counts[album.pk]
        held = count["held"]
        if state == AlbumStatus.RETURNED:
            # a restore or a new disk: the songs can be gone
            held = config.handoff(folder_name(album)).is_dir()
        result.append(
            {
                "id": album.pk,
                "source_id": album.source_id,
                "kind": album.kind,
                "title": album.title,
                "artist": album.artist,
                "year": album.year,
                "cover_url": album.cover_url,
                "state": state,
                "message": album.message,
                "edits": album.edits,
                "editable": album.status in EDITABLE,
                "finished": album.finished or None,
                "approval": album.approval,
                "approval_note": album.approval_note,
                "can_answer": can_answer(album),
                "actions": _allowed(state, held),
                "track_count": count["total"],
                "downloaded_count": count["downloaded"],
                "landed_count": count["landed"],
                "utunes_url": config.batch_url(album.batch_id),
                "job": job_dict(job) if job else None,
                "created_at": album.created_at,
                "landed_at": album.landed_at,
            }
        )
    return result


def album_dict(album: MusicAlbum) -> dict:
    """one album with its songs"""
    fields = (
        "youtube_id",
        "position",
        "title",
        "artist",
        "duration_seconds",
        "status",
        "message",
        "downloaded_at",
        "landed_at",
        "landed_as",
        "tags",
        "edits",
    )
    return {
        **albums_dicts([album])[0],
        "tracks": list(album.tracks.values(*fields)),
        "problems": album.approval_details.get("problems", []),
        "folders": album.approval_details.get("folders", []),
    }


def find(query: str = "", open_only: bool = False):
    """albums, newest first; query: words of an album, an artist or a song"""
    albums = MusicAlbum.objects.all()
    if open_only:
        albums = albums.exclude(
            status__in=[AlbumStatus.LANDED, AlbumStatus.REMOVED]
        )
    for word in query.split():
        albums = albums.filter(
            Q(title__icontains=word)
            | Q(artist__icontains=word)
            | Q(source_id=word)
            | Q(edits__album__icontains=word)
            | Q(edits__album_artist__icontains=word)
            | Q(
                pk__in=MusicAlbum.objects.filter(
                    Q(tracks__title__icontains=word)
                    | Q(tracks__artist__icontains=word)
                    | Q(tracks__youtube_id=word)
                    | Q(tracks__edits__title__icontains=word)
                    | Q(tracks__edits__artists__icontains=word)
                ).values("pk")
            )
        )
    return albums


def apply_action(
    album_id: int, action: str, created_by: str = CreatedBy.USER
) -> MusicAlbum:
    """
    retry: download what is missing; send: hand over what is there;
    remove: delete TA's copies, the record stays
    MusicAlbum.DoesNotExist, or MusicError with the reason
    """
    if action == "send":
        _keep_tags(album_id)
    with transaction.atomic():
        album = MusicAlbum.objects.select_for_update().get(pk=album_id)
        if action not in albums_dicts([album])[0]["actions"]:
            raise MusicError(f"{action} doesn't apply to {album} now")
        try:
            APPLY[action](album, load())
        except OSError as err:
            raise MusicError(str(err)) from err
    if action == "retry":
        queue_download(album, created_by)
    return album


def _keep_tags(album_id: int) -> None:
    """on its own: it has to last when the hand-over fails"""
    album = MusicAlbum.objects.get(pk=album_id)
    try:
        keep_tags(album, finished_folder(album, load()))
    except OSError as err:
        raise MusicError(str(err)) from err


def _new_handoff(album: MusicAlbum) -> None:
    """something new for utunes: the last batch may still be there"""
    album.token = new_token()
    album.batch_id = None


def _retry(album: MusicAlbum, config: MusicSettings) -> None:
    """the job finds out which songs are missing"""
    if album.status == AlbumStatus.RETURNED:
        # when it is only away, its copies come back with it: they can be
        # sent then, and with another token nobody would delete them
        check_folder(config)
        _new_handoff(album)
    album.status = AlbumStatus.DOWNLOADING
    album.message = ""
    album.save()


def _send(album: MusicAlbum, config: MusicSettings) -> None:
    """hand over what is there"""
    folder = finished_folder(album, config)
    apply_edits(album, folder)
    if album.status == AlbumStatus.RETURNED:
        _new_handoff(album)
    show(album, config, folder)


def _remove(album: MusicAlbum, config: MusicSettings) -> None:
    if config.folder:
        remove_copies(config, album)
    elif album.tracks.filter(status=TrackStatus.DOWNLOADED).exists():
        raise MusicError("TA_MUSIC_DIR isn't set, TA can't delete its copies")
    album.tracks.exclude(
        status__in=[TrackStatus.LANDED, TrackStatus.NOT_LANDED]
    ).update(status=TrackStatus.REMOVED)
    album.status = AlbumStatus.REMOVED
    album.message = ""
    album.save()


APPLY = {"retry": _retry, "send": _send, "remove": _remove}
