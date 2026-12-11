"""Decision trail for one recommendation: the evidence that came in, the
agent runs that led to it, and what humans (and the alert dispatcher) did
with it, oldest first. Built from events, agent_runs and the audit log."""

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.incidents import describe
from app.models.agent import AgentRun, AgentStatusEnum
from app.models.audit import AuditLog
from app.models.incident import Event
from app.models.recommendation import Recommendation, RecommendationStatusEnum
from app.recommendations.command_view import title_for

AGENT_NAMES = {
    "AG-1": "Detection agent",
    "AG-2": "Risk agent",
    "AG-3": "Rescue agent",
    "AG-4": "Medical agent",
    "AG-5": "Resource agent",
    "AG-6": "Route agent",
    "AG-7": "Citizen agent",
    "AG-8": "Situation agent",
}
_FEED_NAMES = {
    "usgs": "USGS feed", "gdacs": "GDACS feed", "open_meteo": "Open-Meteo feed",
    "device": "Sensor", "citizen": "Citizen",
}
WAITING = "Now: waiting for operator"


def agent_name(agent_id: str) -> str:
    return AGENT_NAMES.get(agent_id, agent_id)


def _run_text(run: AgentRun) -> str:
    if run.status == AgentStatusEnum.FAILED:
        return "Failed; the chain continued without it."
    if run.fallback_used:
        return "Ran on its rule-based fallback."
    if run.confidence is not None:
        return f"Assessed the incident (confidence {run.confidence:.2f})."
    return "Assessed the incident."


def _audit_text(row: AuditLog) -> tuple[str, str] | None:
    meta = row.metadata_json or {}
    operator = f"Operator {row.actor_id}"
    if row.action == "recommendation_approve":
        return operator, "Approved."
    if row.action == "recommendation_reject":
        return operator, f"Rejected: {meta['reason']}" if meta.get("reason") else "Rejected."
    if row.action == "recommendation_override":
        return operator, "Overrode the recommendation."
    if row.action == "recommendation_undo":
        return operator, f"Undid the {meta.get('previous_status', 'earlier')} decision."
    if row.action == "alert_sent":
        return "System", f"Alert sent: {meta.get('message', '')}".rstrip(": ")
    return None


def build_trail(db: Session, rec: Recommendation) -> list[dict]:
    entries: list[tuple] = []  # (time, order, actor, text)

    evidence_ids = []
    for raw in rec.evidence_json or []:
        try:
            evidence_ids.append(uuid.UUID(str(raw)))
        except ValueError:
            continue
    if evidence_ids:
        for event in db.scalars(select(Event).where(Event.id.in_(evidence_ids))):
            actor = _FEED_NAMES.get(describe.origin_of(event), "Sensor")
            entries.append((clock.aware(event.received_at), 0, actor, f"Reported {describe.source_summary(event)}."))

    created = clock.aware(rec.created_at)
    runs = db.scalars(
        select(AgentRun).where(AgentRun.incident_id == rec.incident_id, AgentRun.agent_id != rec.agent_id)
    ).all()
    for run in runs:
        ran_at = clock.aware(run.created_at)
        if ran_at > created:
            continue  # later agents in the chain did not inform this one
        if evidence_ids and run.event_id is not None and run.event_id not in evidence_ids:
            continue  # a run triggered by unrelated evidence
        entries.append((ran_at, 1, agent_name(run.agent_id), _run_text(run)))

    entries.append((created, 2, agent_name(rec.agent_id), f"Recommended: {title_for(rec)}."))

    for row in db.scalars(select(AuditLog).where(AuditLog.recommendation_id == rec.id)):
        described = _audit_text(row)
        if described:
            entries.append((clock.aware(row.timestamp), 3, *described))

    entries.sort(key=lambda e: (e[0], e[1]))
    trail = [{"time": t, "actor": actor, "text": text} for t, _, actor, text in entries]
    if rec.status == RecommendationStatusEnum.PENDING:
        trail.append({"time": clock.now(), "actor": "System", "text": WAITING})
    return trail
