"""
Functionality:
- what each job type does, registered with its lane
- scans store every found video right away and queue its download, so
  downloads start while the scan goes on
"""

from datetime import timedelta
from functools import wraps

import yt_dlp
from appsettings.src.backup import DatabaseBackup
from appsettings.src.config import AppConfig, ReleaseVersion
from appsettings.src.filesystem import Scanner
from appsettings.src.manual import ImportFolderScanner
from appsettings.src.reindex import Reindex, ReindexPopulate
from appsettings.src.snapshot import DbSnapshot
from channel.models import Channel
from channel.src.index import YoutubeChannel
from django.utils import timezone
from download.models import Download, DownloadRule
from download.serializers import DownloadRuleSerializer
from download.src.auto_download import (
    is_auto_download,
    set_auto_download,
    waiting_from_other_source,
)
from download.src.queue import PendingList
from download.src.queue_interact import promote
from download.src.rules import RuleSet, set_rule
from download.src.subscriptions import (
    ChannelSubscription,
    SubscriptionHandler,
)
from download.src.thumbnails import ThumbValidator
from download.src.yt_dlp_base import YtWrap
from download.src.yt_dlp_handler import DownloadPostProcess, VideoDownloader
from emby.src.health import check_emby_health
from emby.src.playlist_sync import media_paths, record_run, sync_playlists
from emby.src.sync import EmbyLayoutOutdated, paths_from_env, sync_all
from emby.src.tag_import import tag_drift
from emby.src.tags import known_tags
from emby.src.writer import EmbyRootError, Manifest
from jobs.models import CreatedBy, Job, JobStatus, Lane, Priority
from jobs.src.context import JobContext
from jobs.src.engine import enqueue, prune_jobs
from jobs.src.locks import LockBusy, emby_lock, playlist_lock
from jobs.src.merge import (
    merge_checks,
    merge_reindex,
    params_of,
    requests_of,
)
from jobs.src.registry import Defer, JobError, register
from mediaserver.src import settings as media_settings
from mediaserver.src.client import MediaServerClient, MediaServerError
from mediaserver.src.jobs import (
    changed_folders,
    queue_item_refresh,
    queue_notify,
)
from playlist.models import Playlist
from playlist.src.index import YoutubePlaylist
from video.models import Video
from video.src.archive import is_archive_id
from video.src.archive_import import ArchiveImporter, ArchiveImportError
from video.src.constants import VideoTypeEnum
from video.src.meta_embed import MetadataEmbed

# another Emby writer holds the lock: check again after this long
LOCK_RECHECK = 60
# wait this long after a download before post processing, to batch
POST_DOWNLOAD_DELAY = 60
# while downloads are queued, check again after this long
POST_DOWNLOAD_RECHECK = 120
# hold the downloads this long when YouTube can't be reached or blocks
OUTAGE_HOLD = 5 * 60
BOT_HOLD = 60 * 60
FOUND_BY_CREATOR = {"user": "user", "agent": "agent"}


def _child(ctx: JobContext, job_type: str, target_id=None, **kwargs):
    """queue a follow-up job on behalf of the running one"""
    job = ctx.job
    kwargs.setdefault("priority", job.priority)
    return enqueue(
        job_type,
        target_id,
        created_by=job.created_by,
        parent=job,
        **kwargs,
    )


def each_request(handler):
    """
    run a check once per request that was merged into the job; the counts
    of the runs are added up
    one that fails doesn't stop the others, and the job keeps only the
    requests that aren't done for its next attempt
    """

    @wraps(handler)
    def run(ctx: JobContext) -> dict:
        total: dict = {}
        failed: list = []
        errors: list[Exception] = []
        todo = requests_of(ctx.params)
        try:
            while todo and not ctx.is_stopped():
                ctx.params = todo[0]
                try:
                    _add_counts(total, handler(ctx))
                except (ConnectionError, Defer):
                    # the others would fail the same way now
                    raise
                except Exception as err:  # pylint: disable=broad-except
                    failed.append(todo.pop(0))
                    errors.append(err)
                    continue
                if ctx.stopped:
                    # told to stop within this one
                    break
                todo.pop(0)
        finally:
            if failed or todo:
                ctx.job.params = params_of(failed + todo)
        if errors and not ctx.stopped:
            raise _joined(errors)
        return total

    return run


def _add_counts(total: dict, counts: dict) -> None:
    for key, value in counts.items():
        if type(value) is int:  # not the bool of auto_download
            value += total.get(key, 0)
        total[key] = value


def _joined(errors: list[Exception]) -> Exception:
    """one error for all"""
    if len(errors) == 1:
        return errors[0]
    return JobError("; ".join(str(err) for err in errors))


def _rule_fields(data: dict | None) -> dict | None:
    """validated rule fields from JSON params, None for 'no rule'"""
    if not data:
        return None
    serializer = DownloadRuleSerializer(data=data)
    serializer.is_valid(raise_exception=True)
    return dict(serializer.validated_data)


def rule_from_params(params: dict) -> DownloadRule | None | bool:
    """
    rule for a one-off add: False if params have none (use stored rules),
    None if params say no rule, else an unsaved DownloadRule
    """
    if "rule" not in params:
        return False
    fields = _rule_fields(params["rule"])
    return DownloadRule(**fields) if fields else None


def _archived(ctx: JobContext) -> dict | None:
    """a result that skips the job if its target is an archived item"""
    if is_archive_id(ctx.job.target_id):
        return {"skipped": "archived items have no YouTube data"}
    return None


def prepare_channel(ctx: JobContext) -> None:
    """
    subscribe, store rule, numbering and auto download, as the add dialog
    asked
    """
    params, channel_id = ctx.params, ctx.job.target_id
    if params.get("subscribe"):
        ctx.send_progress(["Subscribing to the channel."])
        YoutubeChannel(channel_id).change_subscribe(new_subscribe_state=True)
    elif (
        "save_rule" in params
        or "auto_download" in params
        or params.get("numbering")
    ):
        YoutubeChannel(channel_id).build_json(upload=True)
    if "save_rule" in params:
        set_rule(channel_id, _rule_fields(params["save_rule"]))
    if params.get("numbering"):
        Channel.objects.filter(pk=channel_id).update(
            emby_numbering=params["numbering"]
        )
    if "auto_download" in params:
        set_auto_download("channel", [channel_id], params["auto_download"])


def scan(
    ctx: JobContext,
    entries: list,
    found_kind: str,
    playlist_id: str | None = None,
    source: tuple[str, str] | None = None,
) -> dict:
    """
    find videos of entries, queue downloads for the allowed ones when the
    job asks for it (download_now) or, if it doesn't say, when the source
    (kind, id) is opted in to auto download; else they wait in found videos
    """
    config = AppConfig().config["subscriptions"]
    params = ctx.params
    download_now = params.get("download_now")
    auto = download_now is None and bool(source) and is_auto_download(*source)
    download_now = bool(download_now) or auto

    counts = {"found": 0, "allowed": 0, "ignored": 0, "queued_downloads": 0}

    def on_added(items: list[dict]) -> None:
        for item in items:
            counts["found"] += 1
            if item.get("status") == "ignore":
                counts["ignored"] += 1
                continue
            counts["allowed"] += 1
            if download_now:
                _child(
                    ctx,
                    "download_video",
                    item["youtube_id"],
                    target_title=item.get("title"),
                )
                counts["queued_downloads"] += 1

    rules = RuleSet() if auto else None

    def on_seen(ids: list[str]) -> None:
        for item in waiting_from_other_source(ids, *source):
            if rules.check(item.to_doc(channel_indexed=True), playlist_id):
                continue
            _child(ctx, "download_video", item.pk, target_title=item.title)
            counts["queued_downloads"] += 1

    PendingList(
        youtube_ids=entries,
        task=ctx,
        flat=params.get("flat", config.get("extract_flat", False)),
        force=params.get("force", False),
        on_added=on_added,
        found_by={
            "found_by_kind": FOUND_BY_CREATOR.get(
                ctx.job.created_by, found_kind
            ),
            "found_by_job": ctx.job.pk,
            "found_playlist_id": playlist_id,
        },
        rule=rule_from_params(params),
        on_seen=on_seen if auto else None,
    ).parse_url_list(status=params.get("status", "pending"))
    if auto:
        counts["auto_download"] = True
    ctx.send_progress([scan_summary(counts)], progress=1)
    return counts


def scan_summary(counts: dict) -> str:
    """the last progress line of a check, in words"""
    found = counts["found"]
    if not found:
        return "Done: no new videos"
    parts = [f"Done: {found} new video{'' if found == 1 else 's'} found"]
    if counts["queued_downloads"]:
        parts.append(f"{counts['queued_downloads']} queued for download")
    elif counts["allowed"]:
        parts.append("waiting on the downloads page")
    if counts["ignored"]:
        parts.append(f"{counts['ignored']} ignored by download rules")
    return ", ".join(parts)


@register(
    "check_subscriptions",
    "scan",
    "Check channels for new videos",
    legacy_name="update_subscribed",
    merge=merge_checks,
)
def check_subscriptions(ctx: JobContext) -> dict:
    """one check job per subscribed channel and playlist"""
    params = {"download_now": ctx.params.get("download_now")}
    channels = Channel.objects.filter(subscribed=True).order_by("name")
    for channel in channels:
        _child(
            ctx,
            "check_channel",
            channel.channel_id,
            target_title=channel.name,
            params=params,
            dispatch=False,
        )
    playlists = Playlist.objects.filter(subscribed=True).order_by("name")
    for playlist in playlists:
        _child(
            ctx,
            "check_playlist",
            playlist.playlist_id,
            target_title=playlist.name,
            params=params,
            dispatch=False,
        )
    result = {"channels": channels.count(), "playlists": playlists.count()}
    ctx.send_progress(
        [f"Queued {result['channels']} channel checks"], progress=1
    )
    return result


@register(
    "check_channel",
    "scan",
    "Check channel for new videos",
    target_kind="channel",
    max_attempts=2,
    legacy_name="update_subscribed",
    notify=False,
    stoppable=True,
    merge=merge_checks,
)
@each_request
def check_channel(ctx: JobContext) -> dict:
    """find new videos of one channel"""
    if skipped := _archived(ctx):
        return skipped
    channel_id = ctx.job.target_id
    newest_n = ctx.params.get("newest_n")
    prepare_channel(ctx)
    if ctx.params.get("entries"):
        entries = ctx.params["entries"]
    elif not newest_n:
        entries = configured_entries(channel_id)
    else:
        entries = [
            {
                "type": "channel",
                "url": channel_id,
                "vid_type": ctx.params.get("vid_type", "unknown"),
                "limit": newest_n,
            }
        ]
    return scan(ctx, entries, "channel_check", source=("channel", channel_id))


def configured_entries(channel_id: str) -> list:
    """
    the tabs of a channel, each up to its configured size; every type of
    video if the tabs aren't known
    """
    doc = Channel.load_doc(channel_id) or {"channel_id": channel_id}
    if not doc.get("channel_tabs"):
        doc["channel_tabs"] = [i.value for i in VideoTypeEnum.known()]
    return ChannelSubscription().channel_urls([doc])


@register(
    "check_playlist",
    "scan",
    "Check playlist for new videos",
    target_kind="playlist",
    max_attempts=2,
    legacy_name="update_subscribed",
    notify=False,
    stoppable=True,
    merge=merge_checks,
)
@each_request
def check_playlist(ctx: JobContext) -> dict:
    """find new videos of one playlist"""
    playlist_id = ctx.job.target_id
    limit = ctx.params.get("newest_n")
    if not limit and Playlist.objects.filter(
        playlist_id=playlist_id, subscribed=True
    ):
        limit = AppConfig().config["subscriptions"]["playlist_size"]
    entry = {
        "type": "playlist",
        "url": playlist_id,
        "vid_type": "unknown",
        "limit": limit,
    }
    if ctx.params.get("subscribe"):
        ctx.send_progress(["Subscribing to the playlist."])
        YoutubePlaylist(playlist_id).change_subscribe(new_subscribe_state=True)
    elif "save_rule" in ctx.params or "auto_download" in ctx.params:
        YoutubePlaylist(playlist_id).update_playlist()
    if "save_rule" in ctx.params:
        set_rule(
            None,
            _rule_fields(ctx.params["save_rule"]),
            playlist_id=playlist_id,
        )
    if "auto_download" in ctx.params:
        set_auto_download(
            "playlist", [playlist_id], ctx.params["auto_download"]
        )
    result = scan(
        ctx,
        [entry],
        "playlist_check",
        playlist_id=playlist_id,
        source=("playlist", playlist_id),
    )
    if ctx.params.get("numbering"):
        # the scan indexed the playlist
        Playlist.objects.filter(pk=playlist_id).update(
            emby_numbering=ctx.params["numbering"]
        )
    return result


@register(
    "fetch_video",
    "scan",
    "Look up video",
    target_kind="video",
    max_attempts=2,
    legacy_name="extract_download",
    notify=False,
    merge=merge_checks,
)
@each_request
def fetch_video(ctx: JobContext) -> dict:
    """add one video to the found videos"""
    if skipped := _archived(ctx):
        return skipped
    entry = {
        "type": "video",
        "url": ctx.job.target_id,
        "vid_type": ctx.params.get("vid_type", "unknown"),
    }
    if ctx.params.get("subscribe"):
        ctx.send_progress(["Subscribing to the video's channel."])
        SubscriptionHandler(ctx.job.target_id).subscribe()
    if ctx.params.get("download_now") and promote([ctx.job.target_id]):
        # found before, waiting, failed or ignored: the user wants it now
        _child(ctx, "download_video", ctx.job.target_id)
        return {"found": 0, "allowed": 0, "ignored": 0, "queued_downloads": 1}
    return scan(ctx, [entry], "user")


@register(
    "download_video",
    "download",
    "Download video",
    target_kind="video",
    max_attempts=3,
    legacy_name="download_pending",
    notify=False,
    stoppable=True,
)
def download_video(ctx: JobContext) -> dict:
    """
    download one found video; when YouTube can't be reached or takes us for
    a bot, this and every other queued download waits without losing an
    attempt
    """
    youtube_id = ctx.job.target_id
    item = Download.objects.filter(youtube_id=youtube_id).first()
    if not item:
        if Video.objects.filter(youtube_id=youtube_id).exists():
            return {"skipped": "already downloaded"}
        raise JobError("not in found videos any more")
    if item.status == "ignore":
        return {"skipped": "ignored"}

    if item.message:
        Download.objects.filter(pk=youtube_id).update(message=None)
        item.message = None
    try:
        downloaded = VideoDownloader(task=ctx).download_one(item.to_doc())
    except yt_dlp.utils.DownloadCancelled:
        return {"stopped": youtube_id}
    except ConnectionError as err:
        raise _outage(err) from err
    if not downloaded:
        item.refresh_from_db()
        raise JobError(item.message or "download failed")

    _child(
        ctx,
        "post_download",
        priority=Priority.LOW,
        not_before=timezone.now() + timedelta(seconds=POST_DOWNLOAD_DELAY),
    )
    return {"downloaded": youtube_id}


def _outage(err: ConnectionError) -> Defer:
    """hold the download lane, for longer if YouTube blocks us"""
    if str(err) == YtWrap.BOT_ERROR_LOG:
        seconds, reason = BOT_HOLD, "YouTube asks for proof of not being a bot"
    else:
        seconds, reason = OUTAGE_HOLD, "YouTube can't be reached"
    message = f"{reason}, downloads wait {seconds // 60} minutes"
    return Defer(seconds, message, hold_lane=True)


def _downloads_busy() -> bool:
    """a download runs or is about to; not one that is paused or held"""
    downloads = Job.objects.filter(type="download_video")
    if downloads.filter(status=JobStatus.RUNNING).exists():
        return True
    if Lane.objects.filter(name="download", paused=True).exists():
        return False
    return (
        downloads.filter(status=JobStatus.QUEUED)
        .exclude(not_before__gt=timezone.now())
        .exists()
    )


@register(
    "post_download",
    "postprocess",
    "Update playlists, comments and metadata of new downloads",
    legacy_name="download_pending",
)
def post_download(ctx: JobContext) -> dict:
    """the batch work after downloads, once the download lane is idle"""
    if _downloads_busy():
        raise Defer(POST_DOWNLOAD_RECHECK, "waiting for downloads to finish")
    try:
        DownloadPostProcess(task=ctx).run()
    finally:
        # the videos are there, whatever step failed
        queue_emby_write(ctx)
    return {"done": True}


def queue_emby_write(ctx: JobContext) -> None:
    """write the Emby library after changes, if enabled"""
    if paths_from_env():
        _child(ctx, "emby_write")


@register(
    "emby_write",
    "postprocess",
    "Write the Emby library",
    legacy_name="emby_sync",
)
def emby_write(ctx: JobContext) -> dict:
    """
    write the Emby tree, holding the Emby lock; a request while it runs
    queues one more run behind it (review T1)
    """
    paths = paths_from_env()
    if not paths:
        return {"skipped": "TA_EMBY_ROOT is not set"}
    try:
        with emby_lock():
            ctx.send_progress(["Writing the Emby library."])
            report = sync_all(paths)
    except LockBusy as err:
        raise Defer(LOCK_RECHECK, str(err)) from err
    except (EmbyLayoutOutdated, EmbyRootError) as err:
        # needs a person (ta_emby_migrate_layout, mounts); no retry
        raise JobError(str(err)) from err
    finally:
        # NFOs a sync rewrote before it stopped are in the pending set
        queue_item_refresh(created_by=ctx.job.created_by, parent=ctx.job)
    for warning in report.warnings[:20]:
        print(f"[emby] {warning}")
    for error in report.errors[:20]:
        print(f"[emby] error: {error}")
    after_sync(report, paths, ctx.job.created_by, ctx.job)
    result = {
        "created": len(report.created),
        "updated": len(report.updated),
        "renamed": len(report.renamed),
        "removed": len(report.deleted),
        "errors": len(report.errors),
    }
    if report.failed:
        result["failed"] = report.failed
    return result


def queue_playlist_sync(
    created_by: str = CreatedBy.SYSTEM, parent: Job | None = None
) -> None:
    """sync the Emby playlists once Emby has scanned the new files"""
    stored = media_settings.load()
    if not (stored["type"] == "emby" and stored["playlists_enabled"]):
        return
    delay = timedelta(seconds=stored["debounce_seconds"] + 60)
    enqueue(
        "emby_playlists",
        priority=Priority.LOW,
        created_by=created_by,
        parent=parent,
        not_before=timezone.now() + delay,
    )


@register(
    "emby_playlists",
    "postprocess",
    "Sync the Emby playlists",
    max_attempts=2,
)
def emby_playlists(ctx: JobContext) -> dict:
    """
    keep the Emby playlists in step with the TA playlists
    (emby/src/playlist_sync.py); a playlist that fails is reported, the
    others are synced
    """
    stored = media_settings.load()
    conn = media_settings.connection()
    paths = paths_from_env()
    if not (stored["playlists_enabled"] and conn and paths):
        return {"skipped": "playlists off, no Emby server or no Emby root"}
    if conn.type != "emby":
        return {"skipped": "playlists are synced to Emby only"}
    try:
        with playlist_lock():
            with emby_lock():
                media = media_paths(Manifest(paths.output_root, dry_run=True))
            result = sync_playlists(
                MediaServerClient(conn),
                media,
                allow_large_removal=bool(
                    ctx.params.get("allow_large_removal")
                ),
            )
    except LockBusy as err:
        raise Defer(LOCK_RECHECK, str(err)) from err
    except MediaServerError as err:
        record_run(error=str(err))
        raise JobError(str(err)) from err
    if result.skipped:
        print(f"[emby playlists] held back: {result.skipped}")
        return result.summary()
    record_run(result=result)
    for warning in result.warnings[:20]:
        print(f"[emby playlists] {warning}")
    if result.errors:
        raise JobError("; ".join(result.errors[:5]))
    return result.summary()


def after_sync(
    report, paths, created_by: str = CreatedBy.USER, parent: Job | None = None
) -> None:
    """
    tell the media server what a sync changed: a debounced notify for the
    changed folders and a refresh of the items whose NFO changed (tags are
    only read again on a refresh). The one step after every real sync:
    the emby_write job and the ta_emby_* commands all end with it. The
    writer records the items to refresh itself while it writes (so a sync
    that stopped halfway is not forgotten); this only queues the job, and
    the Emby playlist sync when that is on.
    """
    queue_notify(changed_folders(report), created_by=created_by, parent=parent)
    queue_item_refresh(created_by=created_by, parent=parent)
    queue_playlist_sync(created_by, parent)


def tag_drift_problems() -> list[str]:
    """Emby shows tagged by hand that TA does not tag, if Emby can be read"""
    conn = media_settings.connection()
    if not conn:
        return []
    try:
        return tag_drift(MediaServerClient(conn), known_tags())
    except MediaServerError as err:
        return [f"can't read the Emby tags to check them against TA: {err}"]


def request_emby_write(created_by: str = CreatedBy.USER) -> Job | None:
    """queue an Emby write after a library change, if the writer is on"""
    if not paths_from_env():
        return None
    job, _ = enqueue("emby_write", created_by=created_by)
    return job


@register(
    "emby_health",
    "postprocess",
    "Check the Emby library sync",
    legacy_name="emby_health",
)
def emby_health(ctx: JobContext) -> dict:
    """
    detect a stuck or failing Emby sync and repair the safe cases; fails
    (visible in the queue history, notified) when a person is needed
    """
    paths = paths_from_env()
    if not paths:
        return {"skipped": "TA_EMBY_ROOT is not set"}
    try:
        with emby_lock():
            report = check_emby_health(paths, repair=True)
    except LockBusy as err:
        raise Defer(LOCK_RECHECK, str(err)) from err
    if report.rerun_sync:
        _child(ctx, "emby_write")
    # refreshes a stopped sync or an unreachable server left waiting
    queue_item_refresh(created_by=ctx.job.created_by, parent=ctx.job)
    report.problems.extend(tag_drift_problems())
    if not report.healthy:
        raise JobError(report.message())
    return {"healthy": True, "repaired": report.repaired}


@register(
    "reindex",
    "maintenance",
    "Refresh metadata from YouTube",
    legacy_name="check_reindex",
    merge=merge_reindex,
)
def reindex(ctx: JobContext) -> dict:
    """refresh queued, recent and outdated items"""
    if ctx.params.get("populate", True):
        populate = ReindexPopulate()
        ctx.send_progress(["Add recent documents to the reindex Queue."])
        populate.get_interval()
        populate.add_recent()
        ctx.send_progress(["Add outdated documents to the reindex Queue."])
        populate.add_outdated()
    handler = Reindex(task=ctx)
    try:
        handler.reindex_all()
    finally:
        # what was refreshed before an error is kept
        queue_emby_write(ctx)
    return {"message": handler.build_message()}


@register(
    "backup", "maintenance", "Back up the database", legacy_name="run_backup"
)
def backup(ctx: JobContext) -> dict:
    """zip backup"""
    DatabaseBackup(
        reason=ctx.params.get("reason", "auto"), task=ctx
    ).backup_all_indexes()
    return {"done": True}


@register(
    "restore", "maintenance", "Restore a backup", legacy_name="restore_backup"
)
def restore(ctx: JobContext) -> dict:
    """restore from a backup file"""
    filename = ctx.params["filename"]
    report = DatabaseBackup(task=ctx).restore(filename)
    result = {"restored": filename}
    if report.notes:
        result["note"] = " ".join(report.notes)
    return result


@register(
    "filesystem_rescan",
    "maintenance",
    "Compare the media folder with the archive",
    legacy_name="rescan_filesystem",
)
def filesystem_rescan(ctx: JobContext) -> dict:
    """find mismatches between files and the database"""
    handler = Scanner(
        task=ctx,
        ignore_error=ctx.params.get("ignore_error", False),
        prefer_local=ctx.params.get("prefer_local", False),
        allow_large_removal=ctx.params.get("allow_large_removal", False),
    )
    handler.scan()
    try:
        handler.apply()
    finally:
        # what was changed before an error stays changed
        _child(ctx, "thumbnail_check")
        queue_emby_write(ctx)
    return {"done": True}


@register(
    "archive_import",
    "maintenance",
    "Import an archived channel from a folder",
    notify=False,
    stoppable=True,
)
def archive_import(ctx: JobContext) -> dict:
    """index a folder of media files without YouTube metadata"""
    params = ctx.params
    try:
        report = ArchiveImporter(
            params["root"],
            channel_name=params.get("channel_name"),
            channel_id=params.get("channel_id"),
            mode=params.get("mode", "auto"),
            task=ctx,
        ).run()
    except ArchiveImportError as err:
        raise JobError(str(err)) from err

    if report.imported:
        queue_emby_write(ctx)
    if report.failed:
        names = ", ".join(f"{n}: {r}" for n, r in report.failed[:5])
        raise JobError(f"{report.message()}. First failures: {names}")

    return {"message": report.message(), "imported": len(report.imported)}


@register(
    "thumbnail_check",
    "maintenance",
    "Check thumbnails",
    legacy_name="thumbnail_check",
)
def thumbnail_check(ctx: JobContext) -> dict:
    """download missing, remove orphaned thumbnails"""
    handler = ThumbValidator(task=ctx)
    handler.validate()
    handler.clean_up()
    return {"done": True}


@register(
    "resync_metadata",
    "maintenance",
    "Write metadata into media files",
    legacy_name="resync_metadata",
)
def resync_metadata(ctx: JobContext) -> dict:
    """embed metadata"""
    try:
        MetadataEmbed(task=ctx).embed()
    finally:
        # the written files are new ones, the library links to them
        queue_emby_write(ctx)
    return {"done": True}


@register(
    "manual_import",
    "maintenance",
    "Import videos from the import folder",
    legacy_name="manual_import",
)
def manual_import(ctx: JobContext) -> dict:
    """go through the import folder"""
    ImportFolderScanner(
        task=ctx,
        ignore_error=ctx.params.get("ignore_error", False),
        prefer_local=ctx.params.get("prefer_local", False),
    ).scan()
    return {"done": True}


@register(
    "index_playlists",
    "maintenance",
    "Add the playlists of a channel",
    target_kind="channel",
    legacy_name="index_playlists",
)
def index_playlists(ctx: JobContext) -> dict:
    """index all playlists of a channel"""
    if skipped := _archived(ctx):
        return skipped
    YoutubeChannel(ctx.job.target_id, task=ctx).index_channel_playlists()
    return {"done": True}


@register(
    "subscribe",
    "maintenance",
    "Subscribe",
    legacy_name="subscribe_to",
)
def subscribe(ctx: JobContext) -> dict:
    """subscribe to the channels and playlists of a url list"""
    SubscriptionHandler(ctx.params["urls"], task=ctx).subscribe(
        ctx.params.get("expected_type", False)
    )
    return {"done": True}


@register(
    "version_check", "maintenance", "Look for a new version", notify=False
)
def version_check(ctx: JobContext) -> dict:
    """daily: check for updates, forget old jobs"""
    del ctx
    prune_jobs()
    ReleaseVersion().check()
    return {"done": True}


@register("snapshot", "maintenance", "Take a database snapshot", notify=False)
def snapshot(ctx: JobContext) -> dict:
    """daily snapshot"""
    del ctx
    DbSnapshot().take_snapshot_now()
    return {"done": True}
