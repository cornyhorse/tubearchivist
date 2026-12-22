"""work queue engine: merge, lanes, limits, outcomes, actions, recovery"""

import time
from datetime import timedelta

import pytest
from django.utils import timezone
from jobs.models import Job, JobStatus, Lane, Priority
from jobs.src import engine
from jobs.src.background import repeat
from jobs.src.engine import (
    ActionNotAllowed,
    active_jobs,
    apply_action,
    cancel_waiting,
    enqueue,
    ensure_lanes,
    execute,
    pump,
    recover_after_restart,
    release_lane,
)
from jobs.src.registry import SPECS, Defer, JobError, get_spec, register

pytestmark = pytest.mark.django_db


@pytest.fixture(name="handlers")
def fixture_handlers():
    """test job types: t_scan (scan lane), t_dl (download lane)"""
    calls = []
    behaviour = {}

    def handler(ctx):
        calls.append(ctx.job.pk)
        action = behaviour.get(ctx.job.target_id)
        if callable(action):
            return action(ctx)
        return {"ok": ctx.job.target_id}

    register(
        "t_scan",
        "scan",
        "Test scan",
        "channel",
        max_attempts=2,
        stoppable=True,
    )(handler)
    register("t_dl", "download", "Test download", "video")(handler)
    register(
        "t_note", "maintenance", "Notified", legacy_name="thumbnail_check"
    )(handler)
    yield calls, behaviour
    for name in ["t_scan", "t_dl", "t_note"]:
        SPECS.pop(name)


def make(job_type="t_scan", target="a", **kwargs):
    """enqueue without dispatch"""
    job, _ = enqueue(job_type, target, dispatch=False, **kwargs)
    return job


def statuses():
    """{target: status}"""
    return dict(Job.objects.values_list("target_id", "status"))


def test_get_spec_unknown():
    with pytest.raises(KeyError):
        get_spec("nope")


def test_enqueue_merges_waiting(handlers):
    # pylint: disable=unused-argument
    first, merged = enqueue(
        "t_scan", "a", params={"x": 1}, priority=Priority.LOW, dispatch=False
    )
    assert not merged
    again, merged = enqueue(
        "t_scan",
        "a",
        target_title="Channel A",
        params={"y": 2},
        priority=Priority.HIGH,
        dispatch=False,
    )

    assert merged and again.pk == first.pk
    again.refresh_from_db()
    assert again.priority == Priority.HIGH
    assert again.params == {"x": 1, "y": 2}
    assert (again.target_title, again.merged) == ("Channel A", 1)
    assert (again.lane, again.max_attempts) == ("scan", 2)

    # lower priority doesn't lower it, an empty title keeps the old one
    enqueue("t_scan", "a", priority=Priority.LOW, dispatch=False)
    again.refresh_from_db()
    assert (again.priority, again.target_title) == (Priority.HIGH, "Channel A")


def test_enqueue_merge_clears_delay(handlers):
    # pylint: disable=unused-argument
    later = timezone.now() + timedelta(minutes=5)
    job = make(not_before=later)
    make(not_before=later)
    job.refresh_from_db()
    assert job.not_before == later
    make()
    job.refresh_from_db()
    assert job.not_before is None


def test_enqueue_race(handlers, monkeypatch):
    # pylint: disable=unused-argument
    real = engine._merge_or_create
    calls = []
    other = make()

    def racy(key, fields):
        calls.append(key)
        if len(calls) == 1:
            # didn't see the other job yet: the insert collides
            return Job.objects.create(dedupe_key=key, **fields), False
        return real(key, fields)

    monkeypatch.setattr(engine, "_merge_or_create", racy)
    job, merged = enqueue("t_scan", "a", dispatch=False)
    assert merged and job.pk == other.pk and job.merged == 1
    assert Job.objects.count() == 1


def test_enqueue_gives_up(handlers, monkeypatch):
    # pylint: disable=unused-argument
    def always(key, fields):
        raise engine.IntegrityError("duplicate")

    monkeypatch.setattr(engine, "_merge_or_create", always)
    with pytest.raises(RuntimeError):
        enqueue("t_scan", "a", dispatch=False)


def test_pump_concurrency_and_order(
    handlers, no_broker, django_capture_on_commit_callbacks
):
    # pylint: disable=unused-argument
    make(target="low", priority=Priority.LOW)
    make(target="first")
    make(target="second")
    make(target="top", priority=Priority.HIGH)
    make("t_dl", "dl1")

    with django_capture_on_commit_callbacks(execute=True):
        started = pump()

    # scan lane runs 2 at once, the download lane runs alongside
    assert statuses() == {
        "top": "running",
        "first": "running",
        "second": "queued",
        "low": "queued",
        "dl1": "running",
    }
    assert len(started) == 3
    sent = [args[0] for name, args, _ in no_broker if name == "run_job"]
    assert sorted(sent) == sorted(started)
    job = Job.objects.get(target_id="top")
    assert (job.attempts, job.started_at is not None) == (1, True)

    # full lanes start nothing more
    assert pump() == []


def test_pump_paused_lane(handlers):
    # pylint: disable=unused-argument
    engine.ensure_lanes()
    Lane.objects.filter(name="scan").update(paused=True)
    make()
    assert pump() == []
    assert statuses() == {"a": "queued"}


def test_pump_rate_limit(handlers, no_broker):
    engine.ensure_lanes()
    Lane.objects.filter(name="scan").update(
        concurrency=3, min_interval_seconds=30
    )
    make(target="a")
    make(target="b")

    assert len(pump()) == 1
    # the next start waits for the interval, a delayed pump is scheduled
    assert len(pump()) == 0
    assert [i for i in no_broker if i[0] == "jobs_pump"]

    Lane.objects.filter(name="scan").update(
        last_started_at=timezone.now() - timedelta(seconds=31)
    )
    assert len(pump()) == 1


def test_pump_not_before_and_dependency(handlers, no_broker):
    later = timezone.now() + timedelta(minutes=5)
    make(target="later", not_before=later)
    blocker = make("t_dl", "blocker")
    make(target="after", depends_on=blocker)

    started = pump()

    assert started == [blocker.pk]
    assert statuses()["later"] == "queued"
    assert statuses()["after"] == "queued"
    assert any(i[0] == "jobs_pump" for i in no_broker)

    Job.objects.filter(pk=blocker.pk).update(status=JobStatus.DONE)
    pump()
    assert statuses()["after"] == "running"


def test_one_wakeup_at_a_time(handlers, no_broker):
    # pylint: disable=unused-argument
    make(target="later", not_before=timezone.now() + timedelta(seconds=30))

    pump()
    pump()

    wakeups = [i for i in no_broker if i[0] == "jobs_pump"]
    assert len(wakeups) == 1
    # an earlier due time still gets its own wake-up
    make(target="sooner", not_before=timezone.now() + timedelta(seconds=5))
    pump()
    assert len([i for i in no_broker if i[0] == "jobs_pump"]) == 2


def test_schedule_next_pump_nothing_due(handlers, no_broker):
    # pylint: disable=unused-argument
    pump()
    assert not [i for i in no_broker if i[0] == "jobs_pump"]


def test_pump_cancels_orphans_and_lost(handlers):
    # pylint: disable=unused-argument
    blocker = make("t_dl", "blocker")
    blocker.status = JobStatus.FAILED
    blocker.save()
    make(target="after", depends_on=blocker)
    silent = timezone.now() - timedelta(hours=2)
    stale = make(target="stale")
    Job.objects.filter(pk=stale.pk).update(
        status=JobStatus.RUNNING, heartbeat_at=silent, attempts=2
    )
    again = make(target="again")
    Job.objects.filter(pk=again.pk).update(
        status=JobStatus.RUNNING, heartbeat_at=silent, attempts=1
    )
    stopping = make(target="stopping")
    Job.objects.filter(pk=stopping.pk).update(
        status=JobStatus.RUNNING, heartbeat_at=silent, stop_requested=True
    )

    pump()

    after = Job.objects.get(target_id="after")
    assert after.status == JobStatus.CANCELLED
    assert "depended" in after.error
    stale.refresh_from_db()
    assert stale.status == JobStatus.FAILED
    assert "worker lost" in stale.error
    # attempts left: started again
    again.refresh_from_db()
    assert (again.status, again.attempts) == (JobStatus.RUNNING, 2)
    assert "worker lost" in again.error
    stopping.refresh_from_db()
    assert stopping.status == JobStatus.CANCELLED


def claim(job):
    """mark running as the pump would"""
    job.status = JobStatus.RUNNING
    job.attempts += 1
    job.started_at = timezone.now()
    job.save()
    return job


def test_execute_done(handlers, no_broker):
    # pylint: disable=unused-argument
    calls, _ = handlers
    job = claim(make())

    assert execute(job.pk) == JobStatus.DONE

    job.refresh_from_db()
    assert calls == [job.pk]
    assert (job.result, job.error) == ({"ok": "a"}, None)
    assert job.finished_at is not None


def test_execute_skips_unclaimed(handlers):
    calls, _ = handlers
    job = make()
    assert execute(job.pk) is None
    assert execute(9999) is None
    assert not calls


def test_execute_failure_retries_then_fails(handlers, capsys):
    _, behaviour = handlers

    def boom(ctx):
        raise RuntimeError("network down")

    behaviour["a"] = boom
    job = claim(make())

    assert execute(job.pk) == JobStatus.QUEUED
    job.refresh_from_db()
    assert job.error == "network down"
    assert job.not_before > timezone.now()
    assert "Traceback" in capsys.readouterr().err

    claim(job)
    assert execute(job.pk) == JobStatus.FAILED
    job.refresh_from_db()
    assert (job.status, job.attempts) == (JobStatus.FAILED, 2)


def test_execute_job_error_no_traceback(handlers, capsys):
    _, behaviour = handlers

    def fail(ctx):
        raise JobError("not found")

    behaviour["v"] = fail
    job = claim(make("t_dl", "v"))

    assert execute(job.pk) == JobStatus.FAILED
    assert "Traceback" not in capsys.readouterr().err
    job.refresh_from_db()
    assert job.error == "not found"


def test_execute_failure_message_fallback(handlers):
    _, behaviour = handlers

    def fail(ctx):
        raise JobError()

    behaviour["v"] = fail
    job = claim(make("t_dl", "v"))
    execute(job.pk)
    job.refresh_from_db()
    assert job.error == "JobError"


def test_execute_defer(handlers):
    _, behaviour = handlers

    def wait(ctx):
        raise Defer(120, "waiting for downloads")

    behaviour["a"] = wait
    job = claim(make())

    assert execute(job.pk) == JobStatus.QUEUED
    job.refresh_from_db()
    assert (job.status, job.attempts) == (JobStatus.QUEUED, 0)
    assert job.progress == {"message": "waiting for downloads"}
    assert job.not_before > timezone.now() + timedelta(seconds=100)


def test_execute_stopped(handlers):
    _, behaviour = handlers

    def stopped(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            stop_requested=True, stop_to=JobStatus.CANCELLED
        )
        assert ctx.is_stopped()
        return {"partial": True}

    behaviour["a"] = stopped
    job = claim(make())

    assert execute(job.pk) == JobStatus.CANCELLED
    job.refresh_from_db()
    assert (job.error, job.result) == ("stopped", {"partial": True})


def test_execute_retry_merges_into_waiting(handlers):
    _, behaviour = handlers

    def fail(ctx):
        raise JobError("flaky")

    behaviour["a"] = fail
    job = claim(make())
    make()

    assert execute(job.pk) == JobStatus.CANCELLED


def test_execute_failure_while_stopping_is_final(handlers):
    _, behaviour = handlers

    def stop_and_fail(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(stop_requested=True)
        raise RuntimeError("interrupted")

    behaviour["a"] = stop_and_fail
    job = claim(make())
    assert execute(job.pk) == JobStatus.FAILED


def test_execute_paused(handlers):
    _, behaviour = handlers

    def paused(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            stop_requested=True, stop_to=JobStatus.PAUSED
        )
        assert ctx.is_stopped()

    behaviour["a"] = paused
    job = claim(make())

    assert execute(job.pk) == JobStatus.PAUSED
    job.refresh_from_db()
    assert (job.status, job.started_at, job.stop_requested) == (
        JobStatus.PAUSED,
        None,
        False,
    )


def test_execute_paused_merges_into_waiting(handlers):
    _, behaviour = handlers

    def paused(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            stop_requested=True, stop_to=JobStatus.PAUSED
        )
        assert ctx.is_stopped()

    behaviour["a"] = paused
    job = claim(make(priority=Priority.HIGH))
    waiting = make(priority=Priority.LOW)

    assert execute(job.pk) == JobStatus.CANCELLED
    job.refresh_from_db()
    waiting.refresh_from_db()
    assert job.error == f"merged into job #{waiting.pk}"
    assert (waiting.priority, waiting.merged) == (Priority.HIGH, 1)


def test_execute_notifies(handlers, monkeypatch):
    # pylint: disable=import-outside-toplevel
    from task.src.notify import Notifications

    sent = []
    monkeypatch.setattr(
        Notifications,
        "notify",
        lambda self, title, body: sent.append((self.task_name, title, body)),
    )
    job = claim(make("t_note", None))
    execute(job.pk)

    assert sent == [
        (
            "thumbnail_check",
            "[TA] Check your Thumbnails ended: done",
            "ok: None",
        )
    ]


def test_notify_skips_unfinished(handlers, monkeypatch):
    # pylint: disable=import-outside-toplevel,unused-argument
    from task.src.notify import Notifications

    sent = []
    monkeypatch.setattr(
        Notifications, "notify", lambda *args, **kwargs: sent.append(1)
    )
    job = make("t_note", None)
    engine._notify("thumbnail_check", job)
    assert not sent


@pytest.mark.parametrize(
    "error, result, expected",
    [
        ("boom", None, "boom"),
        (None, {"a": 1, "b": 2}, "a: 1, b: 2"),
        (None, "text", "text"),
        (None, None, "done"),
    ],
)
def test_describe_result(error, result, expected):
    job = Job(status="done", error=error, result=result)
    assert engine.describe_result(job) == expected


def test_recover_after_restart(handlers):
    # pylint: disable=unused-argument
    running = claim(make(target="a"))
    claim(make(target="b"))
    make(target="b")  # a waiting job for b already exists

    assert recover_after_restart() == 1

    running.refresh_from_db()
    assert (running.status, running.attempts) == (JobStatus.QUEUED, 0)
    assert running.restarts == 1
    assert Job.objects.filter(target_id="b", status="cancelled").exists()


def test_job_that_kills_the_container_is_given_up(handlers):
    # pylint: disable=unused-argument
    job = make("t_dl", "v")
    restarts = 0
    while Job.objects.get(pk=job.pk).status == JobStatus.QUEUED:
        job.refresh_from_db()
        claim(job)
        recover_after_restart()
        restarts += 1
        assert restarts < 10

    job.refresh_from_db()
    assert restarts == 3
    assert job.status == JobStatus.FAILED
    assert job.error == "interrupted by 3 restarts"
    assert apply_action(job.pk, "retry").restarts == 0


def test_heartbeat_while_a_quiet_handler_runs(handlers, monkeypatch):
    _, behaviour = handlers
    monkeypatch.setattr(engine, "HEARTBEAT_INTERVAL", 0.01)
    beats = []
    monkeypatch.setattr(engine, "_beat", beats.append)
    behaviour["a"] = lambda ctx: time.sleep(0.1)
    job = claim(make())

    assert execute(job.pk) == JobStatus.DONE

    assert beats and set(beats) == {job.pk}
    count = len(beats)
    time.sleep(0.05)
    assert len(beats) == count


def test_beat():
    job = make("emby_write", None)
    Job.objects.filter(pk=job.pk).update(status=JobStatus.RUNNING)
    engine._beat(job.pk)
    job.refresh_from_db()
    assert job.heartbeat_at > timezone.now() - timedelta(minutes=1)


def test_repeat_survives_an_error(capsys):
    calls = []

    def fail():
        calls.append(1)
        raise RuntimeError("database away")

    with repeat(fail, 0.01):
        time.sleep(0.1)
    assert len(calls) > 1
    assert "database away" in capsys.readouterr().err


def test_execute_ignores_a_message_of_an_older_start(handlers):
    calls, _ = handlers
    job = claim(make())
    assert execute(job.pk, claim=1.5) is None
    assert not calls
    assert execute(job.pk, claim=job.started_at.timestamp()) == "done"


def test_outcome_of_a_job_declared_lost_is_dropped(handlers):
    _, behaviour = handlers

    def lost(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            status=JobStatus.QUEUED, started_at=None
        )

    behaviour["a"] = lost
    job = claim(make())
    assert execute(job.pk) is None
    job.refresh_from_db()
    assert (job.status, job.result) == (JobStatus.QUEUED, None)


def test_stop_nobody_looked_at_changes_nothing(handlers):
    """the work is complete, so the job is done and not cancelled"""
    _, behaviour = handlers

    def busy(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            stop_requested=True, stop_to=JobStatus.PAUSED
        )
        return {"all": True}

    behaviour["a"] = busy
    job = claim(make())
    assert execute(job.pk) == JobStatus.DONE
    job.refresh_from_db()
    assert (job.result, job.error) == ({"all": True}, None)


@pytest.mark.parametrize("to", [JobStatus.CANCELLED, JobStatus.PAUSED])
def test_defer_of_a_stopped_job_stops_it(handlers, to):
    _, behaviour = handlers

    def wait(ctx):
        Job.objects.filter(pk=ctx.job.pk).update(
            stop_requested=True, stop_to=to
        )
        raise Defer(60, "waiting")

    behaviour["a"] = wait
    assert execute(claim(make()).pk) == to


def test_defer_merges_into_waiting(handlers):
    _, behaviour = handlers

    def wait(ctx):
        raise Defer(60, "waiting")

    behaviour["a"] = wait
    job = claim(make())
    make()
    assert execute(job.pk) == JobStatus.CANCELLED


def test_prune_jobs(handlers):
    # pylint: disable=unused-argument
    now = timezone.now()

    def old(target, days, status=JobStatus.DONE, **links):
        job = make(target=target, **links)
        Job.objects.filter(pk=job.pk).update(
            status=status, finished_at=now - timedelta(days=days)
        )
        return job

    old("done", 31)
    old("cancelled", 31, JobStatus.CANCELLED)
    old("recent", 29)
    old("failed", 31, JobStatus.FAILED)
    old("failed long ago", 91, JobStatus.FAILED)
    old("child of deleted", 31, parent=old("deleted parent", 31))
    grandparent = old("grandparent", 60)
    parent = old("parent", 50, parent=grandparent)
    make(target="waiting", parent=parent)
    needed = old("needed", 95, JobStatus.FAILED)
    make(target="dependent", depends_on=needed)

    assert engine.prune_jobs() == 5

    assert set(statuses()) == {
        "recent",
        "failed",
        "grandparent",
        "parent",
        "waiting",
        "needed",
        "dependent",
    }
    assert engine.prune_jobs() == 0


ACTION_CASES = [
    ("queued", "cancel", "cancelled"),
    ("queued", "pause", "paused"),
    ("paused", "resume", "queued"),
    ("paused", "cancel", "cancelled"),
    ("failed", "retry", "queued"),
    ("cancelled", "retry", "queued"),
]


@pytest.mark.parametrize("start, action, end", ACTION_CASES)
def test_actions(handlers, start, action, end):
    # pylint: disable=unused-argument
    job = make()
    Job.objects.filter(pk=job.pk).update(status=start, attempts=1, error="old")
    job = apply_action(job.pk, action)
    assert job.status == end
    if action == "retry":
        assert (job.attempts, job.error) == (0, None)


def test_stop_and_pause_running(handlers):
    # pylint: disable=unused-argument
    job = claim(make())
    job = apply_action(job.pk, "stop")
    assert (job.status, job.stop_requested, job.stop_to) == (
        JobStatus.RUNNING,
        True,
        JobStatus.CANCELLED,
    )
    # stopping already, no more actions
    with pytest.raises(ActionNotAllowed):
        apply_action(job.pk, "pause")

    other = claim(make(target="b"))
    other = apply_action(other.pk, "pause")
    assert other.stop_to == JobStatus.PAUSED


def test_action_not_allowed(handlers):
    # pylint: disable=unused-argument
    job = make()
    Job.objects.filter(pk=job.pk).update(status=JobStatus.DONE)
    with pytest.raises(ActionNotAllowed, match="can't retry a done job"):
        apply_action(job.pk, "retry")
    with pytest.raises(Job.DoesNotExist):
        apply_action(9999, "cancel")


def test_retry_merges_into_waiting(handlers):
    # pylint: disable=unused-argument
    failed = make()
    Job.objects.filter(pk=failed.pk).update(status=JobStatus.FAILED)
    waiting = make()

    assert apply_action(failed.pk, "retry").pk == waiting.pk


def test_move_to_top(handlers):
    # pylint: disable=unused-argument
    make(target="a", priority=Priority.HIGH)
    low = make(target="b", priority=Priority.LOW)
    make("t_dl", "other-lane", priority=500)

    moved = apply_action(low.pk, "move_to_top")
    assert moved.priority == Priority.HIGH + 1

    # already on top: unchanged
    assert apply_action(low.pk, "move_to_top").priority == Priority.HIGH + 1
    alone = make("t_note", None)
    assert apply_action(alone.pk, "move_to_top").priority == Priority.NORMAL


def test_cancel_waiting_and_active_jobs(handlers):
    # pylint: disable=unused-argument
    queued = make("t_dl", "v1")
    running = claim(make("t_dl", "v2"))
    make("t_dl", "v2")  # waiting behind the running one
    done = make("t_dl", "v3")
    Job.objects.filter(pk=done.pk).update(status=JobStatus.DONE)

    found = active_jobs("t_dl", ["v1", "v2", "v3"])
    assert found["v1"].pk == queued.pk
    assert found["v2"].pk == running.pk
    assert "v3" not in found

    assert cancel_waiting("t_dl", ["v1", "v2"]) == 2
    assert Job.objects.get(pk=running.pk).status == JobStatus.RUNNING


def test_execute_without_notify(handlers, monkeypatch):
    # pylint: disable=unused-argument
    sent = []
    monkeypatch.setattr(engine, "_notify", lambda *args: sent.append(args))
    register("t_quiet", "scan", "Quiet", notify=False)(lambda ctx: {})
    try:
        job = claim(make("t_quiet", None))
        execute(job.pk)
    finally:
        SPECS.pop("t_quiet")
    assert not sent


def test_str():
    assert str(Lane(name="scan")) == "scan"
    job = Job(pk=3, type="check_channel", target_id="UC1", status="queued")
    assert str(job) == "#3 check_channel UC1 (queued)"
    assert str(Job(pk=4, type="backup", status="done")) == "#4 backup  (done)"


def test_celery_entry_points(monkeypatch):
    # pylint: disable=import-outside-toplevel
    from jobs import tasks

    cleared = []
    monkeypatch.setattr(tasks, "execute", lambda *args: f"ran {args}")
    monkeypatch.setattr(tasks, "pump", lambda: [1])
    monkeypatch.setattr(tasks, "clear_next_pump", lambda: cleared.append(1))
    assert tasks.run_job.run(5, 1.5) == "ran (5, 1.5)"
    assert tasks.jobs_pump.run() == [1]
    assert cleared == [1]


def order(lane="scan"):
    """targets of waiting jobs, in run order"""
    return list(
        Job.objects.filter(lane=lane, status__in=["queued", "paused"])
        .run_order()
        .values_list("target_id", flat=True)
    )


def test_move_up_down_bottom(handlers):
    # pylint: disable=unused-argument
    a = make(target="a", priority=Priority.HIGH)
    make(target="b")
    c = make(target="c")
    d = make(target="d", priority=Priority.LOW)
    Job.objects.filter(pk=c.pk).update(status=JobStatus.PAUSED)
    assert order() == ["a", "b", "c", "d"]

    apply_action(c.pk, "move_up")
    assert order() == ["a", "c", "b", "d"]
    apply_action(c.pk, "move_up")
    assert order() == ["c", "a", "b", "d"]
    apply_action(c.pk, "move_up")  # already first
    assert order() == ["c", "a", "b", "d"]

    apply_action(a.pk, "move_down")
    assert order() == ["c", "b", "a", "d"]
    apply_action(d.pk, "move_down")  # already last
    assert order() == ["c", "b", "a", "d"]

    apply_action(c.pk, "move_to_bottom")
    assert order() == ["b", "a", "d", "c"]
    alone = make("t_dl", "only")
    assert apply_action(alone.pk, "move_to_bottom").pk == alone.pk


def test_swap_equal_ranks(handlers):
    # pylint: disable=unused-argument
    make(target="x")
    second = make(target="y")
    Job.objects.update(rank=5.0)
    apply_action(second.pk, "move_up")
    assert order() == ["y", "x"]


def test_hold_lane_covers_jobs_added_later(handlers):
    """a new job doesn't start during the hold and doesn't extend it"""
    calls, behaviour = handlers
    ensure_lanes()

    def blocked(ctx):
        raise Defer(3600, "blocked", hold_lane=True)

    behaviour["a"] = blocked
    assert execute(claim(make("t_dl", "a")).pk) == JobStatus.QUEUED
    until = Lane.objects.get(pk="download").held_until

    later = make("t_dl", "later")
    assert pump() == []

    later.refresh_from_db()
    assert later.not_before == until
    assert later.progress == {"message": "blocked"}
    assert len(calls) == 1

    # over
    past = timezone.now() - timedelta(seconds=1)
    Lane.objects.update(held_until=past)
    Job.objects.update(not_before=past)
    assert pump()


def test_shorter_hold_does_not_end_a_longer_one(handlers):
    _, behaviour = handlers
    ensure_lanes()

    def blocked(ctx):
        raise Defer(60, "short", hold_lane=True)

    behaviour["a"] = blocked
    job = claim(make("t_dl", "a"))
    until = timezone.now() + timedelta(hours=1)
    Lane.objects.filter(pk="download").update(
        held_until=until, held_reason="long"
    )
    execute(job.pk)

    lane = Lane.objects.get(pk="download")
    assert (lane.held_until, lane.held_reason) == (until, "long")


def test_release_lane(handlers):
    """held jobs start again, one with a wait of its own keeps it"""
    # pylint: disable=unused-argument
    ensure_lanes()
    release_lane("download")
    until = timezone.now() + timedelta(hours=1)
    Lane.objects.filter(pk="download").update(
        held_until=until, held_reason="blocked"
    )
    held, own = make("t_dl", "held"), make("t_dl", "own")
    paused = make("t_dl", "paused")
    later = until + timedelta(hours=1)
    Job.objects.filter(pk=own.pk).update(not_before=later)
    pump()
    Job.objects.filter(pk=paused.pk).update(status=JobStatus.PAUSED)

    release_lane("download")

    held.refresh_from_db()
    own.refresh_from_db()
    paused.refresh_from_db()
    lane = Lane.objects.get(pk="download")
    assert (held.not_before, held.progress) == (None, None)
    assert (paused.not_before, paused.status) == (None, JobStatus.PAUSED)
    assert own.not_before == later
    assert (lane.held_until, lane.held_reason) == (None, "")
