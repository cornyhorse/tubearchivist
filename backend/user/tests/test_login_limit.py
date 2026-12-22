"""failed logins are limited per client and user"""

import pytest
from common.src.ta_redis import RedisArchivist
from django.contrib.auth import authenticate
from django.test import Client
from user.models import Account
from user.src import login_limit

pytestmark = [pytest.mark.django_db, pytest.mark.usefixtures("limits")]
LOGIN = "/api/user/login/"


def clear_counters():
    """as if the window had passed"""
    redis = RedisArchivist()
    for key in redis.list_keys("login:failed"):
        redis.del_message(key)


@pytest.fixture(name="limits")
def fixture_limits(monkeypatch):
    """low limits, an account and no counters"""
    clear_counters()
    monkeypatch.setattr(login_limit, "MAX_PER_USER", 2)
    monkeypatch.setattr(login_limit, "MAX_PER_ADDRESS", 4)
    Account.objects.create_superuser("root", "right-password")
    yield
    clear_counters()


def login(password, username="root", address="192.0.2.1"):
    """status of one login through the api"""
    data = {"username": username, "password": password}
    response = Client().post(LOGIN, data, HTTP_X_REAL_IP=address)
    return response.status_code


def test_blocked_after_too_many_failures():
    assert [login("wrong") for _ in range(3)] == [400, 400, 429]

    # the right password doesn't help either, other clients are unaffected
    assert login("right-password") == 429
    assert login("right-password", username="ROOT") == 429
    assert login("right-password", address="192.0.2.2") == 204


def test_success_clears_the_count():
    assert [login("wrong"), login("right-password")] == [400, 204]
    assert [login("wrong"), login("right-password")] == [400, 204]


def test_many_names_from_one_address():
    codes = [login("wrong", username=f"user{i}") for i in range(5)]
    assert codes == [400, 400, 400, 400, 429]


def test_counters_expire():
    login("wrong")
    redis = RedisArchivist()
    keys = redis.list_keys("login:failed")
    assert len(keys) == 2
    for key in keys:
        ttl = redis.conn.ttl(redis.NAME_SPACE + key)
        assert 0 < ttl <= login_limit.WINDOW_SEC


def test_django_admin_login_is_limited_too():
    def admin_login(password):
        data = {"username": "root", "password": password}
        return Client().post("/admin/login/", data).status_code

    assert [admin_login("wrong") for _ in range(2)] == [200, 200]
    assert admin_login("right-password") == 200  # the form again, no redirect
    clear_counters()
    assert admin_login("right-password") == 302


def test_logins_without_a_request_are_not_counted():
    assert authenticate(username="root", password="wrong") is None
    assert not RedisArchivist().list_keys("login:failed")
