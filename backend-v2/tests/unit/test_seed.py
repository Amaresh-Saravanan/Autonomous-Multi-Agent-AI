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


def test_dev_seed_includes_ambulances_in_snapshot(db):
    from app.models.security import Agency
    from app.services.resource_service import load_resource_snapshot, seed_dev_resources

    ag = Agency(name="A", code="A1")
    db.add(ag)
    db.commit()
    seed_dev_resources(db, ag.id)
    snap = load_resource_snapshot(db)
    assert len(snap["ambulances"]) == 4
    assert {a["status"] for a in snap["ambulances"]} == {"available"}
    hosp_ids = {h["id"] for h in snap["hospitals"]}
    assert {a["hospital_id"] for a in snap["ambulances"]} == hosp_ids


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


def test_production_seed_refuses_demo_accounts(db, monkeypatch):
    import pytest

    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SEED_DEMO", "1")
    with pytest.raises(SystemExit):
        seed.run()
    assert db.query(User).count() == 0


def test_production_seed_with_env_credentials_prints_no_secrets(db, monkeypatch, capsys):
    monkeypatch.setenv("APP_ENV", "production")
    monkeypatch.setenv("SEED_ADMIN_EMAIL", "root@eoc.gov")
    monkeypatch.setenv("SEED_ADMIN_PASSWORD", "a-long-enough-password")
    monkeypatch.setenv("SEED_DEVICES", "citizen")
    monkeypatch.setenv("CITIZEN_DEVICE_SECRET", "env-provided-device-secret")
    monkeypatch.delenv("SEED_DEMO", raising=False)
    seed.run()
    out = capsys.readouterr().out
    assert db.query(User).filter(User.role == RoleEnum.ADMIN).count() == 1
    assert "a-long-enough-password" not in out and "env-provided-device-secret" not in out
