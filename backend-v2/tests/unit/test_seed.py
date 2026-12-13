from app import seed
from app.models.security import Agency, Device, RoleEnum, User


def test_seed_is_idempotent_and_creates_admin_and_devices(db, monkeypatch, capsys):
    monkeypatch.setenv("SEED_ADMIN_EMAIL", "root@eoc.gov")
    monkeypatch.setenv("SEED_ADMIN_PASSWORD", "a-long-password")
    seed.run()
    seed.run()
    assert db.query(User).filter(User.email == "root@eoc.gov", User.role == RoleEnum.ADMIN).count() == 1
    assert db.query(Agency).count() == 2
    assert {d.source_type for d in db.query(Device)} == {"citizen", "iot"}
    out = capsys.readouterr().out
    assert "already exists" in out  # second run changed nothing


def test_snapshot_links_ambulances_to_their_hospital(db):
    from app.models.resource import Ambulance, Hospital
    from app.services.resource_service import load_resource_snapshot

    ag = Agency(name="A", code="A1")
    db.add(ag)
    db.commit()
    hosp = Hospital(name="H", agency_id=ag.id, latitude=13.0, longitude=80.2, beds_total=10, beds_free=2)
    db.add(hosp)
    db.flush()
    db.add_all([Ambulance(name=f"AMB-{i}", agency_id=ag.id, hospital_id=hosp.id, latitude=13.0, longitude=80.2)
                for i in range(2)])
    db.commit()
    snap = load_resource_snapshot(db)
    assert len(snap["ambulances"]) == 2
    assert {a["status"] for a in snap["ambulances"]} == {"available"}
    assert {a["hospital_id"] for a in snap["ambulances"]} == {h["id"] for h in snap["hospitals"]}


def test_production_seed_refuses_missing_credentials(db, monkeypatch, capsys):
    import pytest

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SEED_ADMIN_EMAIL", "root@eoc.gov")
    monkeypatch.delenv("SEED_ADMIN_PASSWORD", raising=False)
    monkeypatch.setenv("SEED_DEVICES", "citizen")
    monkeypatch.delenv("CITIZEN_DEVICE_SECRET", raising=False)
    with pytest.raises(SystemExit) as exc:
        seed.run()
    assert "SEED_ADMIN_PASSWORD" in str(exc.value) and "CITIZEN_DEVICE_SECRET" in str(exc.value)
    assert db.query(User).count() == 0  # nothing generated, nothing printed
    assert "password:" not in capsys.readouterr().out


def test_production_seed_with_env_credentials_prints_no_secrets(db, monkeypatch, capsys):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SEED_ADMIN_EMAIL", "root@eoc.gov")
    monkeypatch.setenv("SEED_ADMIN_PASSWORD", "a-long-enough-password")
    monkeypatch.setenv("SEED_DEVICES", "citizen")
    monkeypatch.setenv("CITIZEN_DEVICE_SECRET", "env-provided-device-secret")
    seed.run()
    out = capsys.readouterr().out
    assert db.query(User).filter(User.role == RoleEnum.ADMIN).count() == 1
    assert "a-long-enough-password" not in out and "env-provided-device-secret" not in out
