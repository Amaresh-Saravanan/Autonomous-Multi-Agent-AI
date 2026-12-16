"""Persistent AlertService (Phase 21). Replaces V1's in-memory dedup dict.
Dedup is now a persisted `dedup_key` (so it survives a restart and is
visible across workers, unlike V1's process-local dict) and gates the
Redis pub/sub broadcast only — the `Alert` row itself is always written,
with `status=SUPPRESSED` recording that a duplicate was intentionally not
re-broadcast (never silently dropped with no trace)."""

import logging
import threading
import time
import uuid
from datetime import datetime

from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app import clock
from app.config import get_settings
from app.infrastructure.database import session_scope
from app.infrastructure.redis import RedisLike
from app.models.audit import ActorTypeEnum
from app.models.alert import Alert, AlertLevelEnum, AlertStatusEnum
from app.models.security import RoleEnum, User
from app.services import delivery_service
from app.services.dispatch_schedule import DispatchSchedule, get_dispatch_schedule
from app.services.audit_service import record as audit_record

logger = logging.getLogger("app.alerts")

THRESHOLD = 0.5  # matches V1 / the frontend Alerts panel's severity cutoff


def level_for_severity(severity: float) -> AlertLevelEnum:
    if severity >= 0.85:
        return AlertLevelEnum.CRITICAL
    if severity >= 0.5:
        return AlertLevelEnum.HIGH
    if severity >= 0.3:
        return AlertLevelEnum.WARNING
    return AlertLevelEnum.INFO


def publish_if_worthy(
    db: Session,
    *,
    incident_id: uuid.UUID,
    agent_id: str,
    action: str | None,
    severity: float,
    target_agency_id: uuid.UUID | None,
    is_global: bool = False,
    redis_client: RedisLike | None = None,
) -> Alert | None:
    """Below-threshold recommendations are not alert-worthy at all — no row
    is written, matching V1's unconditional non-push below THRESHOLD."""
    if severity < THRESHOLD:
        return None

    dedup_key = f"{incident_id}:{agent_id}:{action}:{severity}"
    already_published = db.scalars(
        select(Alert).where(Alert.dedup_key == dedup_key, Alert.status == AlertStatusEnum.PUBLISHED)
    ).first()

    alert = Alert(
        incident_id=incident_id,
        level=level_for_severity(severity),
        message=f"{agent_id}: {action}",
        target_agency_id=target_agency_id,
        is_global=is_global,
        dedup_key=dedup_key,
        status=AlertStatusEnum.SUPPRESSED if already_published else AlertStatusEnum.PUBLISHED,
    )
    db.add(alert)
    db.flush()
    if not already_published:
        delivery_service.create_deliveries(db, alert)
    db.commit()

    if already_published:
        return alert

    delivery_service.broadcast(alert, "alert_created", redis_client=redis_client)
    return alert


def queue_for_approval(
    db: Session,
    *,
    recommendation_id: uuid.UUID,
    incident_id: uuid.UUID,
    severity: float,
    recipients: list[dict],
    message: str,
    deliver_after: datetime,
) -> list[Alert]:
    """One QUEUED alert per recipient of an approved recommendation. Each
    recipient dict carries `agency_id` (None + `is_global` for "all agencies").
    Nothing is published here: `deliver_due` sends them once the undo window
    is over. The caller commits."""
    alerts = []
    for recipient in recipients:
        alert = Alert(
            incident_id=incident_id,
            level=level_for_severity(severity),
            message=f"{message} (to {recipient['name']})",
            target_agency_id=recipient.get("agency_id"),
            is_global=bool(recipient.get("is_global")),
            dedup_key=f"approval:{recommendation_id}:{recipient['id']}:{deliver_after.isoformat()}",
            status=AlertStatusEnum.QUEUED,
            recommendation_id=recommendation_id,
            deliver_after=deliver_after,
        )
        db.add(alert)
        alerts.append(alert)
    db.flush()
    for alert in alerts:
        delivery_service.create_deliveries(db, alert)
    get_dispatch_schedule().request(deliver_after)
    return alerts


def cancel_queued(db: Session, recommendation_id: uuid.UUID) -> int:
    """Cancel this recommendation's not-yet-delivered alerts. The caller commits."""
    queued = db.scalars(
        select(Alert).where(Alert.recommendation_id == recommendation_id, Alert.status == AlertStatusEnum.QUEUED)
    ).all()
    for alert in queued:
        alert.status = AlertStatusEnum.CANCELLED
        delivery_service.cancel_for_alert(db, alert)
    return len(queued)


def deliver_due(db: Session, redis_client: RedisLike | None = None) -> int:
    """Publish every QUEUED alert whose undo window has passed, and audit it."""
    now = clock.now()
    queued = db.scalars(select(Alert).where(Alert.status == AlertStatusEnum.QUEUED)).all()
    due = [a for a in queued if a.deliver_after is not None and clock.aware(a.deliver_after) <= now]
    for alert in due:
        alert.status = AlertStatusEnum.PUBLISHED
        delivery_service.on_published(db, alert)
        db.commit()
        delivery_service.broadcast(alert, "alert_created", redis_client=redis_client)
        audit_record(
            db, actor_type=ActorTypeEnum.SYSTEM, actor_id="alert_dispatcher", action="alert_sent",
            agency_id=alert.target_agency_id, incident_id=alert.incident_id,
            recommendation_id=alert.recommendation_id,
            metadata={"alert_id": str(alert.id), "message": alert.message, "level": alert.level.value},
        )
    return len(due)


def next_due_at(db: Session) -> datetime | None:
    """Earliest time the dispatcher has work: a held alert's undo window
    ending, or an email/webhook delivery's next attempt."""
    alert_due = db.scalar(select(func.min(Alert.deliver_after)).where(Alert.status == AlertStatusEnum.QUEUED))
    delivery_due = delivery_service.next_attempt_at(db)
    candidates = [clock.aware(t) for t in (alert_due, delivery_due) if t is not None]
    return min(candidates) if candidates else None


class AlertDispatcher:
    """Runs `deliver_due` + `process_due`, but only touches the database when
    the schedule says something is due, on the first tick after start-up, or
    once per `sweep_seconds` as a safety net. Everything else is an in-memory
    check, so an idle platform lets a scale-to-zero database suspend."""

    def __init__(self, *, session_factory=session_scope, schedule: DispatchSchedule | None = None,
                 sweep_seconds: float | None = None, monotonic=time.monotonic):
        self.session_factory = session_factory
        self.schedule = schedule or get_dispatch_schedule()
        self.sweep_seconds = get_settings().alert_sweep_interval_seconds if sweep_seconds is None else sweep_seconds
        self._monotonic = monotonic
        self._last_pass: float | None = None

    def tick(self) -> bool:
        """One loop iteration. Returns True if it queried the database."""
        due = self.schedule.take_if_due(clock.now())
        sweep = self._last_pass is None or self._monotonic() - self._last_pass >= self.sweep_seconds
        if not (due or sweep):
            return False
        self._last_pass = self._monotonic()
        with self.session_factory() as db:
            deliver_due(db)
            delivery_service.process_due(db)
            self.schedule.request(next_due_at(db))
        return True


def _dispatch_loop(stop_event: threading.Event, interval: float, dispatcher: AlertDispatcher) -> None:
    while not stop_event.wait(interval):
        try:
            dispatcher.tick()
        except Exception:  # noqa: BLE001 - keep the dispatcher alive
            logger.exception("alert dispatch failed")


def start_alert_dispatcher_thread() -> threading.Event:
    stop_event = threading.Event()
    interval = get_settings().alert_dispatch_interval_seconds
    threading.Thread(target=_dispatch_loop, args=(stop_event, interval, AlertDispatcher()), daemon=True).start()
    return stop_event


def list_for_user(db: Session, user: User) -> list[Alert]:
    # Queued alerts are not delivered yet and cancelled ones never will be.
    stmt = select(Alert).where(Alert.status.notin_([AlertStatusEnum.QUEUED, AlertStatusEnum.CANCELLED]))
    if user.role != RoleEnum.ADMIN:
        stmt = stmt.where(or_(Alert.target_agency_id == user.agency_id, Alert.is_global.is_(True)))
    return list(db.scalars(stmt.order_by(Alert.created_at.desc())))
