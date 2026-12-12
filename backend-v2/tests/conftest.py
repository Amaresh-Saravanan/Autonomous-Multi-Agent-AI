"""Shared test fixtures. Forces SQLite before any app module is imported,
so the whole suite runs without PostgreSQL/Docker (NOT VERIFIED there)."""

import os

os.environ.setdefault("DATABASE_URL", "sqlite:///./test_v2.db")
os.environ.setdefault("APP_ENV", "development")
os.environ.setdefault("JWT_SECRET", "test-secret")

import pytest

from app.config import get_settings
from app.infrastructure.database import SessionLocal, engine
from app.models import Base


@pytest.fixture(scope="session", autouse=True)
def _create_schema():
    get_settings.cache_clear()
    Base.metadata.create_all(bind=engine)
    yield
    Base.metadata.drop_all(bind=engine)


@pytest.fixture
def db():
    session = SessionLocal()
    try:
        yield session
    finally:
        for table in reversed(Base.metadata.sorted_tables):
            session.execute(table.delete())
        session.commit()
        session.close()


class _BroadcastRecorder:
    """Stands in for Redis pub/sub in tests: records what would be broadcast."""

    def __init__(self):
        self.events = []

    def publish(self, channel, message):
        import json

        self.events.append((channel, json.loads(message)))
        return 0


@pytest.fixture(autouse=True)
def broadcasts(monkeypatch):
    """Alert/delivery broadcasts never reach a real Redis from tests (the dev
    .env may point at a hosted one); tests can inspect `broadcasts.events`."""
    from app.services import delivery_service

    recorder = _BroadcastRecorder()
    monkeypatch.setattr(delivery_service, "get_redis_client", lambda: recorder)
    return recorder


@pytest.fixture(autouse=True)
def _fresh_login_limiter():
    """Failed logins in one test must not rate-limit the next."""
    from app.security.rate_limit import (
        get_device_failure_limiter,
        get_device_request_limiter,
        get_login_limiter,
    )

    limiters = (get_login_limiter(), get_device_failure_limiter(), get_device_request_limiter())
    for limiter in limiters:
        limiter.reset()
    yield
    for limiter in limiters:
        limiter.reset()
