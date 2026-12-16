"""The alert dispatcher only opens a database session when something is due,
so an idle platform lets a scale-to-zero database (Neon) suspend."""

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone

import pytest

from app import clock
from app.models.alert import Alert, AlertLevelEnum, AlertStatusEnum
from app.models.incident import Incident, LocationStateEnum
from app.models.notification import AgencyChannel, AlertDelivery, ChannelEnum, DeliveryStatusEnum
from app.models.security import Agency
from app.services import delivery_service
from app.services.alert_service import AlertDispatcher, next_due_at, publish_if_worthy
from app.services.dispatch_schedule import DispatchSchedule

T0 = datetime(2026, 12, 12, 9, 0, 0, tzinfo=timezone.utc)


class _Sender:
    def __init__(self):
        self.sent = []

    def send(self, delivery, alert):
        self.sent.append(delivery.id)


@pytest.fixture
def now(monkeypatch):
    current = {"t": T0}
    monkeypatch.setattr(clock, "now", lambda: current["t"])
    return current


@pytest.fixture
def sender(monkeypatch):
    s = _Sender()
    monkeypatch.setattr(delivery_service, "SENDERS", {ChannelEnum.EMAIL: s, ChannelEnum.WEBHOOK: s})
    return s


@pytest.fixture
def schedule(monkeypatch):
    s = DispatchSchedule()
    monkeypatch.setattr("app.services.dispatch_schedule._schedule", s)
    return s


class _Counter:
    """A session factory that counts how often the dispatcher opened one."""

    def __init__(self, db):
        self.db = db
        self.opened = 0

    @contextmanager
    def __call__(self):
        self.opened += 1
        yield self.db


def _dispatcher(db, schedule, clock_s):
    return AlertDispatcher(session_factory=_Counter(db), schedule=schedule, sweep_seconds=3600,
                           monotonic=lambda: clock_s["t"])


def _incident(db):
    inc = Incident(severity=0.9, location_state=LocationStateEnum.EXACT, latitude=13.08, longitude=80.27, number=7)
    db.add(inc)
    db.commit()
    return inc


def test_idle_dispatcher_does_not_touch_the_database(db, now, schedule):
    mono = {"t": 0.0}
    d = _dispatcher(db, schedule, mono)
    assert d.tick() is True  # start-up pass
    for _ in range(100):  # 100 ticks of 5 s = over 8 idle minutes
        mono["t"] += 5
        now["t"] += timedelta(seconds=5)
        assert d.tick() is False
    assert d.session_factory.opened == 1


def test_safety_sweep_runs_once_per_interval(db, now, schedule):
    mono = {"t": 0.0}
    d = _dispatcher(db, schedule, mono)
    d.tick()
    mono["t"] = 3599
    assert d.tick() is False
    mono["t"] = 3600
    assert d.tick() is True


def test_new_alert_wakes_the_dispatcher_and_delivers(db, now, schedule, sender):
    agency = Agency(name="City EOC", code="A")
    db.add(agency)
    db.commit()
    db.add(AgencyChannel(agency_id=agency.id, channel=ChannelEnum.EMAIL, target="ops@a.gov"))
    db.commit()
    mono = {"t": 0.0}
    d = _dispatcher(db, schedule, mono)
    d.tick()
    inc = _incident(db)

    publish_if_worthy(db, incident_id=inc.id, agent_id="AG-1", action="raise_severity", severity=0.9,
                      target_agency_id=agency.id)
    assert schedule.next_due == T0
    mono["t"] += 5
    assert d.tick() is True
    assert len(sender.sent) == 1
    email = db.query(AlertDelivery).filter_by(channel=ChannelEnum.EMAIL).one()
    assert email.status == DeliveryStatusEnum.DELIVERED


def test_held_alert_is_published_when_its_undo_window_ends(db, now, schedule):
    inc = _incident(db)
    db.add(Alert(incident_id=inc.id, level=AlertLevelEnum.HIGH, message="m", dedup_key="k",
                 status=AlertStatusEnum.QUEUED, deliver_after=T0 + timedelta(seconds=60)))
    db.commit()
    mono = {"t": 0.0}
    d = _dispatcher(db, schedule, mono)
    d.tick()  # start-up pass finds the held alert and schedules it
    assert schedule.next_due == T0 + timedelta(seconds=60)

    now["t"] = T0 + timedelta(seconds=30)
    assert d.tick() is False
    now["t"] = T0 + timedelta(seconds=60)
    assert d.tick() is True
    assert db.query(Alert).one().status == AlertStatusEnum.PUBLISHED
    assert schedule.next_due is None


def test_next_due_at_is_none_when_nothing_pending(db):
    assert next_due_at(db) is None


def test_schedule_keeps_the_earliest_request():
    s = DispatchSchedule()
    s.request(T0 + timedelta(minutes=5))
    s.request(T0 + timedelta(minutes=1))
    s.request(None)
    s.request(T0 + timedelta(minutes=9))
    assert s.next_due == T0 + timedelta(minutes=1)
    assert s.take_if_due(T0) is False
    assert s.take_if_due(T0 + timedelta(minutes=1)) is True
    assert s.next_due is None
