"""Failed-login limiter. Counts failures per (email, client IP) and per
client IP inside a sliding window; once either is over its limit, logins
from that client answer 429 with Retry-After until the oldest failure ages
out. A success clears that email's counter for the client.

Keyed on email + IP, not email alone, so someone guessing at an operator's
address can't lock the real operator out from their own network.

ponytail: in-process memory. Right for the single-instance deploy
(render.yaml numInstances: 1). Move to Redis (INCR + EXPIRE) when there is
more than one API instance."""

import threading
import time
from collections import defaultdict, deque

from app.config import get_settings

PER_IP_MULTIPLIER = 6  # one shared IP (office, campus) may hold several users


class LoginRateLimiter:
    def __init__(self, *, max_attempts: int, window_seconds: float, monotonic=time.monotonic):
        self.max_attempts = max_attempts
        self.window = window_seconds
        self._now = monotonic
        self._lock = threading.Lock()
        self._failures: dict[str, deque[float]] = defaultdict(deque)

    def _prune(self, key: str, now: float) -> deque[float]:
        q = self._failures[key]
        while q and now - q[0] >= self.window:
            q.popleft()
        if not q:
            self._failures.pop(key, None)
        return q

    def retry_after(self, email: str, ip: str) -> int | None:
        """Seconds until this client may try again, or None if allowed now."""
        now = self._now()
        limits = ((f"e:{email.lower()}|{ip}", self.max_attempts), (f"i:{ip}", self.max_attempts * PER_IP_MULTIPLIER))
        wait = 0.0
        with self._lock:
            for key, limit in limits:
                q = self._prune(key, now)
                if len(q) >= limit:
                    wait = max(wait, self.window - (now - q[-limit]))
        return max(1, int(wait + 0.999)) if wait > 0 else None

    def record_failure(self, email: str, ip: str) -> None:
        now = self._now()
        with self._lock:
            self._failures[f"e:{email.lower()}|{ip}"].append(now)
            self._failures[f"i:{ip}"].append(now)

    def record_success(self, email: str, ip: str) -> None:
        with self._lock:
            self._failures.pop(f"e:{email.lower()}|{ip}", None)

    def reset(self) -> None:
        with self._lock:
            self._failures.clear()


_limiter: LoginRateLimiter | None = None


def get_login_limiter() -> LoginRateLimiter:
    global _limiter
    if _limiter is None:
        s = get_settings()
        _limiter = LoginRateLimiter(max_attempts=s.login_max_attempts, window_seconds=s.login_window_seconds)
    return _limiter


class SlidingWindowLimiter:
    """Generic in-process limiter: at most `limit` hits per key per window.
    Same ponytail as the login limiter (single instance; Redis when scaled)."""

    def __init__(self, *, limit: int, window_seconds: float, monotonic=time.monotonic):
        self.limit = limit
        self.window = window_seconds
        self._now = monotonic
        self._lock = threading.Lock()
        self._hits: dict[str, deque[float]] = defaultdict(deque)

    def blocked(self, key: str) -> int | None:
        """Seconds to wait if `key` is already at its limit, without
        recording a hit."""
        now = self._now()
        with self._lock:
            q = self._hits.get(key)
            if not q:
                return None
            while q and now - q[0] >= self.window:
                q.popleft()
            if len(q) >= self.limit:
                return max(1, int(self.window - (now - q[0]) + 0.999))
        return None

    def hit(self, key: str) -> int | None:
        """Record a hit. Returns seconds to wait if over the limit (the hit
        is then not counted), else None."""
        now = self._now()
        with self._lock:
            q = self._hits[key]
            while q and now - q[0] >= self.window:
                q.popleft()
            if len(q) >= self.limit:
                return max(1, int(self.window - (now - q[0]) + 0.999))
            q.append(now)
            if len(self._hits) > 10_000:
                for k in [k for k, v in self._hits.items() if not v]:
                    self._hits.pop(k, None)
        return None

    def reset(self) -> None:
        with self._lock:
            self._hits.clear()


DEVICE_FAILURES_PER_WINDOW = 10
DEVICE_FAILURE_WINDOW_SECONDS = 300.0

_device_requests: SlidingWindowLimiter | None = None
_device_failures: SlidingWindowLimiter | None = None


def get_device_request_limiter() -> SlidingWindowLimiter:
    global _device_requests
    if _device_requests is None:
        _device_requests = SlidingWindowLimiter(limit=get_settings().device_requests_per_minute, window_seconds=60.0)
    return _device_requests


def get_device_failure_limiter() -> SlidingWindowLimiter:
    """Wrong device secrets per (device id, IP): stops online guessing of a
    device secret."""
    global _device_failures
    if _device_failures is None:
        _device_failures = SlidingWindowLimiter(
            limit=DEVICE_FAILURES_PER_WINDOW, window_seconds=DEVICE_FAILURE_WINDOW_SECONDS
        )
    return _device_failures
