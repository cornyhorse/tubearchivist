"""
Functionality:
- read an album, a playlist or a song from YouTube, without downloading
- compare it with the record of what was downloaded before
- add it: store the record and queue the download
"""

from collections import Counter

from appsettings.src.config import AppConfig
from common.src.ta_redis import RedisArchivist
from django.db import transaction
from download.src.yt_dlp_base import YtWrap
from jobs.models import CreatedBy, Job, Priority
from jobs.src.engine import enqueue
from music.models import (
    SETTLED,
    AlbumStatus,
    MusicAlbum,
    MusicTrack,
    TrackStatus,
    new_token,
)
from music.src import metadata
from music.src.errors import MusicError
from music.src.library import look_up
from music.src.links import MusicLink, parse_link

JOB = "music_download"
CACHE_SECONDS = 600
# utunes takes 1000 files per batch by default, and nobody reviews more
MAX_TRACKS = 500
TOPIC = " - Topic"
# the channel of releases that YouTube has no artist channel for
NO_ARTIST = "Release - Topic"


def artist_name(name: str | None) -> str:
    """name of an artist's channel without YouTube's addition"""
    if name == NO_ARTIST:
        return ""
    return (name or "").removesuffix(TOPIC).strip()


def _main_artist(tracks: list[dict]) -> str:
    """who most of the songs are by"""
    names = Counter(t["artist"] for t in tracks if t["artist"])
    if not names:
        return ""
    name, count = names.most_common(1)[0]
    return name if count * 2 > len(tracks) else metadata.VARIOUS


def _track(entry: dict, position: int) -> dict:
    duration = entry.get("duration")
    return {
        "youtube_id": entry["id"],
        "position": position,
        "title": entry.get("track") or entry.get("title") or entry["id"],
        "artist": artist_name(entry.get("channel") or entry.get("uploader")),
        "duration_seconds": int(duration) if duration else None,
    }


def _cover_url(meta: dict) -> str:
    """
    the largest picture. For albums yt-dlp adds an address without a
    signature, which YouTube answers with a 404
    """
    sized = [
        t
        for t in meta.get("thumbnails") or []
        if t.get("width") and ("/s_p/" not in t["url"] or "?" in t["url"])
    ]
    best = max(sized, key=lambda t: t["width"], default={})
    return best.get("url") or meta.get("thumbnail") or ""


def _read(link: MusicLink) -> dict:
    """the listing of a link, LookupError if YouTube doesn't give one"""
    request = {
        "skip_download": True,
        # not True: that leaves the redirect of a browse link unread
        "extract_flat": "in_playlist",
        "playlistend": MAX_TRACKS + 1,
    }
    meta, error = YtWrap(request, AppConfig().config).extract(link.url)
    if not meta:
        raise LookupError(error or "not found on YouTube")

    if link.kind == "song":
        entries = [meta]
    else:
        entries = [e for e in meta.get("entries") or [] if e.get("id")]
    seen: dict[str, dict] = {}
    for position, entry in enumerate(entries, start=1):
        seen.setdefault(entry["id"], _track(entry, position))
    tracks = list(seen.values())
    if not tracks:
        raise LookupError("there are no songs in it")
    if len(tracks) > MAX_TRACKS:
        raise LookupError(f"it has more than {MAX_TRACKS} songs")

    title = meta.get("track") or meta.get("title") or link.source_id
    if link.kind == "album":
        title = title.removeprefix("Album - ")
    artist = "" if link.kind == "playlist" else _main_artist(tracks)
    return {
        # a browse link leads to the playlist of the album
        "source_id": meta.get("id") or link.source_id,
        "kind": link.kind,
        "title": title,
        "artist": artist,
        "cover_url": _cover_url(meta),
        "tracks": tracks,
    }


def read_link(link: MusicLink) -> dict:
    """the listing of a link, kept for 10 minutes"""
    redis = RedisArchivist()
    key = f"music:preview:{link.source_id}"
    listing = redis.get_message_dict(key)
    if not listing:
        listing = _read(link)
        redis.set_message(key, listing, expire=CACHE_SECONDS)
    return listing


def record_of(youtube_ids: list[str]) -> dict[str, MusicTrack]:
    """
    youtube_id -> the last download of each song that was downloaded, from
    any album
    """
    rows = (
        MusicTrack.objects.filter(
            youtube_id__in=youtube_ids, downloaded_at__isnull=False
        )
        .select_related("album")
        .order_by("downloaded_at")
    )
    return {row.youtube_id: row for row in rows}


def _is_new(track: dict) -> bool:
    """never downloaded, and not in the library from elsewhere"""
    return not track["downloaded_at"] and not track["in_library"]


def preview(url: str, ask_library: bool = True) -> dict:
    """what a link is, and which of its songs are there already"""
    try:
        listing = read_link(parse_link(url))
    except (LookupError, ConnectionError) as err:
        raise MusicError(str(err)) from err
    had = record_of([t["youtube_id"] for t in listing["tracks"]])
    owned = look_up(listing, ask_library)
    tracks = [
        {
            **track,
            "in_library": track["youtube_id"] in owned["songs"],
            "downloaded_at": getattr(
                had.get(track["youtube_id"]), "downloaded_at", None
            ),
            "landed_at": getattr(
                had.get(track["youtube_id"]), "landed_at", None
            ),
        }
        for track in listing["tracks"]
    ]
    album = MusicAlbum.objects.filter(source_id=listing["source_id"]).first()
    return {
        **listing,
        "tracks": tracks,
        "year": album.year if album else None,
        "edits": metadata.edits_dict(album),
        "library_albums": owned["albums"],
        "library_error": owned["error"],
        "new_count": sum(map(_is_new, tracks)),
        "album_id": album.pk if album else None,
        "in_progress": bool(album and album.status not in SETTLED),
    }


def choose(
    found: dict, again: bool = False, songs: list[str] | None = None
) -> list[dict]:
    """the songs of a preview to download"""
    if songs is None:
        return [t for t in found["tracks"] if again or _is_new(t)]
    wanted = [t for t in found["tracks"] if t["youtube_id"] in songs]
    if len(wanted) != len(set(songs)):
        raise MusicError("YouTube lists other songs now, look it up again")
    return wanted


def queue_download(album: MusicAlbum, created_by: str) -> Job:
    """one job downloads the songs of an album that are still wanted"""
    job, _ = enqueue(
        JOB,
        str(album.pk),
        target_title=str(album),
        priority=Priority.HIGH,
        created_by=created_by,
    )
    return job


def add(
    url: str,
    again: bool = False,
    songs: list[str] | None = None,
    edits: dict | None = None,
    finished: dict | None = None,
    created_by: str = CreatedBy.USER,
) -> MusicAlbum:
    """
    download an album, a playlist or a song
    songs that were downloaded before, or that the library has, are left out,
    unless again
    songs: exactly these youtube ids, as a person saw them in the preview.
    Without it the library is asked again, and may answer differently
    edits: metadata to use instead of YouTube's; None keeps what was changed
    the last time
    finished: the metadata is, where utunes files it, see metadata.choice;
    not kept from the last time
    """
    found = preview(url, ask_library=songs is None)
    wanted = choose(found, again, songs)
    if not wanted:
        raise MusicError(
            "you have all of it already; choose to download it again"
        )

    fields = {
        key: found[key] for key in ("kind", "title", "artist", "cover_url")
    }
    fields["track_total"] = found["tracks"][-1]["position"]
    with transaction.atomic():
        album, created = MusicAlbum.objects.select_for_update().get_or_create(
            source_id=found["source_id"], defaults=fields
        )
        if not created:
            if album.status not in SETTLED:
                raise MusicError(
                    f"{album} is on its way already, see the list of music"
                )
            for key, value in fields.items():
                setattr(album, key, value)
            restart(album)
        for track in wanted:
            MusicTrack.objects.update_or_create(
                album=album,
                youtube_id=track["youtube_id"],
                defaults={
                    "position": track["position"],
                    "title": track["title"],
                    "artist": track["artist"],
                    "duration_seconds": track["duration_seconds"],
                    "status": TrackStatus.WANTED,
                    "message": "",
                    "file_name": "",
                },
            )
        if edits is not None:
            listed = [track["youtube_id"] for track in found["tracks"]]
            metadata.store_edits(album, edits, listed)
        metadata.store_choice(album, finished)
    queue_download(album, created_by)
    return album


def restart(album: MusicAlbum) -> None:
    """begin a new handoff: utunes must not take it for the last one"""
    album.status = AlbumStatus.DOWNLOADING
    album.message = ""
    album.token = new_token()
    album.batch_id = None
    album.landed_at = None
    album.forget_approval()
    album.save()
