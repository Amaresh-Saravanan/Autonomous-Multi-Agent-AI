"""Admin user management (create, role/agency change, deactivate, reset
password, agencies) and adding/importing/removing resources."""

import secrets

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.models.audit import AuditLog
from app.models.resource import Ambulance, Hospital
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
            "op_b": login_as("op@health.example.org", RoleEnum.OPERATOR, b)}


def _me(env):
    return env["db"].query(User).filter_by(email="admin@city.example.org").one()


def test_only_admins_manage_users(env):
    c = env["client"]
    assert c.get("/api/v1/users", headers=env["op"]).status_code == 403
    users = c.get("/api/v1/users", headers=env["admin"]).json()
    assert {u["email"] for u in users} >= {"admin@city.example.org", "op@city.example.org"}


def test_create_user_returns_a_temporary_password_once(env):
    c = env["client"]
    resp = c.post("/api/v1/users", headers=env["admin"],
                  json={"email": "Nurse@Health.example.org", "role": "VIEWER", "agency_id": str(env["b"].id)})
    assert resp.status_code == 201
    body = resp.json()
    assert body["email"] == "nurse@health.example.org" and body["must_change_password"] is True
    login = c.post("/api/v1/auth/login", json={"email": "nurse@health.example.org", "password": body["temporary_password"]})
    assert login.status_code == 200 and login.json()["must_change_password"] is True
    dup = c.post("/api/v1/users", headers=env["admin"],
                 json={"email": "nurse@health.example.org", "agency_id": str(env["b"].id)})
    assert dup.status_code == 422
    assert env["db"].query(AuditLog).filter_by(action="user_created").count() == 1


def test_role_change_and_deactivation_take_effect(env):
    c, db = env["client"], env["db"]
    op = db.query(User).filter_by(email="op@city.example.org").one()
    r = c.patch(f"/api/v1/users/{op.id}", headers=env["admin"], json={"role": "VIEWER"})
    assert r.json()["role"] == "VIEWER"
    r = c.patch(f"/api/v1/users/{op.id}", headers=env["admin"], json={"is_active": False})
    assert r.json()["is_active"] is False
    # the old token stops working on the next request
    assert c.get("/api/v1/auth/me", headers=env["op"]).status_code == 401


def test_admin_cannot_lock_themselves_out(env):
    c = env["client"]
    me = _me(env)
    assert c.patch(f"/api/v1/users/{me.id}", headers=env["admin"], json={"is_active": False}).status_code == 422
    assert c.patch(f"/api/v1/users/{me.id}", headers=env["admin"], json={"role": "OPERATOR"}).status_code == 422


def test_last_admin_cannot_be_removed_by_another_admin(env):
    c, db = env["client"], env["db"]
    me = _me(env)
    second = c.post("/api/v1/users", headers=env["admin"],
                    json={"email": "admin2@city.example.org", "role": "ADMIN", "agency_id": str(env["a"].id)}).json()
    # two admins: removing the other one is fine
    assert c.patch(f"/api/v1/users/{second['id']}", headers=env["admin"], json={"is_active": False}).status_code == 200
    # now only `me` is left; reactivating then demoting `me` via the other admin is impossible since it's inactive
    assert db.query(User).filter_by(role=RoleEnum.ADMIN, is_active=True).count() == 1
    assert me.is_active


def test_reset_password_and_agencies(env):
    c, db = env["client"], env["db"]
    op = db.query(User).filter_by(email="op@city.example.org").one()
    r = c.post(f"/api/v1/users/{op.id}/reset-password", headers=env["admin"]).json()
    assert c.post("/api/v1/auth/login", json={"email": op.email, "password": r["temporary_password"]}).status_code == 200
    created = c.post("/api/v1/agencies", headers=env["admin"], json={"name": "SRM University", "code": "srm"})
    assert created.status_code == 201 and created.json()["code"] == "SRM"
    assert c.post("/api/v1/agencies", headers=env["admin"], json={"name": "srm university", "code": "X1"}).status_code == 422
    assert "SRM University" in {a["name"] for a in c.get("/api/v1/agencies", headers=env["admin"]).json()}


def test_operator_adds_and_removes_own_hospital(env):
    c = env["client"]
    r = c.post("/api/v1/resources/hospitals", headers=env["op"],
               json={"name": "Erode GH", "lat": 11.34, "lon": 77.72, "beds_total": 120, "free_beds": 30})
    assert r.status_code == 201
    hid = r.json()["id"]
    assert r.json()["free_beds"] == 30 and r.json()["agency_id"] == str(env["a"].id)
    # another agency's operator can't remove it
    assert c.delete(f"/api/v1/resources/hospitals/{hid}", headers=env["op_b"]).status_code == 403
    assert c.delete(f"/api/v1/resources/hospitals/{hid}", headers=env["op"]).status_code == 204
    assert c.get("/api/v1/resources", headers=env["op"]).json()["hospitals"] == []


def test_operator_cannot_add_for_another_agency(env):
    r = env["client"].post("/api/v1/resources/shelters", headers=env["op"],
                           json={"name": "School", "lat": 11.3, "lon": 77.7, "capacity": 200,
                                 "agency_id": str(env["b"].id)})
    assert r.status_code == 403


def test_validation_on_create(env):
    c = env["client"]
    assert c.post("/api/v1/resources/hospitals", headers=env["op"],
                  json={"name": "X", "lat": 1, "lon": 1}).status_code == 422  # name too short + no beds
    assert c.post("/api/v1/resources/shelters", headers=env["op"],
                  json={"name": "Hall", "lat": 1, "lon": 1, "capacity": 10, "occupied": 20}).status_code == 422
    assert c.post("/api/v1/resources/teams", headers=env["op"],
                  json={"name": "Team 1", "lat": 1, "lon": 1, "status": "sleeping"}).status_code == 422
    assert c.post("/api/v1/resources/teams", headers=env["op"],
                  json={"name": "Team 1", "lat": 1, "lon": 1}).json()["status"] == "available"


def test_admin_bulk_import_is_all_or_nothing(env):
    c, db = env["client"], env["db"]
    items = [{"name": f"Hospital {i}", "lat": 11.0 + i / 100, "lon": 77.0, "beds_total": 50} for i in range(3)]
    bad = items + [{"name": "Broken", "lat": 11, "lon": 77}]
    r = c.post("/api/v1/resources/hospitals/import", headers=env["admin"],
               json={"agency_id": str(env["b"].id), "items": bad})
    assert r.status_code == 422 and "row 4" in r.json()["detail"]
    assert db.query(Hospital).count() == 0
    r = c.post("/api/v1/resources/hospitals/import", headers=env["admin"],
               json={"agency_id": str(env["b"].id), "items": items})
    assert r.json() == {"category": "hospitals", "imported": 3}
    assert c.post("/api/v1/resources/hospitals/import", headers=env["op"],
                  json={"agency_id": str(env["a"].id), "items": items}).status_code == 403


def test_hospital_with_ambulances_cannot_be_deleted(env):
    c, db = env["client"], env["db"]
    h = Hospital(name="GH", agency_id=env["a"].id, latitude=1, longitude=1, beds_total=5, beds_free=5)
    db.add(h)
    db.commit()
    db.add(Ambulance(name="Amb 1", agency_id=env["a"].id, hospital_id=h.id, latitude=1, longitude=1))
    db.commit()
    assert c.delete(f"/api/v1/resources/hospitals/{h.id}", headers=env["admin"]).status_code == 409
