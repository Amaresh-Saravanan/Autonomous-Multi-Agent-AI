"""Command page API: readable list + filters, approve/reject/undo, alert
queueing, activity feed, summary. Passwords are generated per run."""

import secrets
from datetime import datetime, timedelta, timezone

import fakeredis
import pytest
from fastapi.testclient import TestClient

from app import clock
from app.main import app
from app.models.alert import Alert, AlertStatusEnum
from app.models.audit import AuditLog
from app.models.incident import Event, Incident, LocationStateEnum
from app.models.recommendation import Recommendation, RecommendationStatusEnum
from app.models.resource import Ambulance, Hospital, RescueTeam, RescueTeamStatusEnum, Shelter
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password
from app.services.alert_service import deliver_due

RECS = "/api/v1/recommendations"


def _window() -> timedelta:
    from app.config import get_settings

    return timedelta(seconds=get_settings().decision_undo_seconds)


@pytest.fixture
def now(monkeypatch):
    current = {"t": datetime(2026, 12, 11, 9, 0, 0, tzinfo=timezone.utc)}
    monkeypatch.setattr(clock, "now", lambda: current["t"])
    return current


@pytest.fixture
def world(db):
    """Two agencies, users per role, one incident with an IoT event and
    three recommendations (agency A dispatch, global summary, agency B shelter)."""
    a = Agency(name="City EOC", code="A")
    b = Agency(name="Health Dept", code="B")
    db.add_all([a, b])
    db.commit()
    client = TestClient(app)

    def login(email, role, agency):
        password = secrets.token_urlsafe(16)
        db.add(User(email=email, hashed_password=hash_password(password), role=role, agency_id=agency.id))
        db.commit()
        token = client.post("/api/v1/auth/login", json={"email": email, "password": password}).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    inc = Incident(severity=0.9, location_state=LocationStateEnum.EXACT, latitude=13.08, longitude=80.27)
    db.add(inc)
    db.commit()
    evt = Event(incident_id=inc.id, source_type="iot", payload={"metric": "water_level", "reading": 2.8},
                location_state=LocationStateEnum.EXACT, latitude=13.08, longitude=80.27,
                received_at=datetime.now(timezone.utc))
    db.add(evt)
    db.commit()

    dispatch = Recommendation(
        incident_id=inc.id, agent_id="AG-3", action="dispatch:t-4", priority="critical", confidence=0.88,
        reasoning="Two residential blocks are cut off by flood water.", severity=0.9,
        evidence_json=[str(evt.id), "no-evidence"],
        details_json={"assigned_team": {"id": "t-4", "name": "Water Rescue Team R-04", "agency_id": str(a.id)}},
        target_agency_id=a.id,
    )
    summary = Recommendation(
        incident_id=inc.id, agent_id="AG-8", action="summarize", priority="high", confidence=0.7,
        reasoning="Flood active for 45 minutes and rising.", severity=0.4, evidence_json=[str(evt.id)],
        details_json={}, is_global=True,
    )
    shelter_b = Recommendation(
        incident_id=inc.id, agent_id="AG-5", action="allocate_shelter:s-9", priority="high", confidence=0.6,
        reasoning="Shelter capacity needed.", severity=0.6, evidence_json=[],
        details_json={"shelter": {"id": "s-9", "name": "Hall B", "agency_id": str(b.id)}}, target_agency_id=b.id,
    )
    db.add_all([dispatch, summary, shelter_b])
    db.commit()
    return {
        "client": client, "db": db, "a": a, "b": b, "inc": inc, "evt": evt,
        "dispatch": dispatch, "summary": summary, "shelter_b": shelter_b,
        "op": login("op@a.gov", RoleEnum.OPERATOR, a),
        "op2": login("op2@a.gov", RoleEnum.OPERATOR, a),
        "viewer": login("viewer@a.gov", RoleEnum.VIEWER, a),
        "op_b": login("op@b.gov", RoleEnum.OPERATOR, b),
        "admin": login("admin@a.gov", RoleEnum.ADMIN, a),
    }


def test_default_list_shape_is_unchanged(world):
    item = world["client"].get(RECS, headers=world["op"]).json()[0]
    assert isinstance(item["severity"], float) and "reasoning" in item and "title" not in item


def test_command_view_is_readable(world):
    items = world["client"].get(f"{RECS}?view=command", headers=world["op"]).json()
    by_agent = {i["agent_id"]: i for i in items}
    assert set(by_agent) == {"AG-3", "AG-8"}  # AG-5 belongs to agency B
    d = by_agent["AG-3"]
    assert d["kind"] == "dispatch" and d["title"] == "Dispatch Water Rescue Team R-04"
    assert d["summary"] == "Two residential blocks are cut off by flood water."
    assert d["severity"] == "critical" and d["confidence"] == 0.88 and d["status"] == "pending"
    assert [(e["id"], e["label"], e["source"]) for e in d["evidence"]] == [
        (str(world["evt"].id), "Water-level sensor", "device"),
        ("no-evidence", "No direct evidence", None),
    ]
    assert d["recipients"] == [{"id": "t-4", "name": "Water Rescue Team R-04", "channel": "console"}]
    assert d["decided_by"] is None and d["decided_at"] is None and d["reject_reason"] is None
    s = by_agent["AG-8"]
    assert s["title"] == "Situation summary" and s["severity"] == "medium"
    assert s["recipients"] == [{"id": "all", "name": "All agencies", "channel": "console"}]


def test_filters(world, now):
    c, h = world["client"], world["op"]
    assert [i["agent_id"] for i in c.get(f"{RECS}?severity=critical", headers=h).json()] == ["AG-3"]
    assert [i["agent_id"] for i in c.get(f"{RECS}?severity=medium", headers=h).json()] == ["AG-8"]
    assert c.get(f"{RECS}?severity=low", headers=h).json() == []
    c.post(f"{RECS}/{world['dispatch'].id}/approve", headers=h)
    assert [i["agent_id"] for i in c.get(f"{RECS}?status=approved", headers=h).json()] == ["AG-3"]
    assert [i["agent_id"] for i in c.get(f"{RECS}?status=pending", headers=h).json()] == ["AG-8"]
    assert len(c.get(f"{RECS}?status=all", headers=h).json()) == 2
    assert c.get(f"{RECS}?status=bogus", headers=h).status_code == 422
    admin_all = c.get(f"{RECS}?status=all", headers=world["admin"]).json()
    assert len(admin_all) == 3


def test_approve_queues_one_alert_per_recipient_then_delivers(world, now):
    c, db = world["client"], world["db"]
    resp = c.post(f"{RECS}/{world['dispatch'].id}/approve", headers=world["op"])
    assert resp.status_code == 200
    body = resp.json()
    assert body["alerts_created"] == 1
    assert body["recommendation"]["status"] == "approved"
    assert body["recommendation"]["decided_by"] == "op@a.gov"

    alert = db.query(Alert).one()
    assert alert.status == AlertStatusEnum.QUEUED and alert.target_agency_id == world["a"].id
    assert c.get("/api/v1/alerts", headers=world["op"]).json() == []  # not delivered yet

    fake = fakeredis.FakeStrictRedis(decode_responses=True)
    assert deliver_due(db, fake) == 0  # still inside the undo window
    now["t"] += _window()
    assert deliver_due(db, fake) == 1
    db.refresh(alert)
    assert alert.status == AlertStatusEnum.PUBLISHED
    assert len(c.get("/api/v1/alerts", headers=world["op"]).json()) == 1


def test_global_approval_alerts_all_agencies(world, now):
    body = world["client"].post(f"{RECS}/{world['summary'].id}/approve", headers=world["op"]).json()
    assert body["alerts_created"] == 1
    assert world["db"].query(Alert).one().is_global is True


def test_reject_needs_a_reason(world, now):
    c, rid = world["client"], world["dispatch"].id
    assert c.post(f"{RECS}/{rid}/reject", headers=world["op"], json={}).status_code == 422
    assert c.post(f"{RECS}/{rid}/reject", headers=world["op"], json={"reason": "  no "}).status_code == 422
    assert c.post(f"{RECS}/{rid}/reject", headers=world["op"], json={"reason": "x" * 501}).status_code == 422
    resp = c.post(f"{RECS}/{rid}/reject", headers=world["op"], json={"reason": "Team R-04 is already committed"})
    assert resp.status_code == 200
    rec = resp.json()["recommendation"]
    assert rec["status"] == "rejected" and rec["reject_reason"] == "Team R-04 is already committed"
    assert world["db"].query(Alert).count() == 0


def test_undo_within_window_cancels_queued_alerts(world, now):
    c, db, rid = world["client"], world["db"], world["dispatch"].id
    c.post(f"{RECS}/{rid}/approve", headers=world["op"])
    now["t"] += _window() - timedelta(seconds=1)
    resp = c.post(f"{RECS}/{rid}/undo", headers=world["op"])
    assert resp.status_code == 200
    assert resp.json()["alerts_cancelled"] == 1
    assert resp.json()["recommendation"]["status"] == "pending"
    assert db.query(Alert).one().status == AlertStatusEnum.CANCELLED
    now["t"] += timedelta(minutes=5)
    assert deliver_due(db, fakeredis.FakeStrictRedis()) == 0  # cancelled alerts never go out
    # Back to pending, so it can be decided again.
    assert c.post(f"{RECS}/{rid}/reject", headers=world["op"], json={"reason": "changed my mind"}).status_code == 200


def test_undo_fails_after_window_or_for_another_user(world, now):
    c, rid = world["client"], world["dispatch"].id
    c.post(f"{RECS}/{rid}/approve", headers=world["op"])
    assert c.post(f"{RECS}/{rid}/undo", headers=world["op2"]).status_code == 403
    now["t"] += _window()
    resp = c.post(f"{RECS}/{rid}/undo", headers=world["op"])
    assert resp.status_code == 409 and resp.json()["error"] == "conflict"
    world["db"].expire_all()  # the app wrote through its own session
    assert world["db"].get(Recommendation, rid).status == RecommendationStatusEnum.APPROVED
    # Nothing to undo on a pending recommendation.
    assert c.post(f"{RECS}/{world['summary'].id}/undo", headers=world["op"]).status_code == 409


def test_viewer_gets_403_and_other_agency_gets_404(world, now):
    c, rid = world["client"], world["dispatch"].id
    for path, kw in (("approve", {}), ("reject", {"json": {"reason": "not mine"}}), ("undo", {})):
        assert c.post(f"{RECS}/{rid}/{path}", headers=world["viewer"], **kw).status_code == 403
        assert c.post(f"{RECS}/{rid}/{path}", headers=world["op_b"], **kw).status_code == 404
    assert c.post(f"{RECS}/{world['shelter_b'].id}/approve", headers=world["op"]).status_code == 404
    assert c.post(f"{RECS}/{world['shelter_b'].id}/approve", headers=world["op_b"]).status_code == 200


def test_decisions_are_audited_and_listed_in_activity(world, now):
    c, db = world["client"], world["db"]
    c.post(f"{RECS}/{world['dispatch'].id}/approve", headers=world["op"])
    now["t"] += timedelta(seconds=5)
    c.post(f"{RECS}/{world['dispatch'].id}/undo", headers=world["op"])
    # Distinct timestamps: rows written at the same instant have no defined
    # order, and Postgres breaks the tie differently from SQLite.
    now["t"] += timedelta(seconds=1)
    c.post(f"{RECS}/{world['summary'].id}/reject", headers=world["op"], json={"reason": "Duplicate of the 09:00 brief"})
    actions = [r.action for r in db.query(AuditLog).order_by(AuditLog.timestamp).all()
               if r.action.startswith("recommendation_")]
    assert actions == ["recommendation_approve", "recommendation_undo", "recommendation_reject"]
    reject_row = db.query(AuditLog).filter(AuditLog.action == "recommendation_reject").one()
    assert reject_row.metadata_json["reason"] == "Duplicate of the 09:00 brief"

    feed = c.get("/api/v1/activity?limit=50", headers=world["op"]).json()
    texts = [f["text"] for f in feed]
    assert texts[0] == 'op@a.gov rejected "Situation summary": Duplicate of the 09:00 brief'
    assert 'op@a.gov undid the approved decision on "Dispatch Water Rescue Team R-04".' in texts
    assert 'op@a.gov approved "Dispatch Water Rescue Team R-04".' in texts
    assert all(f["actor"] and f["time"] for f in feed)
    times = [f["time"] for f in feed]
    assert times == sorted(times, reverse=True)
    assert len(c.get("/api/v1/activity?limit=1", headers=world["op"]).json()) == 1
    # Agency B's operator does not see agency A's dispatch decisions.
    texts_b = [f["text"] for f in c.get("/api/v1/activity", headers=world["op_b"]).json()]
    assert not any("Dispatch Water Rescue Team" in t for t in texts_b)


def test_activity_includes_alerts_pollers_and_fallbacks(world, now):
    from app.ingestion.pollers.results import PollResult
    from app.ingestion.pollers.runner import PollerRunner
    from app.models.audit import ActorTypeEnum
    from app.services.audit_service import record

    c, db = world["client"], world["db"]
    record(db, actor_type=ActorTypeEnum.AGENT, actor_id="AG-3", action="recommendation_created",
           recommendation_id=world["dispatch"].id, metadata={"status": "DEGRADED", "fallback_used": True})
    record(db, actor_type=ActorTypeEnum.AGENT, actor_id="AG-8", action="recommendation_created",
           recommendation_id=world["summary"].id, metadata={"status": "SUCCESS", "fallback_used": False})

    class _Session:
        def __enter__(self):
            return db

        def __exit__(self, *exc):
            return False

    runner = PollerRunner(session_factory=_Session, queue=None, blackboard=None, dedup=None, http_client=None,
                          points=[], bbox=(0, 0, 0, 0), min_magnitude=0)
    runner._audit("usgs", PollResult(fetched=3, ingested=2, skipped_duplicate=1, error=None))
    runner._audit("gdacs", PollResult(fetched=0, ingested=0, skipped_duplicate=0, error=None))  # quiet: skipped

    c.post(f"{RECS}/{world['dispatch'].id}/approve", headers=world["op"])
    now["t"] += _window() + timedelta(seconds=1)
    deliver_due(db, fakeredis.FakeStrictRedis())

    texts = [f["text"] for f in c.get("/api/v1/activity", headers=world["op"]).json()]
    assert any(t.startswith("Alert sent: Approved: Dispatch Water Rescue Team R-04.") for t in texts)
    assert "USGS earthquake feed added 2 new events." in texts
    assert not any("GDACS" in t for t in texts)
    assert 'AG-3 ran on its rule-based fallback for "Dispatch Water Rescue Team R-04".' in texts
    assert not any(t.startswith("AG-8 ran") for t in texts)


def test_command_summary(world, now):
    c, db, a = world["client"], world["db"], world["a"]
    db.add_all([
        Hospital(name="H1", agency_id=a.id, latitude=0, longitude=0, beds_total=100, beds_free=12),
        Shelter(name="S1", agency_id=a.id, latitude=0, longitude=0, capacity=300, occupied=250),
        Shelter(name="S2", agency_id=a.id, latitude=0, longitude=0, capacity=50, occupied=60),
        RescueTeam(name="T1", agency_id=a.id, latitude=0, longitude=0),
        RescueTeam(name="T2", agency_id=a.id, latitude=0, longitude=0, status=RescueTeamStatusEnum.DEPLOYED),
        Ambulance(name="A1", agency_id=a.id, latitude=0, longitude=0),
        Incident(severity=0.6, location_state=LocationStateEnum.UNKNOWN),
    ])
    db.commit()
    c.post(f"{RECS}/{world['dispatch'].id}/approve", headers=world["op"])
    now["t"] += _window()
    deliver_due(db, fakeredis.FakeStrictRedis())

    s = c.get("/api/v1/command/summary", headers=world["op"]).json()
    assert s["critical_open"] == 1 and s["high_open"] == 1
    assert s["pending_decisions"] == 1  # AG-8 left; AG-5 belongs to agency B
    assert s["alerts_today"] == 1
    assert s["resources"] == {
        "beds_free": 12, "beds_total": 100, "shelter_free": 50, "shelter_total": 350,
        "teams_ready": 1, "teams_total": 2, "ambulances_available": 1,
    }
    assert c.get("/api/v1/command/summary", headers=world["op_b"]).json()["alerts_today"] == 0
