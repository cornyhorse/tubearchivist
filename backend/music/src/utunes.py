"""
Functionality:
- talk to the utunes JSON API: test, find, start, prepare and read batches,
  and ask what the library has
- have finished metadata approved, if the token may do that
- never lands anything: that is for a person, in utunes
"""

import time

import requests
from music.src.settings import MusicSettings

TIMEOUT = 20
# batches looked through to find one that was started before
RECENT_BATCHES = 200
# tracks per answer, the most utunes gives
PAGE = 1000
NEEDED = {
    "list_ingest_batches",
    "get_ingest_batch",
    "ingest_folder",
    "prepare_ingest_batch",
}
# only for finished metadata, everything else works without it
APPROVE = "approve_ingest_batch"


class UtunesError(Exception):
    """utunes could not be reached or refused, the message is safe to show"""

    def __init__(
        self, message: str, status: int = 0, details: dict | None = None
    ):
        super().__init__(message)
        self.status = status
        # what the refusal is about, for a program
        self.details = details or {}


class UtunesDown(UtunesError):
    """no connection: the next call fails as well"""


class UtunesSlow(UtunesError):
    """no answer in time, maybe only for this batch"""

    MESSAGE = "utunes didn't answer in time"


class UtunesRefused(UtunesError):
    """utunes says no to this request, asking again doesn't help"""


class UtunesNotFound(UtunesRefused):
    """utunes doesn't have it"""


class UtunesForbidden(UtunesError):
    """the token may not do this"""


REFUSED = {
    400: UtunesRefused,
    403: UtunesForbidden,
    404: UtunesNotFound,
    409: UtunesRefused,
}


class UtunesClient:
    """the operations TA needs"""

    def __init__(self, config: MusicSettings):
        self.config = config

    def _request(
        self,
        method: str,
        path: str,
        body: dict | None = None,
        timeout: float = TIMEOUT,
    ):
        try:
            response = requests.request(
                method,
                f"{self.config.url}/api/v1/{path}",
                headers={"Authorization": f"Bearer {self.config.token}"},
                json=body,
                timeout=timeout,
                # a redirect would take the token along to another address
                allow_redirects=False,
            )
        except requests.ConnectionError as err:
            reason = err.__class__.__name__
            raise UtunesDown(f"can't reach utunes: {reason}") from err
        except requests.Timeout as err:
            raise UtunesSlow(UtunesSlow.MESSAGE) from err
        except requests.RequestException as err:
            reason = err.__class__.__name__
            raise UtunesError(f"no answer from utunes: {reason}") from err
        try:
            answer = response.json()
        except requests.exceptions.JSONDecodeError as err:
            raise UtunesError(
                f"utunes gave no usable answer (HTTP {response.status_code})"
            ) from err
        if not isinstance(answer, dict):
            answer = {}
        if not answer.get("ok"):
            status = response.status_code
            raise REFUSED.get(status, UtunesError)(
                f"utunes: {answer.get('error') or f'HTTP {status}'}",
                status,
                answer.get("details"),
            )
        return answer

    def _call(self, operation: str, **arguments):
        return self._request("POST", f"{operation}/", arguments)["result"]

    def test(self) -> dict:
        """version of utunes; UtunesError if the token can't do the work"""
        answer = self._request("GET", "")
        names = {i.get("name") for i in answer.get("operations") or []}
        if not NEEDED <= names:
            raise UtunesError(
                "utunes: this token can't bring in music. It needs the scope "
                "music:ingest from an administrator, and Ingest has to be on"
            )
        return {
            "version": answer.get("version"),
            "can_approve": APPROVE in names,
        }

    def libraries(self) -> list[dict]:
        """the music libraries, id and name"""
        return self._call("list_libraries")

    def genres(self, library_id: str) -> list[str]:
        """names of the genres of a library"""
        found = self._call("list_genres", library_id=library_id)
        return [genre["name"] for genre in found]

    def library(self, filters: dict, end: float) -> list[dict] | None:
        """
        items of the music library, from utunes' copy of it; None if it has
        no copy yet. end: the time.monotonic() to give up at
        """
        items: list[dict] = []
        while (left := end - time.monotonic()) > 0:
            question = {
                "filter": {"kind": "music", **filters},
                "start": len(items),
                "limit": PAGE,
            }
            page = self._request("POST", "query_metadata/", question, left)[
                "result"
            ]
            if not page["store"]["last_full_at"]:
                return None
            items += page["items"]
            if not page["items"] or len(items) >= page["total"]:
                return items
        raise UtunesSlow(UtunesSlow.MESSAGE)

    def find_batch(self, token: str) -> dict | None:
        """the batch of a handoff, if utunes has it"""
        batches = self._call(
            "list_ingest_batches", limit=RECENT_BATCHES, include_discarded=True
        )
        for batch in batches:
            if token in (batch.get("note") or ""):
                return batch
        return None

    def start_batch(self, path: str, note: str) -> dict:
        """utunes copies the folder and scans it, in the background"""
        return self._call("ingest_folder", path=path, note=note)

    def prepare(self, batch_id: int) -> None:
        """write the tags, keep the audio as it is, in the background"""
        self._call("prepare_ingest_batch", batch_id=batch_id, format="keep")

    def batch(self, batch_id: int) -> dict:
        """a batch with all of its tracks"""
        batch = self._call("get_ingest_batch", batch_id=batch_id, limit=PAGE)
        tracks = batch.get("track_list") or []
        while len(tracks) < batch.get("tracks_total", 0):
            more = self._call(
                "get_ingest_batch",
                batch_id=batch_id,
                limit=PAGE,
                offset=len(tracks),
            ).get("track_list")
            if not more:
                break
            tracks += more
        return batch

    def approve(self, batch_id: int, **request) -> dict:
        """
        set the tags of songs and approve them, all or nothing; safe to
        repeat. This doesn't land them
        """
        return self._call(APPROVE, batch_id=batch_id, **request)
