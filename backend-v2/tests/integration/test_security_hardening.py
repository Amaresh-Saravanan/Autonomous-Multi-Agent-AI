"""Security audit fixes (OWASP Top 10 / ASVS): every private route needs a
token, headers, body size cap, no input echo, session revocation, device
rate limits, metrics protection, webhook SSRF guard, CSV injection."""

import secrets
import uuid

import pytest
from fastapi.testclient import TestClient

from app.api.audit import csv_cell
from app.config import get_settings
from app.main import app
from app.models.audit import AuditLog
from app.models.security import Agency, Device, RoleEnum, User
from app.security.auth import hash_password
from app.security.client_ip import client_ip
from app.security.outbound import UnsafeUrlError, check_webhook_url

# Routes anyone may call: sign-in, the public access/reset request forms,
# health probes, and device-authenticated ingestion/citizen endpoints
# (those answer 401/403 without device headers, checked separately).
PUBLIC = {
    "/api/v1/auth/login", "/api/v1/access/request", "/api/v1/access/reset-request",
    "/health", "/api/v1/health", "/api/v1/health/live", "/api/v1/health/ready", "/api/v1/health/metrics",
}
DEVICE = ("/api/v1/ingestion/", "/api/v1/citizen/chat", "/api/v1/citizen/report")


@pytest.fixture
def env(db):
    agency = Agency(name="City EOC", code="A")
    db.add(agency)
    db.commit()
    client = TestClient(app)

    def login_as(email, role):
        password = secrets.token_urlsafe(16)
        db.add(User(email=email, hashed_password=hash_password(password), role=role, agency_id=agency.id))
        db.commit()
        token = client.post("/api/v1/auth/login", json={"email": email, "password": password}).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    return {"db": db, "client": client, "agency": agency,
            "admin": login_as("admin@city.example.org", RoleEnum.ADMIN),
            "op": login_as("op@city.example.org", RoleEnum.OPERATOR),
            "viewer": login_as("viewer@city.example.org", RoleEnum.VIEWER)}


def _concrete(path: str) -> str:
    out = []
    for part in path.split("/"):
        if part.startswith("{"):
            name = part.strip("{}")
            out.append("teams" if name == "category" else "water" if name == "supply_category" else str(uuid.uuid4()))
        else:
            out.append(part)
    return "/".join(out)


def test_every_private_route_rejects_a_missing_token(db):
    client = TestClient(app)
    checked = 0
    for path, ops in app.openapi()["paths"].items():
        if not path.startswith("/api/") or path in PUBLIC or path.startswith(DEVICE) or path.endswith("/ws"):
            continue
        for method in (m.upper() for m in ops):
            resp = client.request(method, _concrete(path), json={})
            assert resp.status_code == 401, f"{method} {path} answered {resp.status_code} without a token"
            checked += 1
    assert checked > 30


def test_device_routes_reject_missing_device_headers(db):
    client = TestClient(app)
    for path in ("/api/v1/citizen/chat", "/api/v1/ingestion/iot"):
        assert client.post(path, json={}).status_code in (401, 422)


def test_security_headers_on_api_responses(db):
    resp = TestClient(app).get("/api/v1/health/live")
    h = resp.headers
    assert h["x-content-type-options"] == "nosniff"
    assert h["x-frame-options"] == "DENY"
    assert h["referrer-policy"] == "no-referrer"
    assert "frame-ancestors 'none'" in h["content-security-policy"]
    assert h["cache-control"] == "no-store"
    assert "x-powered-by" not in h


def test_oversized_body_is_refused_before_parsing(db):
    big = "x" * (get_settings().max_body_bytes + 10)
    resp = TestClient(app).post("/api/v1/auth/login", content=big, headers={"Content-Type": "application/json"})
    assert resp.status_code == 413


def test_validation_errors_do_not_echo_input(db):
    secret = "hunter2-not-echoed"
    resp = TestClient(app).post("/api/v1/auth/login", json={"email": "nope", "password": secret})
    assert resp.status_code == 422
    assert secret not in resp.text


def test_cors_only_allows_configured_origins(db):
    resp = TestClient(app).options("/api/v1/auth/login", headers={
        "Origin": "https://evil.example.com", "Access-Control-Request-Method": "POST"})
    assert resp.headers.get("access-control-allow-origin") != "https://evil.example.com"


def test_logout_all_signs_out_every_session(env):
    c = env["client"]
    assert c.post("/api/v1/auth/logout-all", headers=env["op"]).status_code == 204
    assert c.get("/api/v1/auth/me", headers=env["op"]).status_code == 401
    assert env["db"].query(AuditLog).filter_by(action="sessions_revoked").count() == 1


def test_role_change_revokes_existing_tokens(env):
    c, db = env["client"], env["db"]
    viewer = db.query(User).filter_by(email="viewer@city.example.org").one()
    assert c.patch(f"/api/v1/users/{viewer.id}", headers=env["admin"], json={"role": "OPERATOR"}).status_code == 200
    # an old VIEWER token must not keep working after a role change
    assert c.get("/api/v1/auth/me", headers=env["viewer"]).status_code == 401


def test_tampered_or_unsigned_tokens_are_rejected(env):
    c = env["client"]
    token = env["op"]["Authorization"].split()[1]
    header, payload, sig = token.split(".")
    forged = ".".join([header, payload, sig[:-2] + ("AA" if not sig.endswith("AA") else "BB")])
    assert c.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {forged}"}).status_code == 401
    none_alg = "eyJhbGciOiJub25lIiwidHlwIjoiSldUIn0." + payload + "."
    assert c.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {none_alg}"}).status_code == 401


def test_viewer_cannot_change_resources_or_review_reports(env):
    c = env["client"]
    assert c.patch("/api/v1/resources/supplies/water", headers=env["viewer"], json={"quantity": 5}).status_code == 403
    assert c.patch(f"/api/v1/citizen/reports/{uuid.uuid4()}", headers=env["viewer"],
                   json={"status": "verified"}).status_code == 403
    assert c.get("/api/v1/audit", headers=env["op"]).status_code == 403


def test_device_failures_are_rate_limited(db):
    agency = Agency(name="Flood EOC", code="FEOC")
    db.add(agency)
    db.commit()
    db.add(Device(device_id="kiosk-1", hashed_secret=hash_password("right"), agency_id=agency.id,
                  source_type="citizen"))
    db.commit()
    client = TestClient(app)
    codes = [client.post("/api/v1/citizen/chat", headers={"X-Device-Id": "kiosk-1", "X-Device-Secret": "wrong"},
                         json={"message": "help"}).status_code for _ in range(12)]
    assert codes[0] == 401 and codes[-1] == 429
    # even the right secret waits until the window passes
    resp = client.post("/api/v1/citizen/chat", headers={"X-Device-Id": "kiosk-1", "X-Device-Secret": "right"},
                       json={"message": "help"})
    assert resp.status_code == 429


def test_metrics_need_the_token_when_set(db, monkeypatch):
    monkeypatch.setenv("METRICS_TOKEN", "m" * 32)
    get_settings.cache_clear()
    try:
        c = TestClient(app)
        assert c.get("/api/v1/health/metrics").status_code == 401
        assert c.get("/api/v1/health/metrics", headers={"Authorization": "Bearer " + "m" * 32}).status_code == 200
    finally:
        monkeypatch.delenv("METRICS_TOKEN")
        get_settings.cache_clear()


class _Conn:
    def __init__(self, xff, host="10.0.0.1"):
        self.headers = {"x-forwarded-for": xff} if xff else {}
        self.client = type("C", (), {"host": host})()


def test_client_ip_ignores_spoofed_forwarded_for(monkeypatch):
    assert client_ip(_Conn("1.2.3.4")) == "10.0.0.1"  # no trusted proxy: header ignored
    monkeypatch.setenv("TRUSTED_PROXY_HOPS", "1")
    get_settings.cache_clear()
    try:
        # a client can prepend anything; only the entry the proxy added counts
        assert client_ip(_Conn("6.6.6.6, 203.0.113.9")) == "203.0.113.9"
    finally:
        monkeypatch.delenv("TRUSTED_PROXY_HOPS")
        get_settings.cache_clear()


@pytest.mark.parametrize("url", [
    "http://hooks.example.com/x", "https://127.0.0.1/x", "https://localhost/x", "https://169.254.169.254/latest",
    "https://10.1.2.3/x", "https://[::1]/x", "https://user:pw@hooks.example.com/x", "ftp://hooks.example.com",
    "https://metadata.google.internal/x",
])
def test_webhook_url_guard_blocks_private_and_non_https(url):
    with pytest.raises(UnsafeUrlError):
        check_webhook_url(url, resolver=lambda h, p: [h.strip("[]")] if h[0].isdigit() or ":" in h else ["10.0.0.5"])


def test_webhook_url_guard_allows_public_https():
    assert check_webhook_url("https://hooks.example.com/alert", resolver=lambda h, p: ["93.184.215.14"])


def test_webhook_url_guard_blocks_a_host_that_resolves_private():
    with pytest.raises(UnsafeUrlError):
        check_webhook_url("https://looks-public.example.com/", resolver=lambda h, p: ["93.184.215.14", "192.168.1.2"])


@pytest.mark.parametrize("value,expected", [
    ("=HYPERLINK(\"x\")", "'=HYPERLINK(\"x\")"), ("+1", "'+1"), ("-cmd", "'-cmd"), ("@SUM", "'@SUM"),
    ("normal", "normal"), (None, ""),
])
def test_csv_cells_cannot_run_as_formulas(value, expected):
    assert csv_cell(value) == expected
