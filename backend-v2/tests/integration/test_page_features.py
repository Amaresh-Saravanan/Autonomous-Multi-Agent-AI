"""Backend pieces the pages needed: citizen report review, supply edits,
sending teams/ambulances to an incident, alert destinations, audit filters
and CSV export."""

import secrets

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.audit import AuditLog
from app.models.citizen import CitizenReport
from app.models.incident import Incident, IncidentStatusEnum
from app.models.notification import AgencyChannel
from app.models.resource import Ambulance, AmbulanceStatusEnum, RescueTeam, RescueTeamStatusEnum
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password


@pytest.fixture
def env(db):
    a, b = Agency(name="City EOC", code="A"), Agency(name="Health Dept", code="B")
    db.add_all([a, b])
    db.commit()
    client = TestClient(app)

    def login_as(email, role, agency):
        password = secrets.token_urlsafe(16)
        db.add(User(email=email, hashed_password=hash_password(password), role=role, agency_id=agency.id))
        db.commit()
        token = client.post("/api/v1/auth/login", json={"email": email, "password": password}).json()["access_token"]
        return {"Authorization": f"Bearer {token}"}

    return {"db": db, "client": client, "a": a, "b": b,
            "admin": login_as("admin@city.example.org", RoleEnum.ADMIN, a),
            "op": login_as("op@city.example.org", RoleEnum.OPERATOR, a),
            "op_b": login_as("op@health.example.org", RoleEnum.OPERATOR, b),
            "viewer": login_as("viewer@city.example.org", RoleEnum.VIEWER, a)}


def test_operator_reviews_a_citizen_report(env):
    c, db = env["client"], env["db"]
    report = CitizenReport(message="Water rising on 4th street", reporter_contact="+91 90000 00000")
    db.add(report)
    db.commit()
    r = c.patch(f"/api/v1/citizen/reports/{report.id}", headers=env["op"], json={"status": "verified"})
    assert r.status_code == 200 and r.json()["review_status"] == "verified"
    listed = c.get("/api/v1/citizen/reports", headers=env["viewer"]).json()[0]
    assert listed["review_status"] == "verified" and listed["reviewed_by"] == "op@city.example.org"
    assert listed["reporter_id"] == "hidden"
    assert c.patch(f"/api/v1/citizen/reports/{report.id}", headers=env["op"], json={"status": "spam"}).status_code == 422
    assert db.query(AuditLog).filter_by(action="citizen_report_reviewed").count() == 1


def test_supplies_are_edited_per_agency_and_summed(env):
    c, db = env["client"], env["db"]
    assert c.patch("/api/v1/resources/supplies/water", headers=env["op"], json={"quantity": 120}).json()["water"] == 120
    assert c.patch("/api/v1/resources/supplies/water", headers=env["op_b"], json={"quantity": 30}).json()["water"] == 150
    assert c.patch("/api/v1/resources/supplies/water", headers=env["op"], json={"quantity": -1}).status_code == 422
    assert c.patch("/api/v1/resources/supplies/<script>", headers=env["op"], json={"quantity": 1}).status_code in (404, 422)
    # No ORDER BY: Postgres may return the rows in either order.
    changes = sorted((log.metadata_json["from"], log.metadata_json["to"])
                     for log in db.query(AuditLog).filter_by(action="supply_update"))
    assert changes == [(0, 30), (0, 120)]


def test_team_and_ambulance_assignment(env):
    c, db = env["client"], env["db"]
    inc = Incident(number=7, status=IncidentStatusEnum.ACTIVE)
    team = RescueTeam(name="Team 1", latitude=13.0, longitude=80.2, agency_id=env["a"].id)
    amb = Ambulance(name="Amb 1", latitude=13.0, longitude=80.2, agency_id=env["a"].id,
                    status=AmbulanceStatusEnum.OFFLINE)
    db.add_all([inc, team, amb])
    db.commit()
    r = c.post(f"/api/v1/resources/teams/{team.id}/assign", headers=env["op"], json={"incident_id": str(inc.id)})
    assert r.status_code == 200
    assert r.json()["status"] == "deployed" and r.json()["assigned_incident_id"] == str(inc.id)
    # other agencies can't move it, offline ambulances can't go
    assert c.post(f"/api/v1/resources/teams/{team.id}/assign", headers=env["op_b"], json={}).status_code == 403
    assert c.post(f"/api/v1/resources/ambulances/{amb.id}/assign", headers=env["op"],
                  json={"incident_id": str(inc.id)}).status_code == 409
    # setting the status back to available releases it
    r = c.patch(f"/api/v1/resources/teams/{team.id}", headers=env["op"], json={"status": "available"})
    assert r.json()["assigned_incident_id"] is None
    inc.status = IncidentStatusEnum.RESOLVED
    db.commit()
    assert c.post(f"/api/v1/resources/teams/{team.id}/assign", headers=env["op"],
                  json={"incident_id": str(inc.id)}).status_code == 409
    assert db.query(AuditLog).filter_by(action="resource_assigned").count() == 1
    assert db.get(RescueTeam, team.id).status == RescueTeamStatusEnum.AVAILABLE


def test_alert_destinations_are_admin_managed_and_masked(env, monkeypatch):
    from app.security import outbound

    monkeypatch.setattr(outbound, "_resolve", lambda h, p: ["93.184.215.14"])
    c, db = env["client"], env["db"]
    a = str(env["a"].id)
    hook = {"agency_id": a, "channel": "webhook", "target": "https://hooks.example.com/services/T0/B0/secret"}
    assert c.post("/api/v1/channels", headers=env["op"], json=hook).status_code == 403
    r = c.post("/api/v1/channels", headers=env["admin"], json=hook)
    assert r.status_code == 201
    assert "secret" not in r.text and r.json()["target_masked"] == "https://hooks.example.com/…"
    bad = {**hook, "target": "http://hooks.example.com/x"}
    assert c.post("/api/v1/channels", headers=env["admin"], json=bad).status_code == 422
    email = {"agency_id": a, "channel": "email", "target": "duty.officer@city.example.org"}
    assert c.post("/api/v1/channels", headers=env["admin"], json=email).json()["target_masked"] == "d***@city.example.org"
    # operators read their own agency's list, not another agency's
    assert len(c.get("/api/v1/channels", headers=env["op"]).json()) == 2
    assert c.get(f"/api/v1/channels?agency_id={a}", headers=env["op_b"]).status_code == 403
    channel_id = r.json()["id"]
    assert c.patch(f"/api/v1/channels/{channel_id}", headers=env["admin"], json={"enabled": False}).json()["enabled"] is False
    assert c.delete(f"/api/v1/channels/{channel_id}", headers=env["admin"]).status_code == 204
    assert db.query(AgencyChannel).count() == 1
    assert db.query(AuditLog).filter(AuditLog.action.like("channel_%")).count() == 4


def test_audit_filters_limit_and_csv(env):
    c = env["client"]
    c.patch("/api/v1/resources/supplies/water", headers=env["op"], json={"quantity": 5})
    c.patch("/api/v1/resources/supplies/=cmd", headers=env["op"], json={"quantity": 5})
    rows = c.get("/api/v1/audit?action=supply&limit=1", headers=env["admin"]).json()
    assert len(rows) == 1 and rows[0]["action"] == "supply_update"
    assert c.get("/api/v1/audit?limit=999999", headers=env["admin"]).status_code == 422
    csv = c.get("/api/v1/audit/export.csv?action=supply", headers=env["admin"])
    assert csv.status_code == 200 and csv.headers["content-type"].startswith("text/csv")
    assert "attachment" in csv.headers["content-disposition"]
    assert c.get("/api/v1/audit/export.csv", headers=env["op"]).status_code == 403


def test_webhook_sender_refuses_private_targets(env):
    from app.services.delivery_service import BLOCKED_TARGET, DeliveryError, HttpWebhookSender

    class D:
        target = "https://127.0.0.1/hook"

    with pytest.raises(DeliveryError) as exc:
        HttpWebhookSender().send(D(), None)
    assert exc.value.error_code == BLOCKED_TARGET
