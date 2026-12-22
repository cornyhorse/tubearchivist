"""
Functionality:
- how the params of a repeat request join those of the waiting job, for the
  job types where "the newer value wins" would lose something
"""

# what a check looks at and what it does with it: two requests that differ
# here are two scans, not one
SCAN_KEYS = [
    "entries",
    "newest_n",
    "vid_type",
    "rule",
    "flat",
    "force",
    "status",
]
ALSO = "also"


def requests_of(params: dict) -> list[dict]:
    """every request a check job answers, the oldest first"""
    first = {k: v for k, v in params.items() if k != ALSO}
    return [first, *params.get(ALSO, [])]


def params_of(requests: list[dict]) -> dict:
    """job params that answer these requests"""
    first, *also = requests
    return {**first, ALSO: also} if also else first


def _scan_of(params: dict) -> dict:
    # a rule of None says "no rule", the others only leave a default
    return {
        k: params[k]
        for k in SCAN_KEYS
        if k in params and (k == "rule" or params[k] is not None)
    }


def _download_now(old: dict, new: dict) -> bool | None:
    """the stronger wish: yes, then up to auto download (None), then no"""
    values = [old.get("download_now"), new.get("download_now")]
    if True in values:
        return True
    return None if None in values else False


def merge_checks(old: dict, new: dict) -> dict:
    """
    requests for the same scan become one, any other scan is kept whole
    under "also" and done after the first by the same job
    """
    requests = requests_of(old)
    for request in requests_of(new):
        twin = next(
            (r for r in requests if _scan_of(r) == _scan_of(request)), None
        )
        if twin is None:
            requests.append(request)
            continue
        download_now = _download_now(twin, request)
        twin.update(request, download_now=download_now)
    return params_of(requests)


def merge_reindex(old: dict, new: dict) -> dict:
    """the daily selection is done if either request asks for it"""
    populate = old.get("populate", True) or new.get("populate", True)
    return {**old, **new, "populate": populate}
