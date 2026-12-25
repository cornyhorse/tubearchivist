"""the database connections of requests served through ASGI"""

import asyncio
import threading

from config.asgi import application
from django.db.backends.signals import connection_created


async def _get(path, headers):
    """one GET through the ASGI application, the response status"""
    body = [{"type": "http.request", "body": b"", "more_body": False}]
    sent = []

    async def receive():
        if body:
            return body.pop()

        # the client stays connected while the response is made
        return await asyncio.Event().wait()

    async def send(message):
        sent.append(message)

    scope = {
        "type": "http",
        "method": "GET",
        "path": path,
        "query_string": b"",
        "headers": headers,
    }
    await application(scope, receive, send)
    return sent[0]["status"]


# pylint: disable-next=unused-argument
def test_request_closes_its_connection(db):
    """
    every request runs in a new thread, so a connection it leaves open is
    never used again and they add up until Postgres refuses more
    """
    opened = []

    def remember(sender, connection, **kwargs):
        opened.append((threading.get_ident(), connection.connection))

    headers = [
        (b"host", b"localhost"),
        # looked up in the database, which needs no rows there
        (b"authorization", b"Token unknown"),
    ]
    connection_created.connect(remember)
    try:
        # not async_to_sync: that would run the view in this thread
        status = asyncio.run(_get("/api/music/1/", headers))
    finally:
        connection_created.disconnect(remember)

    assert status == 403
    assert len(opened) == 1
    ident, raw_connection = opened[0]
    assert ident != threading.get_ident()
    assert raw_connection.closed
