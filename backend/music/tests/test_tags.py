"""covers"""

import io
from types import SimpleNamespace

import pytest
import requests
from music.src import tags
from PIL import Image


def picture(size=(1600, 900)) -> bytes:
    """a PNG"""
    output = io.BytesIO()
    Image.new("RGBA", size, "red").save(output, format="PNG")
    return output.getvalue()


def serve(monkeypatch, data: bytes, status: int = 200):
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

    monkeypatch.setattr(tags.requests, "get", lambda url, **kwargs: Response())


def test_cover_is_square(monkeypatch):
    serve(monkeypatch, picture((3000, 2000)))
    cover = tags.fetch_cover("https://i.ytimg.com/x.jpg")
    with Image.open(io.BytesIO(cover)) as image:
        assert (image.format, image.size) == ("JPEG", (1200, 1200))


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
