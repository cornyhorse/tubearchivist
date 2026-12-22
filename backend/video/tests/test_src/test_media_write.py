"""test writing tags into an mp4 without risking the original"""

import os
import shutil
import struct
import time
from pathlib import Path
from types import SimpleNamespace
from unittest import mock

import pytest
from common.src.env_settings import EnvironmentSettings
from emby.src.writer import MANIFEST_NAME, DesiredFile, EmbyWriter
from jobs.src.locks import emby_lock
from mutagen.mp4 import MP4
from video.src import media_write
from video.src.media_write import DamagedMp4, read_layout, write_tags
from video.tests.conftest import box, tiny_mp4

CHUNKS = (b"first chunk", b"second", b"third one")
# larger than the padding mutagen leaves, so the media data has to move
TAGS = {"\xa9nam": ["Title"], "desc": ["d" * 5000]}


def read(path) -> bytes:
    """content of path"""
    return Path(path).read_bytes()


def read_chunks(path, wide=False) -> list[bytes]:
    """media data a player finds through the chunk offsets"""
    data = read(path)
    kind, number = (b"co64", "Q") if wide else (b"stco", "I")
    table = data.index(kind) + 8
    count = struct.unpack_from(">I", data, table)[0]
    offsets = struct.unpack_from(f">{count}{number}", data, table + 4)
    return [
        data[offset : offset + len(chunk)]
        for offset, chunk in zip(offsets, CHUNKS)
    ]


@pytest.fixture(name="path")
def fixture_path(tmp_path):
    """small mp4 with real chunk offsets, last changed a while ago"""
    path = tiny_mp4(tmp_path / "media" / "UC1" / "vid.mp4", CHUNKS)
    os.utime(path, (1700000000, 1700000000))
    return path


def assert_only(path):
    """no temp file left next to path"""
    assert os.listdir(os.path.dirname(path)) == [os.path.basename(path)]


@pytest.mark.parametrize("wide", [False, True])
def test_write(tmp_path, wide):
    path = tiny_mp4(tmp_path / "vid.mp4", CHUNKS, wide=wide)
    os.chmod(path, 0o640)
    before = read(path)

    assert write_tags(path, TAGS) is True

    assert MP4(path)["desc"] == TAGS["desc"]
    assert read(path).index(b"first chunk") != before.index(b"first chunk")
    assert read_chunks(path, wide) == list(CHUNKS)
    assert os.stat(path).st_mode & 0o777 == 0o640
    assert_only(path)


def test_same_tags_are_not_written(path):
    write_tags(path, TAGS)
    before = os.stat(path)

    assert write_tags(path, TAGS) is False

    after = os.stat(path)
    assert (after.st_ino, after.st_mtime_ns) == (
        before.st_ino,
        before.st_mtime_ns,
    )


@pytest.mark.parametrize(
    "stored,new,same",
    [
        (b'{"a": 1, "stats": 1}', b'{"stats": 2, "a": 1}', True),
        (b'{"v": [{"last_refresh": 1}]}', b'{"v": [{}]}', True),
        (b'{"a": 1}', b'{"a": 2}', False),
        (b"not json", b'{"a": 2}', False),
    ],
)
def test_refresh_only_values_are_not_written(path, stored, new, same):
    write_tags(path, {media_write.TA_TAG: [stored]})

    assert write_tags(path, {media_write.TA_TAG: [new]}) is not same


def test_mtime_differs_with_same_size(path):
    """size and mtime are how the Emby writer notices the new file"""
    old = os.stat(path)
    temp = path + ".new"
    shutil.copyfile(path, temp)
    os.utime(temp, ns=(old.st_mtime_ns, old.st_mtime_ns))

    media_write._take_over_stat(path, temp)  # pylint: disable=W0212

    assert os.stat(temp).st_mtime_ns != old.st_mtime_ns


def test_keeps_owner(path):
    with (
        mock.patch.object(media_write.os, "chown") as chown,
        mock.patch.object(media_write.os, "stat") as stat,
        mock.patch.object(media_write.os, "chmod"),
    ):
        stat.side_effect = [
            SimpleNamespace(st_uid=1, st_gid=2, st_mode=0, st_mtime_ns=1),
            SimpleNamespace(st_uid=0, st_gid=0, st_mode=0, st_mtime_ns=2),
        ]
        media_write._take_over_stat(path, "temp")  # pylint: disable=W0212

    chown.assert_called_once_with("temp", 1, 2)


def test_write_dies_half_way(path):
    """mutagen starts to move the data, then the share goes away"""
    before = read(path)
    written = []

    def die(self, *args, **kwargs):
        # pylint: disable=unused-argument
        with open(self.filename, "rb+") as file:
            file.write(b"\x00" * 40)
        written.append(self.filename)
        raise OSError("connection lost")

    with mock.patch.object(MP4, "save", die):
        with pytest.raises(OSError, match="connection lost"):
            write_tags(path, TAGS)

    assert written and written != [path]
    assert read(path) == before
    assert_only(path)


def test_wrong_result_is_not_used(path):
    """tags written but the media data lost its last bytes"""
    before = read(path)
    save = MP4.save

    def truncate(self, *args, **kwargs):
        save(self, *args, **kwargs)
        os.truncate(self.filename, os.path.getsize(self.filename) - 4)

    with mock.patch.object(MP4, "save", truncate):
        with pytest.raises(DamagedMp4):
            write_tags(path, TAGS)

    assert read(path) == before
    assert_only(path)


def test_changed_media_data_is_not_used(path):
    """a valid mp4, but with other media data than the original"""
    before = read(path)
    save = MP4.save

    def add_data(self, *args, **kwargs):
        save(self, *args, **kwargs)
        with open(self.filename, "ab") as file:
            file.write(box(b"mdat", b"more"))

    with mock.patch.object(MP4, "save", add_data):
        with pytest.raises(DamagedMp4, match="media data changed"):
            write_tags(path, TAGS)

    assert read(path) == before
    assert_only(path)


def test_wrong_offsets_are_not_used(path):
    """a complete file whose chunk offsets weren't moved along"""
    before = read(path)

    with mock.patch(
        "mutagen.mp4.MP4Tags._MP4Tags__update_offsets", lambda *args: None
    ):
        with pytest.raises(DamagedMp4):
            write_tags(path, TAGS)

    assert read(path) == before
    assert_only(path)


def test_changed_meanwhile(path):
    """another process replaced the original during the copy"""
    fsync = os.fsync

    def replace(number):
        fsync(number)
        Path(path).write_bytes(b"a new download")

    with mock.patch.object(media_write.os, "fsync", replace):
        with pytest.raises(OSError, match="changed or replaced"):
            write_tags(path, TAGS)

    assert read(path) == b"a new download"
    assert_only(path)


def test_no_space(path):
    before = read(path)
    with mock.patch.object(media_write.shutil, "disk_usage") as usage:
        usage.return_value = SimpleNamespace(free=len(before))
        with pytest.raises(OSError, match="not enough free space"):
            write_tags(path, TAGS)

    assert read(path) == before
    assert_only(path)


def test_leftover_of_crash(path):
    """is removed by the next run, one still being written is not"""
    temp = Path(path).parent / ".ta-embed-vid.mp4"
    temp.write_bytes(b"half")

    with pytest.raises(FileExistsError):
        write_tags(path, TAGS)
    assert temp.read_bytes() == b"half"

    old = time.time() - media_write.TEMP_STALE - 10
    os.utime(temp, (old, old))
    assert write_tags(path, TAGS) is True
    assert_only(path)


def test_failed_clean_up_keeps_first_error(path):
    with (
        mock.patch.object(MP4, "save", side_effect=OSError("first")),
        mock.patch.object(media_write.os, "remove", side_effect=OSError("x")),
    ):
        with pytest.raises(OSError, match="first"):
            write_tags(path, TAGS)


def _mp4(offset_table=b"", tail=b"", mdat=b"data") -> bytes:
    moov = box(
        b"moov",
        box(b"mvhd", b"\x00" * 100)
        + box(
            b"trak",
            box(b"mdia", box(b"minf", box(b"stbl", offset_table))),
        ),
    )
    return box(b"ftyp", b"isom") + moov + box(b"mdat", mdat) + tail


@pytest.mark.parametrize(
    "content",
    [
        box(b"ftyp", b"isom") + box(b"mdat", b"data"),
        _mp4()[:-2],
        _mp4(tail=b"\x00\x00\x00\x04junk"),
        _mp4(tail=b"abc"),
        _mp4(offset_table=box(b"stco", struct.pack(">III", 0, 1, 7))),
        _mp4(offset_table=box(b"stco", struct.pack(">II", 0, 9))),
    ],
    ids=[
        "no moov",
        "truncated",
        "size too small",
        "junk at the end",
        "chunk outside",
        "short offset table",
    ],
)
def test_damaged_file_is_not_touched(tmp_path, content):
    path = tmp_path / "vid.mp4"
    path.write_bytes(content)

    with pytest.raises(Exception):
        write_tags(str(path), TAGS)
    with pytest.raises(DamagedMp4):
        read_layout(str(path))

    assert path.read_bytes() == content
    assert_only(str(path))


def test_layout_of_long_atoms(tmp_path):
    """64 bit size, and a last atom that goes up to the end"""
    start = _mp4()[: -len(box(b"mdat", b"data"))]
    path = tmp_path / "vid.mp4"
    path.write_bytes(
        start
        + struct.pack(">I4sQ", 1, b"mdat", 16 + 5)
        + b"large"
        + struct.pack(">I4s", 0, b"mdat")
        + b"to the end"
    )

    assert read_layout(str(path)) == ([5, 10], [])


@pytest.fixture(name="library")
def fixture_library(path, tmp_path, monkeypatch):
    """Emby library with two links of the video and one of another"""
    media, emby = tmp_path / "media", tmp_path / "emby"
    monkeypatch.setattr(EnvironmentSettings, "MEDIA_DIR", str(media))
    monkeypatch.setattr(EnvironmentSettings, "EMBY_ROOT", str(emby))
    other = media / "UC1" / "other.mp4"
    other.write_bytes(b"other")
    desired = [
        DesiredFile("Show/one.mp4", "link", "a", "media", Path(path)),
        DesiredFile("List/two.mp4", "link", "b", "media", Path(path)),
        DesiredFile("Show/other.mp4", "link", "c", "media", other),
        DesiredFile("Show/one.nfo", "data", "a", "nfo", data=b"nfo"),
    ]

    def sync(gone=None):
        wanted = [i for i in desired if not gone or i.source != Path(gone)]
        return EmbyWriter(emby, media_root=media).sync(wanted, None)

    sync()
    other_before = os.stat(emby / "Show/other.mp4").st_ino
    yield SimpleNamespace(root=emby, sync=sync)
    assert os.stat(emby / "Show/other.mp4").st_ino == other_before


def test_emby_links_follow(path, library):
    """no second copy stays on disk, the next sync finds nothing to do"""
    write_tags(path, TAGS)

    for link in ("Show/one.mp4", "List/two.mp4"):
        assert os.path.samefile(library.root / link, path)
    report = library.sync()
    assert not report.changed and not report.conflicts


def test_video_deleted_before_the_next_sync(path, library):
    """its new links are known, so they are removed with it"""
    write_tags(path, TAGS)
    os.remove(path)

    report = library.sync(gone=path)

    assert not report.conflicts
    assert not (library.root / "Show/one.mp4").exists()
    assert not (library.root / "List/two.mp4").exists()


def test_emby_link_not_ours_is_kept(path, library):
    """only a name that still is the old file is replaced"""
    link = library.root / "Show/one.mp4"
    link.unlink()
    link.write_bytes(b"put there by someone")

    write_tags(path, TAGS)

    assert link.read_bytes() == b"put there by someone"


def test_video_without_links_leaves_the_manifest(path, library):
    """nothing to record, so it isn't rewritten"""
    for link in ("Show/one.mp4", "List/two.mp4"):
        (library.root / link).unlink()
    manifest = library.root / MANIFEST_NAME
    before = os.stat(manifest).st_mtime_ns

    assert write_tags(path, TAGS) is True
    assert os.stat(manifest).st_mtime_ns == before


def test_emby_busy(path, library, redis):
    """tags are written, the next sync replaces the links"""
    del redis
    with emby_lock():
        assert write_tags(path, TAGS) is True

    assert not os.path.samefile(library.root / "Show/one.mp4", path)
    report = library.sync()
    assert sorted(report.updated) == ["List/two.mp4", "Show/one.mp4"]
    assert os.path.samefile(library.root / "Show/one.mp4", path)
