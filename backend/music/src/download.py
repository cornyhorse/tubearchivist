"""
Functionality:
- download the audio of the songs of an album, as YouTube has it (AAC, not
  encoded again), tagged and with a cover
- collect them in the handoff folder, hidden from utunes until complete
"""

import os
import re
import shutil
from pathlib import Path

import yt_dlp
from appsettings.src.config import AppConfig
from common.src.env_settings import EnvironmentSettings
from common.src.helper import rand_sleep
from django.db import transaction
from django.utils import timezone
from download.src.yt_dlp_base import YtWrap
from music.models import AlbumStatus, MusicAlbum, MusicTrack, TrackStatus
from music.src.lookup import artist_name
from music.src.metadata import effective
from music.src.settings import MusicSettings
from music.src.tags import (
    album_art,
    change_tags,
    check_length,
    fetch_cover,
    read_tags,
    write_tags,
)
from mutagen import MutagenError

COVER_NAME = "cover.jpg"
# characters that a Windows share or utunes refuses, and control characters
UNSAFE = re.compile(r'[<>:"/\\|?*\x00-\x1f\x7f]')
NAME_BYTES = 120


def safe_name(text: str) -> str:
    """text as part of a file name on any share"""
    text = " ".join(UNSAFE.sub("_", text).split())
    text = text.encode()[:NAME_BYTES].decode(errors="ignore")
    return text.strip(" .") or "untitled"


def folder_name(album: MusicAlbum) -> str:
    """folder of a complete album, the token keeps it apart from others"""
    return f"{safe_name(str(album))} [{album.token}]"


def work_folder(config: MusicSettings, album: MusicAlbum) -> Path:
    """where the songs gather; utunes doesn't look into dot folders"""
    return config.handoff(f".{album.token}")


def check_folder(config: MusicSettings) -> None:
    """FileNotFoundError if the handoff folder is away, e.g. not mounted"""
    # an empty one would be the current directory
    if not config.folder or not Path(config.folder).is_dir():
        raise FileNotFoundError(
            f"the handoff folder {config.folder} is not there"
        )


def remove_copies(config: MusicSettings, album: MusicAlbum) -> None:
    """
    delete TA's own copies of an album; only the two folders that carry the
    token of this handoff. OSError if they can't be deleted, also when the
    share is away: the copies would come back with it
    """
    check_folder(config)
    for folder in (
        work_folder(config, album),
        config.handoff(folder_name(album)),
    ):
        if folder.is_dir():
            shutil.rmtree(folder)


class AlbumDownloader:
    """download the songs of an album that are still wanted"""

    def __init__(self, album: MusicAlbum, config: MusicSettings, task):
        self.album = album
        self.settings = config
        self.task = task
        self.config = AppConfig().config
        self.folder = work_folder(config, album)
        self.cache = Path(EnvironmentSettings.CACHE_DIR) / "download"
        self._info: dict = {}
        self._message = ""

    def run(self) -> None:
        """
        download each wanted song; one that fails doesn't stop the others
        ConnectionError and DownloadCancelled pass, what is done stays done
        """
        check_folder(self.settings)
        shown = self.settings.handoff(folder_name(self.album))
        if shown.is_dir() and not self.folder.exists():
            # complete() was cut off: the songs are all there
            os.replace(shown, self.folder)
        self.folder.mkdir(exist_ok=True)
        self._own(self.folder)
        self._forget_lost()
        wanted = list(
            self.album.tracks.filter(
                status__in=[TrackStatus.WANTED, TrackStatus.FAILED]
            )
        )
        for count, track in enumerate(wanted, start=1):
            if self.task.is_stopped():
                raise yt_dlp.utils.DownloadCancelled("stopped")
            if count > 1:
                rand_sleep(self.config)
            self._message = f"Song {count} of {len(wanted)}: {track.title}"
            self.task.send_progress(
                [self._message], progress=(count - 1) / len(wanted)
            )
            self._download(track)

    def _forget_lost(self) -> None:
        """songs whose file is gone from the folder are wanted again"""
        for track in self.album.tracks.filter(status=TrackStatus.DOWNLOADED):
            if not (self.folder / track.file_name).is_file():
                track.status = TrackStatus.WANTED
                track.save(update_fields=["status"])

    def _hook(self, response: dict) -> None:
        """progress of yt-dlp, also ends a stopped job"""
        if self.task.is_stopped():
            raise yt_dlp.utils.DownloadCancelled("stopped")
        self._info = response["info_dict"]
        self.task.send_progress(
            [self._message, response.get("_percent_str", "").strip()]
        )

    def _request(self, target: Path) -> dict:
        request = {
            # only AAC, it goes into the m4a as it is
            "format": "bestaudio[ext=m4a]",
            "outtmpl": str(target).replace("%", "%%"),
            "progress_hooks": [self._hook],
            "noprogress": True,
            "continuedl": True,
            "noplaylist": True,
            "color": "no_color",
        }
        if limit := self.config["downloads"]["limit_speed"]:
            request["ratelimit"] = limit * 1024
        return request

    def _download(self, track: MusicTrack) -> None:
        """one song, from YouTube to the handoff folder"""
        target = self.cache / f"music-{track.youtube_id}.m4a"
        url = f"https://www.youtube.com/watch?v={track.youtube_id}"
        self._info = {}
        success, error = YtWrap(self._request(target), self.config).download(
            url
        )
        if not success:
            self._failed(track, str(error))
            return
        try:
            check_length(target, self._info.get("duration"))
            self._keep(track, target)
        except (ValueError, MutagenError) as err:
            self._failed(track, str(err))
        finally:
            target.unlink(missing_ok=True)

    @staticmethod
    def _failed(track: MusicTrack, error: str) -> None:
        track.status = TrackStatus.FAILED
        track.message = error
        track.save(update_fields=["status", "message"])

    def _tags(self, track: MusicTrack) -> dict:
        """what YouTube Music says about the song"""
        info = self._info
        album = self.album
        is_album = album.kind == "album"
        title = info.get("track") or info.get("title") or track.title
        artists = [
            name
            for name in info.get("artists") or [artist_name(track.artist)]
            if name
        ]
        name = album.title if is_album else (info.get("album") or "")
        if is_album:
            album_artist = album.artist
        else:
            album_artist = artists[0] if artists else ""
        # a single is an album of one song; for the others YouTube doesn't
        # say which number they have
        single = not is_album and bool(name) and name == title
        return {
            "title": title,
            "artists": artists,
            "album": name,
            "album_artist": album_artist,
            # one year for all, or utunes makes several folders
            "year": album.year if is_album else info.get("release_year"),
            "track": track.position if is_album else int(single),
            "total": album.track_total if is_album else int(single),
        }

    def _cover(self) -> bytes | None:
        """cover of the album, fetched once; else of the song"""
        if self.album.kind != "album":
            return fetch_cover(
                album_art(self._info) or self._info.get("thumbnail")
            )
        path = self.folder / COVER_NAME
        if not path.exists():
            cover = fetch_cover(self.album.cover_url)
            if not cover:
                return None
            path.write_bytes(cover)
            self._own(path)
        return path.read_bytes()

    def _keep(self, track: MusicTrack, source: Path) -> None:
        """tag the song and put it in the handoff folder"""
        album = self.album
        if album.kind != "playlist":
            self._complete_album()
        tags = self._tags(track)
        write_tags(source, track.youtube_id, tags, self._cover())
        # the id finds the song again in utunes, the library names it anew.
        # Without a track number the name can't begin with one: utunes would
        # take it from there ("99 Luftballons"). What a person changed is
        # written at the end, the name stays as it is
        name = safe_name(tags["title"])
        if tags["track"]:
            name = f"{tags['track']:02} {name} [{track.youtube_id}].m4a"
        else:
            name = f"[{track.youtube_id}] {name}.m4a"
        partial = self.folder / f".{name}.part"
        shutil.copyfile(source, partial)
        self._own(partial)
        os.replace(partial, self.folder / name)
        track.title = tags["title"]
        track.artist = "; ".join(tags["artists"])
        track.tags = tags
        track.file_name = name
        track.status = TrackStatus.DOWNLOADED
        track.message = ""
        track.downloaded_at = timezone.now()
        # not where it landed before: a restore may just have added that
        track.save(
            update_fields=[
                "title",
                "artist",
                "tags",
                "file_name",
                "status",
                "message",
                "downloaded_at",
            ]
        )

    def _complete_album(self) -> None:
        """what the listing didn't say, from the first song: same for all"""
        album, info = self.album, self._info
        album.year = album.year or info.get("release_year")
        album.artist = album.artist or (info.get("artists") or [""])[0]
        if not (self.folder / COVER_NAME).exists():
            # better than the one in the listing, whose address expires
            album.cover_url = album_art(info) or album.cover_url
        album.save(update_fields=["year", "artist", "cover_url"])

    @staticmethod
    def _own(path: Path) -> None:
        uid, gid = EnvironmentSettings.HOST_UID, EnvironmentSettings.HOST_GID
        if uid and gid:
            os.chown(path, uid, gid)


def keep_tags(album: MusicAlbum, folder: Path) -> None:
    """
    read what YouTube says of songs that were downloaded before TA kept it.
    Commit this before the files are changed: after that they don't tell
    """
    songs = album.tracks.filter(status=TrackStatus.DOWNLOADED, tags={})
    for track in songs:
        path = folder / track.file_name
        if not path.is_file():
            continue
        try:
            tags = read_tags(path)
        except MutagenError as err:
            raise OSError(f"{track.title}: {err}") from err
        songs.filter(pk=track.pk).update(tags=tags)


def apply_edits(album: MusicAlbum, folder: Path) -> None:
    """write what a person changed into the songs; safe to repeat"""
    for track in album.tracks.filter(status=TrackStatus.DOWNLOADED):
        path = folder / track.file_name
        if not path.is_file():
            continue
        try:
            change_tags(path, effective(album, track))
        except MutagenError as err:
            raise OSError(f"{track.title}: {err}") from err


def finished_folder(album: MusicAlbum, config: MusicSettings) -> Path:
    """where the songs are before the hand-over"""
    folder = work_folder(config, album)
    if folder.is_dir():
        return folder
    # it was stopped after the rename, or utunes gave the songs back
    return config.handoff(folder_name(album))


def complete(album: MusicAlbum, config: MusicSettings) -> None:
    """
    show the finished folder to utunes; safe to repeat. A change of the
    metadata comes before this or is refused, never in between
    """
    keep_tags(album, finished_folder(album, config))
    with transaction.atomic():
        now = MusicAlbum.objects.select_for_update().get(pk=album.pk)
        album.edits = now.edits
        folder = finished_folder(album, config)
        # before utunes can see it
        apply_edits(album, folder)
        show(album, config, folder)


def show(album: MusicAlbum, config: MusicSettings, folder: Path) -> None:
    """give the folder the name that utunes is told"""
    target = config.handoff(folder_name(album))
    if not folder.is_dir():
        raise FileNotFoundError("the downloaded songs are gone")
    os.replace(folder, target)
    album.status = AlbumStatus.READY
    album.message = ""
    try:
        album.forget_approval()
        album.save(
            update_fields=[
                "status",
                "message",
                "token",
                "batch_id",
                "approval",
                "approval_note",
                "approval_details",
            ]
        )
    except Exception:
        # the record keeps the old token, so the folder has to as well
        os.replace(target, folder)
        raise
