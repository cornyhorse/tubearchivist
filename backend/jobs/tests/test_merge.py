"""what a repeat request does to the params of a waiting job"""

import pytest
from jobs.models import Job, JobStatus
from jobs.src.engine import _set_waiting, enqueue
from jobs.src.merge import merge_checks, merge_reindex, requests_of

FULL = {"entries": [{"type": "channel", "url": "UC1"}]}


@pytest.mark.parametrize(
    "old, new, expected",
    [
        (True, None, True),
        (None, True, True),
        (True, False, True),
        (False, None, None),
        (None, False, None),
        (False, False, False),
    ],
)
def test_download_now_is_kept(old, new, expected):
    merged = merge_checks({"download_now": old}, {"download_now": new})
    assert merged == {"download_now": expected}


def test_same_scan_joins_its_options():
    merged = merge_checks(
        {"newest_n": 5, "subscribe": True}, {"newest_n": 5, "numbering": "x"}
    )
    assert merged == {
        "newest_n": 5,
        "subscribe": True,
        "numbering": "x",
        "download_now": None,
    }


def test_other_scans_are_kept_whole():
    daily = {"download_now": None}
    newest = {"newest_n": 5, "download_now": True}
    merged = merge_checks(merge_checks(FULL, daily), newest)
    assert requests_of(merged) == [FULL, daily, newest]

    # a repeat of one of them joins that one, whichever side it is on
    assert merge_checks(merged, daily) == merged
    assert requests_of(merge_checks(daily, merged)) == [daily, FULL, newest]


def test_no_rule_differs_from_the_stored_rules():
    merged = merge_checks({"rule": None}, {"vid_type": None})
    assert requests_of(merged) == [{"rule": None}, {"vid_type": None}]


@pytest.mark.parametrize(
    "old, new, expected",
    [
        ({}, {"populate": False}, True),
        ({"populate": False}, {"populate": True}, True),
        ({"populate": False}, {"populate": False}, False),
    ],
)
def test_reindex_keeps_the_daily_selection(old, new, expected):
    assert merge_reindex(old, new)["populate"] is expected


@pytest.mark.django_db
def test_engine_merges_by_type():
    """on a repeat request and when a running job goes back to waiting"""
    first, _ = enqueue("reindex", params={"populate": True}, dispatch=False)
    enqueue("reindex", params={"populate": False}, dispatch=False)
    first.refresh_from_db()
    assert first.params == {"populate": True}

    Job.objects.filter(pk=first.pk).update(status=JobStatus.RUNNING)
    second, _ = enqueue("reindex", params={"populate": False}, dispatch=False)
    first.refresh_from_db()
    assert not _set_waiting(first, JobStatus.QUEUED)
    second.refresh_from_db()
    assert second.params == {"populate": True}
