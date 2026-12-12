"""Command page support: activity feed and headline summary."""

from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.infrastructure.database import get_db
from app.models.alert import Alert, AlertStatusEnum
from app.models.audit import ActorTypeEnum, AuditLog
from app.models.incident import Incident, IncidentStatusEnum
from app.models.recommendation import Recommendation, RecommendationStatusEnum
from app.models.resource import Ambulance, AmbulanceStatusEnum, Hospital, RescueTeam, RescueTeamStatusEnum, Shelter
from app.models.security import RoleEnum, User
from app.recommendations import command_view, service
from app.security.permissions import require_role

router = APIRouter(prefix="/api/v1", tags=["command"])

ACTIVITY_ACTIONS = (
    "recommendation_approve",
    "recommendation_reject",
    "recommendation_override",
    "recommendation_undo",
    "alert_sent",
    "poller_run",
    "recommendation_created",  # kept only when the agent ran on its fallback
)
_SCAN_LIMIT = 1000  # most recent audit rows considered for one feed

_POLLER_LABELS = {"open_meteo": "Open-Meteo weather", "usgs": "USGS earthquake", "gdacs": "GDACS disaster alert"}
_CLOSED_INCIDENTS = (IncidentStatusEnum.RESOLVED, IncidentStatusEnum.CLOSED)


def _actor(row: AuditLog) -> str:
    if row.actor_type == ActorTypeEnum.USER:
        return row.actor_id
    if row.actor_type == ActorTypeEnum.AGENT:
        return row.actor_id
    return "System"


def _sentence(row: AuditLog, title: str | None) -> str | None:
    meta = row.metadata_json or {}
    quoted = f'"{title}"' if title else "a recommendation"
    action = row.action
    if action == "recommendation_approve":
        return f"{row.actor_id} approved {quoted}."
    if action == "recommendation_reject":
        reason = meta.get("reason")
        return f"{row.actor_id} rejected {quoted}" + (f": {reason}" if reason else ".")
    if action == "recommendation_override":
        return f"{row.actor_id} overrode {quoted}."
    if action == "recommendation_undo":
        return f"{row.actor_id} undid the {meta.get('previous_status', 'earlier')} decision on {quoted}."
    if action == "alert_sent":
        return f"Alert sent: {meta.get('message') or quoted}"
    if action == "poller_run":
        label = _POLLER_LABELS.get(meta.get("source"), meta.get("source", "Data"))
        if meta.get("error"):
            return f"{label} feed could not be polled."
        n = meta.get("ingested", 0)
        return f"{label} feed added {n} new event{'s' if n != 1 else ''}."
    if action == "recommendation_created" and meta.get("fallback_used"):
        return f"{row.actor_id} ran on its rule-based fallback for {quoted}."
    return None


def _visible_activity(user: User, row: AuditLog, rec: Recommendation | None) -> bool:
    if user.role == RoleEnum.ADMIN:
        return True
    if rec is not None:
        return service.visible_to(user, rec)
    return row.agency_id is None or row.agency_id == user.agency_id


@router.get("/activity")
def activity(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> list[dict]:
    """Plain-sentence feed from the audit log, newest first: decisions,
    undo, alerts sent, poller updates and agent fallback runs."""
    rows = db.scalars(
        select(AuditLog).where(AuditLog.action.in_(ACTIVITY_ACTIONS))
        .order_by(AuditLog.timestamp.desc()).limit(_SCAN_LIMIT)
    ).all()
    rec_ids = {r.recommendation_id for r in rows if r.recommendation_id}
    recs = {r.id: r for r in db.scalars(select(Recommendation).where(Recommendation.id.in_(rec_ids)))} if rec_ids else {}

    feed = []
    for row in rows:
        rec = recs.get(row.recommendation_id) if row.recommendation_id else None
        if not _visible_activity(user, row, rec):
            continue
        text = _sentence(row, command_view.title_for(rec) if rec else None)
        if text is None:
            continue
        feed.append({"time": clock.aware(row.timestamp), "actor": _actor(row), "text": text})
        if len(feed) >= limit:
            break
    return feed


@router.get("/command/summary")
def command_summary(db: Session = Depends(get_db), user: User = Depends(require_role(RoleEnum.VIEWER))) -> dict:
    """Headline numbers for the Command page. Incidents and resources are
    platform-wide (as /incidents and /resources are); decisions and alerts are
    scoped to what the caller can see."""
    open_incidents = db.scalars(select(Incident).where(Incident.status.notin_(_CLOSED_INCIDENTS))).all()
    levels = [command_view.severity_label(i.severity) for i in open_incidents]

    pending = [
        r for r in service.list_for_user(db, user)
        if r.status == RecommendationStatusEnum.PENDING
    ]

    start_of_day = clock.now().replace(hour=0, minute=0, second=0, microsecond=0)
    alert_stmt = select(Alert).where(Alert.status == AlertStatusEnum.PUBLISHED)
    alerts = [
        a for a in db.scalars(alert_stmt).all()
        if clock.aware(a.created_at) >= start_of_day
        and (user.role == RoleEnum.ADMIN or a.is_global or a.target_agency_id == user.agency_id)
    ]

    hospitals = db.scalars(select(Hospital)).all()
    shelters = db.scalars(select(Shelter)).all()
    teams = db.scalars(select(RescueTeam)).all()
    ambulances = db.scalars(select(Ambulance)).all()
    return {
        "critical_open": levels.count("critical"),
        "high_open": levels.count("high"),
        "pending_decisions": len(pending),
        "alerts_today": len(alerts),
        "resources": {
            "beds_free": sum(h.beds_free for h in hospitals),
            "beds_total": sum(h.beds_total for h in hospitals),
            "shelter_free": sum(max(0, s.capacity - s.occupied) for s in shelters),
            "shelter_total": sum(s.capacity for s in shelters),
            "teams_ready": sum(1 for t in teams if t.status == RescueTeamStatusEnum.AVAILABLE),
            "teams_total": len(teams),
            "ambulances_available": sum(1 for a in ambulances if a.status == AmbulanceStatusEnum.AVAILABLE),
        },
    }

