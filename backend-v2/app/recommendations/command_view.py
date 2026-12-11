"""Readable "Command page" view of recommendations: plain-sentence titles,
severity labels, labelled evidence and named recipients. Pure presentation
over the stored row; nothing here changes what the agents decided."""

import uuid
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.incident import Event
from app.models.recommendation import Recommendation
from app.models.security import Agency, User
from app.recommendations.service import GLOBAL_AGENTS

SEVERITY_LEVELS = ("critical", "high", "medium", "low")
STATUS_FILTERS = ("pending", "approved", "rejected", "all")

# Same cut-offs as alert levels (app/services/alert_service.level_for_severity).
_SEVERITY_FLOORS = (("critical", 0.85), ("high", 0.5), ("medium", 0.3))

# Which `details` key names the resource an agent acts on (mirrors
# service._RESOURCE_KEY_BY_AGENT); that resource is the recipient.
_RESOURCE_KEY_BY_AGENT = {"AG-3": "assigned_team", "AG-4": "hospital", "AG-5": "shelter", "AG-6": "destination"}

_ESCALATIONS = {
    "location_unavailable": "Escalate: the incident location is unknown",
    "no_shelters_registered": "Escalate: no shelters are registered",
}

_IOT_METRIC_LABELS = {
    "water_level": "Water-level sensor",
    "rainfall": "Rain gauge",
    "rain": "Rain gauge",
    "wind_speed": "Wind sensor",
    "temperature": "Temperature sensor",
    "seismic": "Seismic sensor",
}

_SOURCE_LABELS = {
    "weather": "Weather report",
    "satellite": "Satellite image",
    "citizen": "Citizen report",
}

ALL_AGENCIES = {"id": "all", "name": "All agencies", "agency_id": None, "is_global": True}


def severity_label(severity: float | None) -> str:
    value = severity or 0.0
    for label, floor in _SEVERITY_FLOORS:
        if value >= floor:
            return label
    return "low"


def _humanize(text: str) -> str:
    words = text.replace("_", " ").replace("-", " ").strip()
    return words[:1].upper() + words[1:] if words else "Recommendation"


def kind_of(action: str) -> str:
    return (action or "none").split(":", 1)[0]


def title_for(rec: Recommendation) -> str:
    action = rec.action or "none"
    kind, _, arg = action.partition(":")
    details = rec.details_json or {}
    resource = details.get(_RESOURCE_KEY_BY_AGENT.get(rec.agent_id, ""), {}) or {}
    name = resource.get("name") if isinstance(resource, dict) else None

    if kind == "dispatch":
        return f"Dispatch {name}" if name else "Dispatch a rescue team"
    if kind == "allocate":
        return f"Prepare {name} for casualties" if name else "Reserve hospital capacity"
    if kind == "allocate_shelter":
        return f"Open {name} for evacuees" if name else "Open a shelter for evacuees"
    if kind == "route":
        if arg == "detour_required":
            return "Plan a detour route"
        return f"Route responders to {name}" if name else "Route responders to safety"
    if kind == "escalate":
        return _ESCALATIONS.get(arg, f"Escalate: {_humanize(arg).lower()}" if arg else "Escalate to a supervisor")
    return {
        "monitor": "Keep monitoring the situation",
        "raise_severity": "Raise the incident severity",
        "estimate_damage": "Review the damage estimate",
        "summarize": "Situation summary",
    }.get(kind, _humanize(action))


def summary_for(rec: Recommendation, limit: int = 280) -> str:
    text = " ".join((rec.reasoning or "").split())
    if not text:
        return title_for(rec) + "."
    if len(text) > limit:
        text = text[: limit - 1].rsplit(" ", 1)[0] + "…"
    return text


def _event_label(event: Event) -> str:
    if event.source_type == "iot":
        metric = str((event.payload or {}).get("metric", "")).lower()
        return _IOT_METRIC_LABELS.get(metric, f"{_humanize(metric)} sensor" if metric and metric != "unknown" else "IoT sensor")
    return _SOURCE_LABELS.get(event.source_type, f"{_humanize(event.source_type)} feed")


def evidence_labels(db: Session, recs: list[Recommendation]) -> dict[str, str]:
    """Readable label for every evidence id cited by `recs` (one query)."""
    ids: set[uuid.UUID] = set()
    for rec in recs:
        for raw in rec.evidence_json or []:
            try:
                ids.add(uuid.UUID(str(raw)))
            except ValueError:
                continue
    events = db.scalars(select(Event).where(Event.id.in_(ids))).all() if ids else []
    return {str(e.id): _event_label(e) for e in events}


def _evidence(rec: Recommendation, labels: dict[str, str]) -> list[dict]:
    out = []
    for raw in rec.evidence_json or []:
        raw = str(raw)
        if raw.startswith("no-"):
            label = "No direct evidence"
        else:
            label = labels.get(raw, "Event")
        out.append({"id": raw, "label": label})
    return out


def recipients_for(db: Session, rec: Recommendation) -> list[dict]:
    """Who an approval notifies: the resource the agent picked (with its
    owning agency), else the recommendation's agency, else every agency for
    situation-level (global) outputs. Internal keys: agency_id, is_global."""
    details = rec.details_json or {}
    resource = details.get(_RESOURCE_KEY_BY_AGENT.get(rec.agent_id, ""))
    if isinstance(resource, dict) and resource.get("id"):
        agency_id = resource.get("agency_id")
        return [{
            "id": str(resource["id"]),
            "name": resource.get("name") or _humanize(str(resource["id"])),
            "agency_id": uuid.UUID(str(agency_id)) if agency_id else rec.target_agency_id,
            "is_global": False,
        }]
    if rec.target_agency_id is not None:
        agency = db.get(Agency, rec.target_agency_id)
        if agency is not None:
            return [{"id": str(agency.id), "name": agency.name, "agency_id": agency.id, "is_global": False}]
    if rec.is_global or rec.agent_id in GLOBAL_AGENTS:
        return [dict(ALL_AGENCIES)]
    return []


class Item(BaseModel):
    id: uuid.UUID
    incident_id: uuid.UUID
    agent_id: str
    kind: str
    title: str
    summary: str
    severity: str
    confidence: float
    evidence: list[dict]
    recipients: list[dict]
    status: str
    decided_by: str | None
    decided_at: datetime | None
    reject_reason: str | None
    created_at: datetime


def to_items(db: Session, recs: list[Recommendation]) -> list[Item]:
    labels = evidence_labels(db, recs)
    decider_ids = {r.decided_by_user_id for r in recs if r.decided_by_user_id}
    deciders = {u.id: u.email for u in db.scalars(select(User).where(User.id.in_(decider_ids)))} if decider_ids else {}
    items = []
    for rec in recs:
        status = rec.status.value.lower()
        items.append(Item(
            id=rec.id,
            incident_id=rec.incident_id,
            agent_id=rec.agent_id,
            kind=kind_of(rec.action),
            title=title_for(rec),
            summary=summary_for(rec),
            severity=severity_label(rec.severity),
            confidence=max(0.0, min(1.0, rec.confidence or 0.0)),
            evidence=_evidence(rec, labels),
            recipients=[{"id": r["id"], "name": r["name"]} for r in recipients_for(db, rec)],
            status=status,
            decided_by=deciders.get(rec.decided_by_user_id),
            decided_at=rec.decided_at,
            reject_reason=rec.decision_reason if status == "rejected" else None,
            created_at=rec.created_at,
        ))
    return items


def filter_recs(recs: list[Recommendation], *, status: str, severity: str | None) -> list[Recommendation]:
    if status != "all":
        recs = [r for r in recs if r.status.value.lower() == status]
    if severity is not None:
        recs = [r for r in recs if severity_label(r.severity) == severity]
    return recs
