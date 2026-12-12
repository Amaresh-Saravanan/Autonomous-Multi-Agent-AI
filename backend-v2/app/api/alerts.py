"""Alerts page (Phase 21 + Alerts page contract), agency-filtered.

Each alert keeps its original fields (id, incident_id, level, message,
status, created_at) and adds readable context, acknowledgement and delivery
state. Other agencies' alerts are 404, never 403."""

import re
import uuid
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.config import get_settings
from app.errors import ConflictError, NotFoundError, ValidationError
from app.geo import distance_km
from app.incidents import describe
from app.infrastructure.database import get_db
from app.models.alert import Alert, AlertLevelEnum, AlertStatusEnum
from app.models.audit import ActorTypeEnum
from app.models.incident import Incident
from app.models.notification import AlertDelivery, DeliveryStatusEnum
from app.models.recommendation import Recommendation
from app.models.resource import Ambulance, Hospital, RescueTeam, Shelter
from app.models.security import RoleEnum, User
from app.recommendations.command_view import title_for
from app.security.permissions import require_role
from app.services import delivery_service
from app.services.alert_service import list_for_user
from app.services.audit_service import record as audit_record

router = APIRouter(prefix="/api/v1/alerts", tags=["alerts"])

SEVERITY_BY_LEVEL = {
    AlertLevelEnum.CRITICAL: "critical",
    AlertLevelEnum.HIGH: "high",
    AlertLevelEnum.WARNING: "medium",
    AlertLevelEnum.INFO: "low",
}
_SINCE = re.compile(r"^(\d+)([mhd])$")
_HIDDEN = (AlertStatusEnum.QUEUED, AlertStatusEnum.CANCELLED)


def _since_cutoff(since: str | None):
    if since is None:
        return None
    match = _SINCE.match(since.strip())
    if not match:
        raise ValidationError("since must look like 30m, 24h or 7d")
    amount, unit = int(match.group(1)), match.group(2)
    return clock.now() - timedelta(**{{"m": "minutes", "h": "hours", "d": "days"}[unit]: amount})


def _visible(user: User, alert: Alert) -> bool:
    if alert.status in _HIDDEN:
        return False
    return user.role == RoleEnum.ADMIN or alert.is_global or alert.target_agency_id == user.agency_id


def _get_visible(db: Session, alert_id: uuid.UUID, user: User) -> Alert:
    alert = db.get(Alert, alert_id)
    if alert is None or not _visible(user, alert):
        raise NotFoundError(f"Alert {alert_id} not found")
    return alert


def _deliveries_by_alert(db: Session, alert_ids: list[uuid.UUID]) -> dict[uuid.UUID, list[AlertDelivery]]:
    rows = db.scalars(select(AlertDelivery).where(AlertDelivery.alert_id.in_(alert_ids))).all() if alert_ids else []
    out: dict[uuid.UUID, list[AlertDelivery]] = {}
    for row in rows:
        out.setdefault(row.alert_id, []).append(row)
    return out


def _filtered(db: Session, user: User, *, severity, unacknowledged, delivery_failed, since) -> tuple[list, dict]:
    cutoff = _since_cutoff(since)
    alerts = list_for_user(db, user)
    if cutoff is not None:
        alerts = [a for a in alerts if clock.aware(a.created_at) >= cutoff]
    deliveries = _deliveries_by_alert(db, [a.id for a in alerts])
    if severity is not None:
        alerts = [a for a in alerts if SEVERITY_BY_LEVEL[a.level] == severity]
    if unacknowledged:
        alerts = [a for a in alerts if a.acknowledged_at is None]
    if delivery_failed:
        alerts = [a for a in alerts if any(d.status == DeliveryStatusEnum.FAILED for d in deliveries.get(a.id, []))]
    return alerts, deliveries


class _Context:
    """Distance to the nearest named place and resources in range."""

    def __init__(self, db: Session):
        self.radius = get_settings().resources_in_range_km
        self.points = get_settings().poller_points_list
        self.resources = [
            (r.latitude, r.longitude)
            for model in (Hospital, Shelter, RescueTeam, Ambulance)
            for r in db.scalars(select(model))
        ]

    def line(self, incident: Incident | None) -> str:
        if incident is None or incident.latitude is None or incident.longitude is None:
            return "location unknown"
        lat, lon = incident.latitude, incident.longitude
        parts = []
        if self.points:
            name, plat, plon = min(self.points, key=lambda p: distance_km(lon, lat, p[2], p[1]))
            parts.append(f"{distance_km(lon, lat, plon, plat):.0f} km from {name}")
        in_range = sum(1 for rlat, rlon in self.resources if distance_km(lon, lat, rlon, rlat) <= self.radius)
        parts.append(f"{in_range} resource{'s' if in_range != 1 else ''} in range" if in_range
                     else "no registered resources in region")
        return " · ".join(parts)


def _serialize(db: Session, alerts: list[Alert], deliveries: dict) -> list[dict]:
    incident_ids = {a.incident_id for a in alerts}
    incidents = {i.id: i for i in db.scalars(select(Incident).where(Incident.id.in_(incident_ids)))} if incident_ids else {}
    info = describe.describe_incidents(db, list(incidents.values()))
    rec_ids = {a.recommendation_id for a in alerts if a.recommendation_id}
    recs = {r.id: r for r in db.scalars(select(Recommendation).where(Recommendation.id.in_(rec_ids)))} if rec_ids else {}
    ackers = {a.acknowledged_by_user_id for a in alerts if a.acknowledged_by_user_id}
    emails = {u.id: u.email for u in db.scalars(select(User).where(User.id.in_(ackers)))} if ackers else {}
    context = _Context(db)

    out = []
    for a in alerts:
        inc_info = info.get(a.incident_id)
        rec = recs.get(a.recommendation_id) if a.recommendation_id else None
        out.append({
            # Original fields, unchanged for existing clients.
            "id": str(a.id), "incident_id": str(a.incident_id), "level": a.level.value,
            "message": a.message, "status": a.status.value, "created_at": clock.aware(a.created_at).isoformat(),
            # Alerts page fields.
            "severity": SEVERITY_BY_LEVEL[a.level],
            "hazard": inc_info.hazard if inc_info else "other",
            "title": title_for(rec) if rec else (inc_info.title if inc_info else a.message),
            "source": inc_info.source if inc_info else None,
            "place": inc_info.place if inc_info else None,
            "context": context.line(incidents.get(a.incident_id)),
            "acknowledged_by": emails.get(a.acknowledged_by_user_id),
            "acknowledged_at": clock.aware(a.acknowledged_at).isoformat() if a.acknowledged_at else None,
            "channels": delivery_service.channel_summary(deliveries.get(a.id, [])),
            "incident": {"id": str(a.incident_id), "code": inc_info.code if inc_info else None,
                         "event_count": inc_info.event_count if inc_info else 0},
            "recommendation": {"id": str(rec.id), "status": rec.status.value.lower()} if rec else None,
        })
    return out


@router.get("")
def list_alerts(
    severity: Literal["critical", "high", "medium", "low"] | None = None,
    unacknowledged: bool = False,
    delivery_failed: bool = False,
    since: str | None = Query(None, description="30m, 24h, 7d"),
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> list[dict]:
    alerts, deliveries = _filtered(db, user, severity=severity, unacknowledged=unacknowledged,
                                   delivery_failed=delivery_failed, since=since)
    return _serialize(db, alerts, deliveries)


@router.get("/counts")
def alert_counts(
    since: str | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> dict:
    alerts, deliveries = _filtered(db, user, severity=None, unacknowledged=False, delivery_failed=False, since=since)
    return {
        "all": len(alerts),
        "critical": sum(SEVERITY_BY_LEVEL[a.level] == "critical" for a in alerts),
        "high": sum(SEVERITY_BY_LEVEL[a.level] == "high" for a in alerts),
        "unacknowledged": sum(a.acknowledged_at is None for a in alerts),
        "delivery_failed": sum(
            any(d.status == DeliveryStatusEnum.FAILED for d in deliveries.get(a.id, [])) for a in alerts
        ),
    }


@router.get("/{alert_id}/deliveries")
def alert_deliveries(
    alert_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> list[dict]:
    alert = _get_visible(db, alert_id, user)
    rows = db.scalars(
        select(AlertDelivery).where(AlertDelivery.alert_id == alert.id)
        .order_by(AlertDelivery.recipient, AlertDelivery.channel)
    ).all()
    return [{
        "recipient": d.recipient, "channel": d.channel.value, "status": d.status.value,
        "attempt": d.attempt, "max_attempts": d.max_attempts, "error_code": d.error_code,
        "last_attempt_at": clock.aware(d.last_attempt_at).isoformat() if d.last_attempt_at else None,
    } for d in rows]


@router.post("/{alert_id}/acknowledge")
def acknowledge_alert(
    alert_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> dict:
    """Viewers may acknowledge their own agency's (and global) alerts;
    operators and admins likewise, admins any. Repeating it is a no-op."""
    alert = _get_visible(db, alert_id, user)
    if alert.acknowledged_at is None:
        alert.acknowledged_by_user_id = user.id
        alert.acknowledged_at = clock.now()
        db.commit()
        audit_record(
            db, actor_type=ActorTypeEnum.USER, actor_id=user.email, action="alert_acknowledged",
            agency_id=user.agency_id, incident_id=alert.incident_id, recommendation_id=alert.recommendation_id,
            metadata={"alert_id": str(alert.id), "role": user.role.value},
        )
        delivery_service.broadcast(alert, "alert_acknowledged", {"acknowledged_by": user.email})
    return _serialize(db, [alert], _deliveries_by_alert(db, [alert.id]))[0]


@router.post("/{alert_id}/retry")
def retry_alert(
    alert_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    alert = _get_visible(db, alert_id, user)
    requeued = delivery_service.retry_failed(db, alert)
    if not requeued:
        raise ConflictError("This alert has no failed deliveries to retry")
    db.commit()
    audit_record(
        db, actor_type=ActorTypeEnum.USER, actor_id=user.email, action="alert_retry",
        agency_id=user.agency_id, incident_id=alert.incident_id, recommendation_id=alert.recommendation_id,
        metadata={"alert_id": str(alert.id), "deliveries_requeued": requeued},
    )
    delivery_service.broadcast(alert, "delivery_status", {"status": "queued", "requeued": requeued})
    return {"alert_id": str(alert.id), "requeued": requeued}
