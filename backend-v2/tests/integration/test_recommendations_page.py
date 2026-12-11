"""Recommendations page: incident info, rationale, evidence detail,
resources used, alternatives, channels, sort order, counts and trail.
Passwords are generated per run."""

import secrets
from datetime import datetime, timedelta, timezone

import pytest
from fastapi.testclient import TestClient

from app import clock
from app.main import app
from app.models.agent import AgentRun, AgentStatusEnum
from app.models.incident import Event, Incident, LocationStateEnum
from app.models.notification import AgencyChannel, ChannelEnum
from app.models.recommendation import Recommendation
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password

RECS = "/api/v1/recommendations"
T0 = datetime(2026, 12, 11, 9, 0, 0, tzinfo=timezone.utc)


@pytest.fixture
def now(monkeypatch):
    current = {"t": T0 + timedelta(minutes=10)}
    monkeypatch.setattr(clock, "now", lambda: current["t"])
    return current


@pytest.fixture
def page(db):
    agency = Agency(name="City EOC", code="A")
    db.add(agency)
    db.commit()
    password = secrets.token_urlsafe(16)
    db.add(User(email="op@a.gov", hashed_password=hash_password(password), role=RoleEnum.OPERATOR, agency_id=agency.id))
    db.add(AgencyChannel(agency_id=agency.id, channel=ChannelEnum.EMAIL, target="ops@a.gov"))
    db.commit()
    client = TestClient(app)
    token = client.post("/api/v1/auth/login", json={"email": "op@a.gov", "password": password}).json()["access_token"]

    inc = Incident(severity=0.9, location_state=LocationStateEnum.EXACT, latitude=13.0, longitude=85.0, number=2041)
    db.add(inc)
    db.commit()
    quake = Event(incident_id=inc.id, source_type="iot",
                  payload={"sensor_id": "us7000x", "metric": "magnitude", "reading": 6.1, "unit": "mw",
                           "place": "Bay of Bengal", "origin": "usgs", "confidence": 0.95},
                  location_state=LocationStateEnum.EXACT, latitude=13.0, longitude=85.0, received_at=T0)
    db.add(quake)
    db.commit()

    def rec(agent, action, severity, minutes, status="PENDING", **kw):
        r = Recommendation(incident_id=inc.id, agent_id=agent, action=action, priority="high", confidence=0.8,
                           reasoning=kw.pop("reasoning", "[high] Clear need. Second sentence here"),
                           severity=severity, evidence_json=[str(quake.id)], target_agency_id=agency.id,
                           status=status, details_json=kw.pop("details", {}), **kw)
        r.created_at = T0 + timedelta(minutes=minutes)
        db.add(r)
        db.commit()
        return r

    team = {"id": "t-4", "name": "Team R-04", "agency_id": str(agency.id), "lat": 13.0, "lon": 85.0}
    recs = {
        "old_low": rec("AG-6", "route:s-1", 0.3, 1),
        "new_high": rec("AG-3", "dispatch:t-4", 0.9, 5, details={
            "assigned_team": team,
            "alternatives": [{"text": "Dispatch Team B", "rejected_because": "12.0 km away; Team R-04 is closer at 1.0 km"}],
        }),
        "old_high": rec("AG-4", "allocate:h-1", 0.9, 2, details={
            "hospital": {"id": "h-1", "name": "City General", "agency_id": str(agency.id)},
            "ambulance": {"id": "a-1", "name": "Ambulance 11"}, "casualty_estimate": 12,
        }),
        "approved": rec("AG-5", "allocate_shelter:s-1", 1.0, 3, status="APPROVED"),
        "rejected": rec("AG-6", "route:s-2", 0.5, 4, status="REJECTED"),
    }
    db.add(AgentRun(agent_id="AG-1", incident_id=inc.id, event_id=quake.id, status=AgentStatusEnum.SUCCESS,
                    confidence=0.91, execution_time_ms=5, created_at=T0 + timedelta(minutes=4)))
    db.add(AgentRun(agent_id="AG-2", incident_id=inc.id, event_id=quake.id, status=AgentStatusEnum.SUCCESS,
                    confidence=0.6, execution_time_ms=5, fallback_used=True, created_at=T0 + timedelta(minutes=4, seconds=30)))
    db.add(AgentRun(agent_id="AG-8", incident_id=inc.id, event_id=quake.id, status=AgentStatusEnum.SUCCESS,
                    confidence=0.7, execution_time_ms=5, created_at=T0 + timedelta(minutes=9)))  # after AG-3: excluded
    db.commit()
    return {"client": client, "h": {"Authorization": f"Bearer {token}"}, "inc": inc, "quake": quake, **recs}


def test_sort_pending_first_then_severity_then_newest(page, now):
    items = page["client"].get(f"{RECS}?status=all", headers=page["h"]).json()
    order = [i["id"] for i in items]
    expected = [page[k].id for k in ("new_high", "old_high", "old_low", "approved", "rejected")]
    assert order == [str(x) for x in expected]


def test_item_carries_incident_rationale_evidence_resources_alternatives(page, now):
    items = {i["id"]: i for i in page["client"].get(f"{RECS}?view=command", headers=page["h"]).json()}
    d = items[str(page["new_high"].id)]
    assert d["incident"] == {"id": str(page["inc"].id), "code": "INC-2041",
                             "title": "Earthquake near Bay of Bengal", "source_summary": "USGS M6.1 · Bay of Bengal"}
    assert d["rationale"] == "Clear need. Second sentence here."
    assert d["summary"] == "Clear need."
    ev = d["evidence"][0]
    assert ev["source"] == "usgs" and ev["label"] == "USGS earthquake feed" and ev["weight"] == 0.95
    assert ev["observed_at"].startswith("2026-12-11T09:00:00")
    assert d["resources_used"] == [{"type": "rescue_team", "count": 1, "label": "Team R-04"}]
    assert d["alternatives"] == [{"text": "Dispatch Team B",
                                  "rejected_because": "12.0 km away; Team R-04 is closer at 1.0 km"}]
    assert d["severity_score"] == 0.9 and d["age_seconds"] == 5 * 60
    assert d["recipients"] == [
        {"id": "t-4", "name": "Team R-04", "channel": "console"},
        {"id": "t-4", "name": "Team R-04", "channel": "email"},
    ]
    h = items[str(page["old_high"].id)]
    assert {"type": "hospital_beds", "count": 12, "label": "Beds at City General"} in h["resources_used"]
    assert {"type": "ambulance", "count": 1, "label": "Ambulance 11"} in h["resources_used"]


def test_counts(page, now):
    assert page["client"].get(f"{RECS}/counts", headers=page["h"]).json() == {"pending": 3, "approved": 1, "rejected": 1}


def test_trail_is_ordered_and_ends_waiting(page, now):
    trail = page["client"].get(f"{RECS}/{page['new_high'].id}/trail", headers=page["h"]).json()
    assert [(t["actor"], t["text"]) for t in trail] == [
        ("USGS feed", "Reported USGS M6.1 · Bay of Bengal."),
        ("Detection agent", "Assessed the incident (confidence 0.91)."),
        ("Risk agent", "Ran on its rule-based fallback."),
        ("Rescue agent", "Recommended: Dispatch Team R-04."),
        ("System", "Now: waiting for operator"),
    ]
    times = [t["time"] for t in trail]
    assert times == sorted(times)


def test_trail_records_the_decision_and_stops_waiting(page, now):
    c, h, rid = page["client"], page["h"], page["new_high"].id
    c.post(f"{RECS}/{rid}/reject", headers=h, json={"reason": "Team is committed elsewhere"})
    trail = c.get(f"{RECS}/{rid}/trail", headers=h).json()
    assert trail[-1] == {"time": trail[-1]["time"], "actor": "Operator op@a.gov",
                         "text": "Rejected: Team is committed elsewhere"}
    assert c.get(f"{RECS}/{__import__('uuid').uuid4()}/trail", headers=h).status_code == 404
