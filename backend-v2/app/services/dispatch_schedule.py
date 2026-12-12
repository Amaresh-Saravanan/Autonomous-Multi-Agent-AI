"""When the alert dispatcher next has database work to do.

The dispatcher used to query Postgres every `alert_dispatch_interval_seconds`
(5s) whether or not anything was due. On a scale-to-zero database (Neon's
free tier suspends after 5 idle minutes) that kept compute awake around the
clock and used up the monthly compute hours in about two weeks.

Every code path that creates due work (a published alert's email/webhook
deliveries, an approval held for its undo window, a retry, a manual
re-queue) calls `request(at)`. The dispatcher only opens a database session
when the earliest requested time has passed, plus one start-up pass and a
rare safety sweep. After each pass it asks the database for the next
pending due time, so work persisted before a restart is never lost.

ponytail: the hint is process-local. That matches the deployment today
(one instance; API, agent worker and dispatcher share a process, see
render.yaml `numInstances: 1`). If writers ever run in another process,
move the hint into Redis (a single ZADD per write, one ZRANGE per tick)."""

import threading
from datetime import datetime

from app import clock


class DispatchSchedule:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._next_due: datetime | None = None

    def request(self, at: datetime | None) -> None:
        """Ask for a dispatcher pass at `at` (or earlier). None is ignored."""
        if at is None:
            return
        at = clock.aware(at)
        with self._lock:
            if self._next_due is None or at < self._next_due:
                self._next_due = at

    def take_if_due(self, now: datetime) -> bool:
        """True (and clears the hint) once the earliest requested time has passed."""
        with self._lock:
            if self._next_due is not None and self._next_due <= now:
                self._next_due = None
                return True
            return False

    @property
    def next_due(self) -> datetime | None:
        with self._lock:
            return self._next_due

    def reset(self) -> None:
        with self._lock:
            self._next_due = None


_schedule = DispatchSchedule()


def get_dispatch_schedule() -> DispatchSchedule:
    return _schedule
