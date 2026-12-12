"""Per-source poll status: last run time, count ingested on that run, and
the last error (if any). In-memory and per-process -- consistent with this
app's existing "run one backend process" constraint (see
docs/archive/DEPLOYMENT.md), same as AgentHealthService's health rows are
per-incident DB state but this is cheap, read-mostly operational data with
no correctness requirement, so it doesn't need a DB table or Redis key."""

import threading
from collections import deque
from dataclasses import dataclass
from datetime import datetime

# How many past runs (all sources together) the history keeps. At the default
# 5-minute interval and 3 sources this is a little over 16 hours.
HISTORY_LIMIT = 600


@dataclass
class PollStatus:
    last_run: datetime | None = None
    last_count: int = 0
    last_error: str | None = None


@dataclass
class PollRun:
    """One finished poll run, kept for the Data sources page's history."""

    source: str
    run_at: datetime
    fetched: int
    ingested: int
    skipped_duplicate: int
    error: str | None


class StatusStore:
    def __init__(self, history_limit: int = HISTORY_LIMIT):
        self._lock = threading.Lock()
        self._status: dict[str, PollStatus] = {}
        self._history: deque[PollRun] = deque(maxlen=history_limit)

    def record_run(
        self, source: str, *, run_at: datetime, fetched: int, ingested: int, skipped_duplicate: int, error: str | None
    ) -> None:
        with self._lock:
            self._history.append(PollRun(source, run_at, fetched, ingested, skipped_duplicate, error))

    def history(self, *, source: str | None = None, limit: int = 50) -> list[PollRun]:
        """Newest first, optionally for one source."""
        with self._lock:
            runs = [r for r in reversed(self._history) if source is None or r.source == source]
        return runs[:limit]

    def record_success(self, source: str, *, count: int, run_at: datetime) -> None:
        with self._lock:
            self._status[source] = PollStatus(last_run=run_at, last_count=count, last_error=None)

    def record_failure(self, source: str, *, error: str, run_at: datetime) -> None:
        with self._lock:
            self._status[source] = PollStatus(last_run=run_at, last_count=0, last_error=error)

    def get(self, source: str) -> PollStatus:
        with self._lock:
            return self._status.get(source, PollStatus())

    def all(self) -> dict[str, PollStatus]:
        with self._lock:
            return dict(self._status)
