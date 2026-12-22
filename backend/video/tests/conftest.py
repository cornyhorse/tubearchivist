"""shared fixtures for video tests"""

import copy
import struct

import pytest
from appsettings.models import ConfigDocument
from appsettings.src.config import AppConfig
from channel.models import Channel
from common.src.env_settings import EnvironmentSettings
from common.src.ta_redis import RedisArchivist
from common.tests.docs import channel_doc, video_doc
from download.src.thumbnails import ThumbManagerBase
from video.models import Video
from video.src.meta_embed import IndexFromEmbed


@pytest.fixture(name="app_config")
def fixture_app_config(db):
    """stored default app config, returns the config dict"""
    del db
    config = copy.deepcopy(AppConfig.CONFIG_DEFAULTS)
    config["downloads"]["sleep_interval"] = 0
    ConfigDocument.objects.create(key=AppConfig.KEY, value=config)
    return config


def box(kind: bytes, payload: bytes) -> bytes:
    """one mp4 atom"""
    return struct.pack(">I4s", 8 + len(payload), kind) + payload


def tiny_mp4(path, chunks=(b"first chunk", b"second"), wide=False) -> str:
    """
    write a minimal mp4 that mutagen can read and tag: a track whose chunk
    offsets point at chunks in mdat, 64 bit offsets if wide
    """

    def moov(offsets) -> bytes:
        kind, number = (b"co64", "Q") if wide else (b"stco", "I")
        table = struct.pack(
            f">II{len(offsets)}{number}", 0, len(offsets), *offsets
        )
        stbl = box(b"stbl", box(kind, table))
        hdlr = box(b"hdlr", b"\x00" * 8 + b"vide" + b"\x00" * 13)
        trak = box(b"trak", box(b"mdia", hdlr + box(b"minf", stbl)))
        header = b"\x00" * 4 + struct.pack(">IIII", 0, 0, 1000, 0)
        return box(b"moov", box(b"mvhd", header + b"\x00" * 80) + trak)

    ftyp = box(b"ftyp", b"isom\x00\x00\x02\x00isomiso2mp41")
    position = len(ftyp) + len(moov([0] * len(chunks))) + 8
    offsets = []
    for chunk in chunks:
        offsets.append(position)
        position += len(chunk)

    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(ftyp + moov(offsets) + box(b"mdat", b"".join(chunks)))
    return str(path)


def set_config(**downloads) -> dict:
    """update stored downloads config, returns the new config"""
    return AppConfig().update_config({"downloads": downloads})


@pytest.fixture(name="channel")
def fixture_channel(db):
    """saved test channel"""
    del db
    return Channel.objects.create(**Channel.fields_from_doc(channel_doc()))


@pytest.fixture(name="video")
def fixture_video(channel):
    """saved test video"""
    del channel
    return Video.save_doc(video_doc())


@pytest.fixture(name="dirs")
def fixture_dirs(tmp_path, monkeypatch):
    """point media and cache dirs at tmp_path"""
    media = tmp_path / "media"
    cache = tmp_path / "cache"
    media.mkdir()
    cache.mkdir()
    monkeypatch.setattr(EnvironmentSettings, "MEDIA_DIR", str(media))
    monkeypatch.setattr(EnvironmentSettings, "CACHE_DIR", str(cache))
    monkeypatch.setattr(EnvironmentSettings, "HOST_UID", 0)
    monkeypatch.setattr(EnvironmentSettings, "HOST_GID", 0)
    monkeypatch.setattr(IndexFromEmbed, "VIDEOS_BASE", str(media))
    monkeypatch.setattr(IndexFromEmbed, "CACHE_DIR", str(cache))
    monkeypatch.setattr(IndexFromEmbed, "HOST_UID", 0)
    monkeypatch.setattr(IndexFromEmbed, "HOST_GID", 0)
    monkeypatch.setattr(ThumbManagerBase, "CACHE_DIR", str(cache))
    monkeypatch.setattr(ThumbManagerBase, "MEDIA_DIR", str(media))
    monkeypatch.setattr(ThumbManagerBase, "VIDEO_DIR", str(cache / "videos"))
    monkeypatch.setattr(
        ThumbManagerBase, "CHANNEL_DIR", str(cache / "channels")
    )
    monkeypatch.setattr(
        ThumbManagerBase, "PLAYLIST_DIR", str(cache / "playlists")
    )
    return {"media": media, "cache": cache}


@pytest.fixture(name="redis")
def fixture_redis():
    """redis of this test namespace, cleaned before and after"""
    redis_con = RedisArchivist()

    def clean():
        keys = redis_con.conn.keys(redis_con.NAME_SPACE + "*")
        if keys:
            redis_con.conn.delete(*keys)

    clean()
    yield redis_con
    clean()
