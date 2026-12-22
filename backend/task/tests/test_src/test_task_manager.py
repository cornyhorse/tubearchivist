"""task results in redis and task commands"""

import pytest
import task.tasks  # noqa: F401 pylint: disable=unused-import
from common.src.ta_redis import TaskRedis
from task.celery import app as celery_app
from task.src.task_manager import TaskCommand, TaskManager


def test_empty(redis_ns):
    # pylint: disable=unused-argument
    manager = TaskManager()

    assert manager.get_all_results() is False
    assert manager.get_tasks_by_name("download_pending") is False
    assert manager.get_task("nope") == {}
    assert manager.fail_pending() is None


def test_fail_pending(redis_ns):
    # pylint: disable=unused-argument
    manager = TaskManager()
    for task_id, status in [("task-1", "PENDING"), ("task-3", "SUCCESS")]:
        TaskRedis().set_key(task_id, {"status": status, "task_id": task_id})
    assert len(manager.get_all_results()) == 2

    manager.fail_pending()

    assert manager.get_task("task-1")["status"] == "FAILED"
    assert manager.get_task("task-3")["status"] == "SUCCESS"


def test_stop_command(redis_ns, capsys):
    # pylint: disable=unused-argument
    TaskRedis().set_key("task-1", {"status": "PENDING", "task_id": "task-1"})

    TaskCommand().stop("task-1")

    assert TaskManager().get_task("task-1")["command"] == "STOP"
    assert "received STOP signal" in capsys.readouterr().out


def test_start(no_broker):
    message = TaskCommand().start("thumbnail_check")
    with_kwargs = TaskCommand().start("check_reindex", {"data": 1})

    assert message["task_name"] == "thumbnail_check"
    assert message["status"] == "PENDING"
    assert no_broker == [
        ("thumbnail_check", (), {}),
        ("check_reindex", (), {"data": 1}),
    ]
    assert with_kwargs["task_id"] == "fake-2"


def test_kill(monkeypatch):
    revoked = []
    monkeypatch.setattr(
        celery_app.control,
        "revoke",
        lambda task_id, terminate: revoked.append((task_id, terminate)),
    )

    TaskCommand().kill("task-1")

    assert revoked == [("task-1", True)]


@pytest.mark.parametrize("command", ["NOPE"])
def test_invalid_command_rejected(redis_ns, command):
    # pylint: disable=unused-argument
    with pytest.raises(ValueError):
        TaskRedis().set_command("task-1", command)
