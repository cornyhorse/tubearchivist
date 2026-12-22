"""
Functionality:
- slow down password guessing, for the API login and the Django admin
- failed logins are counted per client address, and per address and user
"""

from hashlib import sha256

from common.src.ta_redis import RedisBase
from django.contrib.auth.signals import user_logged_in, user_login_failed
from django.core.exceptions import PermissionDenied
from django.dispatch import receiver

WINDOW_SEC = 15 * 60
# behind a reverse proxy everyone shares one address
MAX_PER_USER = 10
MAX_PER_ADDRESS = 50


class LoginLimit(RedisBase):
    """failed logins of one client in the current window"""

    def __init__(self, request, username: str):
        super().__init__()
        meta = request.META
        # nginx always sets X-Real-IP, nothing else reaches the backend
        address = meta.get("HTTP_X_REAL_IP") or meta.get("REMOTE_ADDR", "")
        base = f"{self.NAME_SPACE}login:failed:{address}"
        name = sha256(username.casefold().encode()).hexdigest()[:32]
        self.limits = {
            f"{base}:user:{name}": MAX_PER_USER,
            f"{base}:all": MAX_PER_ADDRESS,
        }

    def blocked(self) -> bool:
        """too many failures, don't even check the password"""
        counts = self.conn.mget(list(self.limits))
        return any(
            int(count or 0) >= limit
            for count, limit in zip(counts, self.limits.values())
        )

    def add_failure(self) -> None:
        """count one, the window starts with the first"""
        # one transaction, a counter must never lose its expiry
        with self.conn.pipeline() as pipe:
            for key in self.limits:
                pipe.set(key, 0, ex=WINDOW_SEC, nx=True)
                pipe.incr(key)
            pipe.execute()

    def reset(self) -> None:
        """a correct password clears the user's own count"""
        self.conn.delete(next(iter(self.limits)))


class LoginLimitBackend:
    """first authentication backend: refuses while the client is blocked"""

    def authenticate(self, request, username=None, password=None):
        """never signs anyone in, PermissionDenied stops the other backends"""
        del password
        if request and username and LoginLimit(request, username).blocked():
            raise PermissionDenied

        return None


@receiver(user_login_failed, dispatch_uid="login_limit_failed")
def _count_failure(credentials, request=None, **_kwargs):
    if request and credentials.get("username"):
        LoginLimit(request, credentials["username"]).add_failure()


@receiver(user_logged_in, dispatch_uid="login_limit_reset")
def _reset(request, user, **_kwargs):
    LoginLimit(request, user.get_username()).reset()
