"""covers"""

import io
from types import SimpleNamespace

import pytest
import requests
from PIL import Image

from music.src import tags


def picture(size=(1600, 900)) -> bytes:
    """a PNG"""
    output = io.BytesIO()
    Image.new("RGBA", size, "red").save(output, format="PNG")
    return output.getvalue()


def serve(monkeypatch, data: bytes, status: int = 200, asked=None):
    """answer requests.get with data"""

    class Response:
        """as much as fetch_cover needs"""

        status_code = status
        raw = SimpleNamespace(
            read=lambda amount, decode_content: data[:amount]
        )

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return None

        def raise_for_status(self):
            """for errors"""
            if status >= 400:
                raise requests.HTTPError()

    def get(url, **_kwargs):
        if asked is not None:
            asked.append(url)
        return Response()

    monkeypatch.setattr(tags.requests, "get", get)


def test_cover_is_square(monkeypatch):
    serve(monkeypatch, picture((3000, 2000)))
    cover = tags.fetch_cover("https://i.ytimg.com/x.jpg")
    with Image.open(io.BytesIO(cover)) as image:
        assert (image.format, image.size) == ("JPEG", (1200, 1200))


def test_album_art(monkeypatch):
    """the square one of the song, asked for in full size"""
    art = "https://yt3.googleusercontent.com/abc=w544-h544-l90-rj"
    info = {
        "thumbnails": [
            {"url": "https://yt3.googleusercontent.com/abc=w226-h226-l90-rj"},
            {"url": art},
            {"url": "https://i.ytimg.com/vi/x/maxresdefault.jpg"},
        ]
    }
    assert tags.album_art(info) == art
    assert tags.album_art({}) == ""
    asked = []
    serve(monkeypatch, picture(), asked=asked)
    assert tags.fetch_cover(art)
    assert asked == [art.replace("544", "1200")]


@pytest.mark.parametrize(
    "url",
    [None, "", "http://i.ytimg.com/x", "https://evil.example/x.ytimg.com"],
)
def test_only_from_youtube(monkeypatch, url):
    serve(monkeypatch, picture())
    assert tags.fetch_cover(url) is None


@pytest.mark.parametrize(
    "data,status",
    [(b"no picture", 200), (b"", 404), (picture(), 302), (b"x" * 99, 200)],
)
def test_no_cover(monkeypatch, data, status):
    monkeypatch.setattr(tags, "COVER_BYTES", 98 if len(data) == 99 else 10**7)
    serve(monkeypatch, data, status)
    assert tags.fetch_cover("https://i.ytimg.com/x") is None
