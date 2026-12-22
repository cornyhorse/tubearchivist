"""
functionality:
- write tags into the mp4 of an archived video without risking the file

mutagen edits in place: a new tag that doesn't fit moves the rest of the
file and rewrites the chunk offsets, so a write that dies on the way (a
network share going away) leaves a file that no longer plays. Here a copy
next to the original is tagged, flushed and checked, then renamed over the
original: until that rename the original is not touched.

The rename gives the archive a new inode, the Emby library still has a
hardlink to the old one. That link is replaced right away, so a bulk run
doesn't keep two copies of everything on disk. If that doesn't work (a sync
is running, the process dies) the next Emby write sees that size and mtime
of the link and its source differ and links again.
"""

import json
import os
import shutil
import struct
import time
from pathlib import Path
from typing import BinaryIO, Iterator

from mutagen.mp4 import MP4

TA_TAG = "----:com.tubearchivist:ta"
# dot files are ignored by the filesystem scanner
TEMP_PREFIX = ".ta-embed-"
# a temp file not written to for this long was left by a crash
TEMP_STALE = 60 * 60
# free space needed on top of the size of the video
SPACE_MARGIN = 100 * 1024 * 1024

# atoms on the way from moov to the chunk offset tables
_CONTAINERS = (b"trak", b"mdia", b"minf", b"stbl")
_OFFSET_TABLES = {b"stco": "I", b"co64": "Q"}

# embedded values that change with every refresh: not worth a rewrite of
# the whole file, they are written along with the next real change
_VOLATILE = {
    "channel_last_refresh",
    "channel_subs",
    "comment_last_refresh",
    "comment_likecount",
    "last_refresh",
    "media_size",
    "playlist_last_refresh",
    "stats",
    "subtitle_last_refresh",
    "url",
    "version",
    "vid_last_refresh",
}


class DamagedMp4(ValueError):
    """the file is not a complete mp4"""


def _walk(
    file: BinaryIO, start: int, end: int
) -> Iterator[tuple[bytes, int, int]]:
    """atoms from start to end as kind, payload start, end"""
    while start < end:
        file.seek(start)
        header = file.read(min(16, end - start)).ljust(16, b"\x00")
        size, kind = struct.unpack(">I4s", header[:8])
        header_size = 8
        if size == 1:
            size = struct.unpack(">Q", header[8:])[0]
            header_size = 16
        elif size == 0:
            # up to the end
            size = end - start

        if size < header_size or start + size > end:
            raise DamagedMp4(f"atom {kind!r} at {start} has a wrong size")

        yield kind, start + header_size, start + size
        start += size


def _chunk_offsets(file: BinaryIO, start: int, end: int) -> Iterator[int]:
    """chunk offsets of all tracks in the moov payload from start to end"""
    for kind, payload, atom_end in _walk(file, start, end):
        if kind in _CONTAINERS:
            yield from _chunk_offsets(file, payload, atom_end)
        elif kind in _OFFSET_TABLES:
            file.seek(payload)
            table = file.read(atom_end - payload)
            try:
                count = struct.unpack(">I", table[4:8])[0]
                yield from struct.unpack_from(
                    f">{count}{_OFFSET_TABLES[kind]}", table, 8
                )
            except struct.error as err:
                raise DamagedMp4(f"broken chunk offsets: {err}") from err


def read_layout(path: str) -> tuple[list[int], list[tuple[int, int]]]:
    """
    payload size of every mdat, and every chunk as mdat index and position
    in that mdat: what must stay the same when only tags change;
    DamagedMp4 if the atoms don't add up or a chunk is outside of mdat
    """
    with open(path, "rb") as file:
        end = file.seek(0, os.SEEK_END)
        moovs, mdats = [], []
        for kind, payload, atom_end in _walk(file, 0, end):
            if kind == b"moov":
                moovs.append((payload, atom_end))
            elif kind == b"mdat":
                mdats.append((payload, atom_end))

        if len(moovs) != 1 or not mdats:
            raise DamagedMp4("moov or mdat missing")

        chunks = []
        for offset in _chunk_offsets(file, *moovs[0]):
            for idx, (mdat_start, mdat_end) in enumerate(mdats):
                if mdat_start <= offset < mdat_end:
                    chunks.append((idx, offset - mdat_start))
                    break
            else:
                raise DamagedMp4(f"chunk at {offset} is outside of mdat")

    return [atom_end - start for start, atom_end in mdats], chunks


def _without_volatile(value):
    """decoded json without the values that change with every refresh"""
    if isinstance(value, dict):
        return {
            k: _without_volatile(v)
            for k, v in value.items()
            if k not in _VOLATILE
        }
    if isinstance(value, list):
        return [_without_volatile(i) for i in value]
    return value


def _comparable(key: str, values: list | None) -> list | None:
    """tag values without mutagen's types, which differ after reading"""
    if values is None:
        return None
    plain = [bytes(i) if isinstance(i, bytes) else i for i in values]
    if key != TA_TAG:
        return plain
    try:
        return [_without_volatile(json.loads(i)) for i in plain]
    except ValueError:
        return plain


def has_tags(path: str, tags: dict) -> bool:
    """the file already has these tags"""
    stored = MP4(path)
    return all(
        _comparable(key, stored.get(key)) == _comparable(key, value)
        for key, value in tags.items()
    )


def _identity(path: str | Path) -> tuple[int, int]:
    """size and mtime, a CIFS mount has no reliable inode numbers"""
    stat = os.stat(path)
    return stat.st_size, stat.st_mtime_ns


def _create_temp(path: str) -> None:
    """create the temp file, raises if another process is writing it"""
    os.close(os.open(path, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644))


def _clear_stale(temp: str) -> None:
    """remove the temp file of a run that died"""
    try:
        age = time.time() - os.stat(temp).st_mtime
    except FileNotFoundError:
        return

    if age > TEMP_STALE:
        print(f"{temp}: remove leftover of an interrupted write")
        os.remove(temp)


def _write_copy(path: str, temp: str, tags: dict) -> None:
    """copy path to temp with the new tags, on disk when this returns"""
    layout = read_layout(path)
    shutil.copyfile(path, temp)
    video = MP4(temp)
    for key, value in tags.items():
        video[key] = value
    video.save()

    with open(temp, "rb+") as file:
        os.fsync(file.fileno())

    _take_over_stat(path, temp)
    if read_layout(temp) != layout:
        raise DamagedMp4("media data changed while writing the tags")


def _take_over_stat(path: str, temp: str) -> None:
    """
    owner and mode of path, but never its mtime: with padding the size can
    stay the same, and the Emby writer tells an outdated hardlink by size
    and mtime
    """
    old, new = os.stat(path), os.stat(temp)
    if (old.st_uid, old.st_gid) != (new.st_uid, new.st_gid):
        os.chown(temp, old.st_uid, old.st_gid)
    os.chmod(temp, old.st_mode & 0o777)
    if new.st_mtime_ns == old.st_mtime_ns:
        later = old.st_mtime_ns + 1_000_000_000
        os.utime(temp, ns=(later, later))


def _check_space(path: str) -> None:
    """there is room for a second copy of path next to it"""
    free = shutil.disk_usage(os.path.dirname(path)).free
    if free < os.path.getsize(path) + SPACE_MARGIN:
        raise OSError(f"not enough free space for a copy of {path}")


def write_tags(path: str, tags: dict) -> bool:
    """
    set tags of the mp4 at path, False if it already has them; raises and
    leaves the file as it was on any problem
    """
    folder, name = os.path.split(path)
    temp = os.path.join(folder, f"{TEMP_PREFIX}{name}")
    _clear_stale(temp)
    before = _identity(path)
    if has_tags(path, tags):
        return False

    _check_space(path)
    _create_temp(temp)
    try:
        _write_copy(path, temp, tags)
        if _identity(path) != before:
            raise OSError(f"{path} was changed or replaced meanwhile")
        os.replace(temp, path)
    except BaseException:
        _remove_temp(temp)
        raise

    try:
        _relink_emby(path, before)
    except Exception as err:  # pylint: disable=broad-except
        print(f"{name}: Emby link is updated with the next sync: {err}")
    return True


def _remove_temp(temp: str) -> None:
    """clean up, without hiding the error that led here"""
    try:
        os.remove(temp)
    except OSError as err:
        print(f"{temp}: failed to remove: {err}")


def _relink_emby(path: str, before: tuple[int, int]) -> None:
    """
    point the Emby hardlinks of path to its new file; only names the Emby
    writer recorded as links of path that still are the replaced file.
    The manifest gets the new size and mtime: the writer would find them
    with the source, but not if the video is deleted before the next sync.
    """
    # pylint: disable=import-outside-toplevel
    from emby.src.sync import paths_from_env
    from emby.src.writer import Manifest, atomic_link, link_identity
    from jobs.src.locks import emby_lock

    paths = paths_from_env()
    if not paths:
        return

    source = Path(path)
    with emby_lock():
        manifest = Manifest(paths.output_root, dry_run=True)
        changed = False
        for relpath, entry in manifest.files.items():
            if entry["kind"] != "link" or entry.get("source") != str(source):
                continue
            link = paths.output_root / relpath
            if (
                link.is_file()
                and not link.is_symlink()
                and _identity(link) == before
            ):
                atomic_link(source, link)
                entry.update(link_identity(source.stat()))
                changed = True
        if changed:
            manifest.save()
