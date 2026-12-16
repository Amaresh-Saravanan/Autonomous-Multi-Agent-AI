"""Repeated failed logins get a 429 with Retry-After; a success clears the
counter; another client is not locked out."""

import secrets

from fastapi.testclient import TestClient

from app.main import app
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password
from app.security.rate_limit import LoginRateLimiter

LOGIN = "/api/v1/auth/login"


def _user(db):
    agency = Agency(name="City EOC", code="A")
    db.add(agency)
    db.commit()
    password = secrets.token_urlsafe(16)
    db.add(User(email="op@city.example.org", hashed_password=hash_password(password), role=RoleEnum.OPERATOR,
                agency_id=agency.id))
    db.commit()
    return password


def test_sixth_bad_login_is_rate_limited(db):
    password = _user(db)
    client = TestClient(app)
    for _ in range(5):
        assert client.post(LOGIN, json={"email": "op@city.example.org", "password": "wrong"}).status_code == 401
    resp = client.post(LOGIN, json={"email": "op@city.example.org", "password": password})
    assert resp.status_code == 429
    assert resp.json()["error"] == "rate_limited"
    assert int(resp.headers["Retry-After"]) > 0


def test_success_clears_the_counter(db):
    password = _user(db)
    client = TestClient(app)
    for _ in range(4):
        client.post(LOGIN, json={"email": "op@city.example.org", "password": "wrong"})
    assert client.post(LOGIN, json={"email": "op@city.example.org", "password": password}).status_code == 200
    for _ in range(4):
        assert client.post(LOGIN, json={"email": "op@city.example.org", "password": "wrong"}).status_code == 401


def test_limit_is_per_client_and_expires():
    t = {"now": 0.0}
    limiter = LoginRateLimiter(max_attempts=3, window_seconds=60, monotonic=lambda: t["now"])
    for _ in range(3):
        limiter.record_failure("a@x.org", "1.1.1.1")
    assert limiter.retry_after("a@x.org", "1.1.1.1") == 60
    assert limiter.retry_after("a@x.org", "2.2.2.2") is None  # someone else's network
    assert limiter.retry_after("A@X.org", "1.1.1.1") == 60  # email is case-insensitive
    t["now"] = 60
    assert limiter.retry_after("a@x.org", "1.1.1.1") is None


def test_per_ip_limit_covers_many_emails():
    limiter = LoginRateLimiter(max_attempts=2, window_seconds=60, monotonic=lambda: 0.0)
    for i in range(12):
        limiter.record_failure(f"user{i}@x.org", "9.9.9.9")
    assert limiter.retry_after("new@x.org", "9.9.9.9") is not None
