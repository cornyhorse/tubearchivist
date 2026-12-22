"""
Functionality:
- repeat a small function in a thread while a block of code runs: the
  heartbeat of a job, the renewal of a lock
"""

import threading
import traceback
from collections.abc import Callable
from contextlib import contextmanager

from django.db import connection


@contextmanager
def repeat(func: Callable[[], object], seconds: float):
    """call func every so many seconds until the block ends"""
    ended = threading.Event()

    def loop() -> None:
        while not ended.wait(seconds):
            try:
                func()
            except Exception:  # pylint: disable=broad-exception-caught
                # the next round may work again
                traceback.print_exc()
            finally:
                # a thread has a database connection of its own
                connection.close()

    thread = threading.Thread(target=loop, daemon=True)
    thread.start()
    try:
        yield
    finally:
        ended.set()
        thread.join()
