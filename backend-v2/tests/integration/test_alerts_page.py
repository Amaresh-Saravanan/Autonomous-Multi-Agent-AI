"""Alerts page: fields, filters + counts, delivery status flow (retry, fail
after 3), retry endpoint, acknowledge by the right agency only, 60 s hold,
WebSocket broadcasts. Passwords are generated per run."""

import secrets
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.config import get_settings
from app.main import app
from app.models.alert import Alert, AlertStatusEnum
from app.models.audit import AuditLog
from app.models.incident import Event, Incident, LocationStateEnum
from app.models.notification import AgencyChannel, AlertDelivery, ChannelEnum, DeliveryStatusEnum
from app.models.recommendation import Recommendation
from app.models.resource import Hospital
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password
from app.services import delivery_service
from app.services.alert_service import deliver_due, publish_if_worthy

ALERTS = "/api/v1/alerts"
T0 = datetime(2026, 12, 11, 9, 0, 0, tzinfo=timezone.utc)


class _Sender:
    def __init__(self, fail_with=None):
        self.fail_with = fail_with
        self.sent = []

    def send(self, delivery, alert):
        self.sent.append(delivery.id)
        if self.fail_with is not None:
            raise delivery_service.DeliveryError(self.fail_with)


@pytest.fixture
def now(monkeypatch):
    current = {"t": T0}
    monkeypatch.setattr(clock, "now", lambda: current["t"])
    return current


@pytest.fixture
def senders(monkeypatch):
    fake = {ChannelEnum.EMAIL: _Sender(), ChannelEnum.WEBHOOK: _Sender(fail_with=502)}
    monkeypatch.setattr(delivery_service, "SENDERS", fake)
    return fake


@pytest.fixture
def site(db, now, senders):
    a, b = Agency(name="City EOC", code="A"), Agency(name="Health Dept", code="B")
    db.add_all([a, b])
    db.commit()
    db.add_all([
        AgencyChannel(agency_id=a.id, channel=ChannelEnum.EMAIL, target="ops@a.gov"),
        AgencyChannel(agency_id=a.id, channel=ChannelEnum.WEBHOOK, target="https://hooks.a.gov/alerts"),
        Hospital(name="City General", agency_id=a.id, latitude=13.09, longitude=80.28, beds_total=50, beds_free=5),
    ])
    db.commit()
    client = TestClient(app)

    def login(email, role, agency):
        password = secrets.token_urlsafe(16)
        db.add(User(email=email, hashed_password=hash_password(password), role=role, agency_id=agency.id))
        db.commit()
        token = client.post("/api/v1/auth/login", json={"email": email, "password": password}).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    inc = Incident(severity=0.9, location_state=LocationStateEnum.EXACT, latitude=13.0827, longitude=80.2707, number=2041)
    db.add(inc)
    db.commit()
    db.add(Event(incident_id=inc.id, source_type="iot",
                 payload={"sensor_id": "us1", "metric": "magnitude", "reading": 6.1, "unit": "mw",
                          "place": "Bay of Bengal", "origin": "usgs", "confidence": 0.95},
                 location_state=LocationStateEnum.EXACT, latitude=13.0827, longitude=80.2707, received_at=T0))
    db.commit()

    def alert(severity, agency, agent="AG-1"):
        return publish_if_worthy(db, incident_id=inc.id, agent_id=agent, action="x", severity=severity,
                                 target_agency_id=agency.id)

    return {
        "client": client, "db": db, "a": a, "b": b, "inc": inc,
        "critical": alert(0.9, a), "high": alert(0.6, a, agent="AG-3"), "other": alert(0.9, b, agent="AG-5"),
        "viewer": login("viewer@a.gov", RoleEnum.VIEWER, a),
        "viewer_b": login("viewer@b.gov", RoleEnum.VIEWER, b),
        "op": login("op@a.gov", RoleEnum.OPERATOR, a),
    }


def _by_id(items):
    return {i["id"]: i for i in items}


def test_alert_fields(site):
    items = _by_id(site["client"].get(ALERTS, headers=site["op"]).json())
    assert len(items) == 2  # agency B's alert is not visible
    a = items[str(site["critical"].id)]
    assert a["severity"] == "critical" and a["level"] == "CRITICAL"
    assert a["hazard"] == "earthquake" and a["title"] == "Earthquake near Bay of Bengal"
    assert a["source"] == "usgs" and a["place"] == "Bay of Bengal"
    assert a["context"] == "0 km from Chennai · 1 resource in range"
    assert a["channels"] == {"console": "ok", "email": {"sent": 0, "total": 1}, "webhook": None}
    assert a["incident"] == {"id": str(site["inc"].id), "code": "INC-2041", "event_count": 1}
    assert a["recommendation"] is None and a["acknowledged_by"] is None


def test_context_without_resources_in_range(site):
    db = site["db"]
    db.query(Hospital).delete()
    db.commit()
    a = _by_id(site["client"].get(ALERTS, headers=site["op"]).json())[str(site["critical"].id)]
    assert a["context"] == "0 km from Chennai · no registered resources in region"


def test_filters_and_counts(site, now):
    c, h, db = site["client"], site["op"], site["db"]
    assert [i["id"] for i in c.get(f"{ALERTS}?severity=critical", headers=h).json()] == [str(site["critical"].id)]
    c.post(f"{ALERTS}/{site['critical'].id}/acknowledge", headers=h)
    assert [i["id"] for i in c.get(f"{ALERTS}?unacknowledged=true", headers=h).json()] == [str(site["high"].id)]

    for _ in range(3):  # webhook fails three times
        delivery_service.process_due(db)
        now["t"] += timedelta(minutes=5)
    failed = c.get(f"{ALERTS}?delivery_failed=true", headers=h).json()
    assert {i["id"] for i in failed} == {str(site["critical"].id), str(site["high"].id)}

    old = db.get(Alert, site["high"].id)
    old.created_at = T0 - timedelta(days=2)
    db.commit()
    assert [i["id"] for i in c.get(f"{ALERTS}?since=24h", headers=h).json()] == [str(site["critical"].id)]
    assert c.get(f"{ALERTS}?since=yesterday", headers=h).status_code == 422

    assert c.get(f"{ALERTS}/counts", headers=h).json() == {
        "all": 2, "critical": 1, "high": 1, "unacknowledged": 1, "delivery_failed": 2,
    }
    assert c.get(f"{ALERTS}/counts?since=24h", headers=h).json()["all"] == 1


def test_delivery_flow_retries_with_backoff_then_fails_after_three(site, now, senders, broadcasts):
    db, alert_id = site["db"], site["critical"].id
    hook = lambda: db.query(AlertDelivery).filter_by(alert_id=alert_id, channel=ChannelEnum.WEBHOOK).one()  # noqa: E731
    email = lambda: db.query(AlertDelivery).filter_by(alert_id=alert_id, channel=ChannelEnum.EMAIL).one()  # noqa: E731
    backoff = get_settings().delivery_backoff_seconds

    delivery_service.process_due(db)
    assert email().status == DeliveryStatusEnum.DELIVERED
    d = hook()
    assert (d.status, d.attempt, d.error_code) == (DeliveryStatusEnum.RETRYING, 1, 502)

    now["t"] += timedelta(seconds=backoff - 1)
    delivery_service.process_due(db)
    assert hook().attempt == 1  # not due yet
    now["t"] += timedelta(seconds=1)
    delivery_service.process_due(db)
    assert (hook().status, hook().attempt) == (DeliveryStatusEnum.RETRYING, 2)

    now["t"] += timedelta(seconds=2 * backoff)  # backoff doubles
    delivery_service.process_due(db)
    d = hook()
    assert (d.status, d.attempt, d.error_code, d.next_attempt_at) == (DeliveryStatusEnum.FAILED, 3, 502, None)

    rows = site["client"].get(f"{ALERTS}/{alert_id}/deliveries", headers=site["op"]).json()
    by_channel = {r["channel"]: r for r in rows}
    assert by_channel["console"]["status"] == "delivered"
    assert by_channel["email"]["status"] == "delivered"
    assert by_channel["webhook"] == {
        "recipient": "City EOC", "channel": "webhook", "status": "failed", "attempt": 3, "max_attempts": 3,
        "error_code": 502, "last_attempt_at": by_channel["webhook"]["last_attempt_at"],
    }
    statuses = [e["status"] for _, e in broadcasts.events if e.get("type") == "delivery_status"]
    assert "retrying" in statuses and "failed" in statuses and "delivered" in statuses
    summary = _by_id(site["client"].get(ALERTS, headers=site["op"]).json())[str(alert_id)]["channels"]
    assert summary == {"console": "ok", "email": {"sent": 1, "total": 1}, "webhook": "failed"}


def test_retry_endpoint(site, now, senders):
    c, db, h, alert_id = site["client"], site["db"], site["op"], site["critical"].id
    assert c.post(f"{ALERTS}/{alert_id}/retry", headers=h).status_code == 409  # nothing failed yet
    for _ in range(3):
        delivery_service.process_due(db)
        now["t"] += timedelta(minutes=5)
    assert c.post(f"{ALERTS}/{alert_id}/retry", headers=site["viewer"]).status_code == 403
    assert c.post(f"{ALERTS}/{site['other'].id}/retry", headers=h).status_code == 404
    resp = c.post(f"{ALERTS}/{alert_id}/retry", headers=h)
    assert resp.status_code == 200 and resp.json()["requeued"] == 1
    hook = db.query(AlertDelivery).filter_by(alert_id=alert_id, channel=ChannelEnum.WEBHOOK).one()
    db.refresh(hook)
    assert (hook.status, hook.attempt) == (DeliveryStatusEnum.QUEUED, 0)
    senders[ChannelEnum.WEBHOOK].fail_with = None
    delivery_service.process_due(db)
    db.refresh(hook)
    assert hook.status == DeliveryStatusEnum.DELIVERED
    assert db.query(AuditLog).filter_by(action="alert_retry").one().metadata_json["deliveries_requeued"] == 1


def test_acknowledge_by_viewer_of_the_right_agency_only(site, broadcasts):
    c, db, alert_id = site["client"], site["db"], site["critical"].id
    assert c.post(f"{ALERTS}/{alert_id}/acknowledge", headers=site["viewer_b"]).status_code == 404
    resp = c.post(f"{ALERTS}/{alert_id}/acknowledge", headers=site["viewer"])
    assert resp.status_code == 200
    assert resp.json()["acknowledged_by"] == "viewer@a.gov" and resp.json()["acknowledged_at"]
    # A second acknowledgement changes nothing and is not audited again.
    assert c.post(f"{ALERTS}/{alert_id}/acknowledge", headers=site["op"]).json()["acknowledged_by"] == "viewer@a.gov"
    rows = db.query(AuditLog).filter_by(action="alert_acknowledged").all()
    assert len(rows) == 1 and rows[0].actor_id == "viewer@a.gov"
    assert any(e.get("type") == "alert_acknowledged" for _, e in broadcasts.events)
    assert c.get(f"{ALERTS}/{site['other'].id}/deliveries", headers=site["viewer"]).status_code == 404


def test_alert_created_is_broadcast(site, broadcasts):
    created = [e for _, e in broadcasts.events if e.get("type") == "alert_created"]
    assert {e["alert_id"] for e in created} == {str(site[k].id) for k in ("critical", "high", "other")}
    assert all({"incident_id", "level", "message"} <= set(e) for e in created)


def test_approval_alert_is_held_60s_then_delivered(site, now, senders):
    c, db, a = site["client"], site["db"], site["a"]
    assert get_settings().decision_undo_seconds == 60
    rec = Recommendation(incident_id=site["inc"].id, agent_id="AG-3", action="dispatch:t-1", priority="high",
                         confidence=0.8, reasoning="Need a team.", severity=0.9, evidence_json=[],
                         details_json={}, target_agency_id=a.id)
    db.add(rec)
    db.commit()
    assert c.post(f"/api/v1/recommendations/{rec.id}/approve", headers=site["op"]).json()["alerts_created"] == 1
    held = db.query(Alert).filter_by(recommendation_id=rec.id).one()
    assert held.status == AlertStatusEnum.QUEUED
    statuses = {d.channel: d.status for d in db.query(AlertDelivery).filter_by(alert_id=held.id)}
    assert set(statuses.values()) == {DeliveryStatusEnum.QUEUED}
    assert str(held.id) not in _by_id(c.get(ALERTS, headers=site["op"]).json())

    now["t"] += timedelta(seconds=59)
    assert deliver_due(db) == 0
    delivery_service.process_due(db)
    assert db.query(AlertDelivery).filter_by(alert_id=held.id, status=DeliveryStatusEnum.QUEUED).count() == 3

    now["t"] += timedelta(seconds=1)
    assert deliver_due(db) == 1
    delivery_service.process_due(db)
    db.expire_all()
    by_channel = {d.channel: d.status for d in db.query(AlertDelivery).filter_by(alert_id=held.id)}
    assert by_channel[ChannelEnum.CONSOLE] == DeliveryStatusEnum.DELIVERED
    assert by_channel[ChannelEnum.EMAIL] == DeliveryStatusEnum.DELIVERED
    assert by_channel[ChannelEnum.WEBHOOK] == DeliveryStatusEnum.RETRYING
    listed = _by_id(c.get(ALERTS, headers=site["op"]).json())[str(held.id)]
    assert listed["recommendation"] == {"id": str(rec.id), "status": "approved"}
    assert listed["title"] == "Dispatch a rescue team"


def test_undo_cancels_held_deliveries(site, now):
    c, db, a = site["client"], site["db"], site["a"]
    rec = Recommendation(incident_id=site["inc"].id, agent_id="AG-3", action="dispatch:t-1", priority="high",
                         confidence=0.8, reasoning="Need a team.", severity=0.9, evidence_json=[],
                         details_json={}, target_agency_id=a.id)
    db.add(rec)
    db.commit()
    c.post(f"/api/v1/recommendations/{rec.id}/approve", headers=site["op"])
    now["t"] += timedelta(seconds=10)
    assert c.post(f"/api/v1/recommendations/{rec.id}/undo", headers=site["op"]).status_code == 200
    held = db.query(Alert).filter_by(recommendation_id=rec.id).one()
    db.expire_all()
    assert {d.status for d in db.query(AlertDelivery).filter_by(alert_id=held.id)} == {DeliveryStatusEnum.CANCELLED}
