"""
Functionality:
- the job that downloads the songs of an album and hands them over
"""

import yt_dlp
from jobs.src.context import JobContext
from jobs.src.handlers import outage
from jobs.src.registry import JobError, register
from music.models import AlbumStatus, MusicAlbum, TrackStatus
from music.src.download import AlbumDownloader, complete
from music.src.handoff import poll
from music.src.lookup import JOB
from music.src.settings import load


@register(
    JOB,
    "download",
    "Download music",
    target_kind="music",
    max_attempts=2,
    stoppable=True,
)
def music_download(ctx: JobContext) -> dict:
    """
    download the songs of an album that are wanted; when YouTube can't be
    reached this waits like any other download
    """
    album = MusicAlbum.objects.filter(pk=ctx.job.target_id).first()
    if not album or album.status != AlbumStatus.DOWNLOADING:
        return {"skipped": "nothing to download"}
    config = load()
    if not config.ready:
        raise JobError(f"not set up: {', '.join(config.missing)}")

    try:
        AlbumDownloader(album, config, ctx).run()
        failed = _check(ctx, album)
        if not failed:
            complete(album, config)
    except yt_dlp.utils.DownloadCancelled:
        return {"stopped": str(album)}
    except ConnectionError as err:
        raise outage(err) from err
    except OSError as err:
        # the share or the disk; what was downloaded is kept
        MusicAlbum.objects.filter(pk=album.pk).update(message=str(err))
        raise JobError(str(err)) from err
    if failed:
        raise JobError(failed)

    poll()
    ctx.send_progress([f"Handed over: {album}"], progress=1)
    return {"downloaded": album.tracks.exclude(file_name="").count()}


def _check(ctx: JobContext, album: MusicAlbum) -> str:
    """what is missing, in words; for a person after the last attempt"""
    failed = album.tracks.filter(status=TrackStatus.FAILED)
    count = failed.count()
    if not count:
        return ""
    message = (
        f"{count} of {album.tracks.count()} songs could not be downloaded"
    )
    # not the metadata, a person may be changing it
    album.message = message
    if ctx.job.attempts >= ctx.job.max_attempts:
        album.status = AlbumStatus.INCOMPLETE
    album.save(update_fields=["status", "message"])
    return f"{message}: {failed.first().message}"
