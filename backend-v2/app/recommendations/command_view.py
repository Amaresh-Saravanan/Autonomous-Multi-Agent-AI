"""Readable "Command page" view of recommendations: plain-sentence titles,
severity labels, labelled evidence and named recipients. Pure presentation
over the stored row; nothing here changes what the agents decided."""

import re
import uuid
from datetime import datetime

from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.incidents import describe
from app.models.incident import Event, Incident
from app.models.notification import AgencyChannel
from app.models.recommendation import Recommendation, RecommendationStatusEnum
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


def rationale_for(rec: Recommendation) -> str:
    """The agent's reasoning as plain sentences: priority tags like
    "[critical]" dropped, whitespace collapsed, ending with a full stop."""
    text = re.sub(r"^\[\w+\]\s*", "", " ".join((rec.reasoning or "").split()))
    if not text:
        return title_for(rec) + "."
    return text if text[-1] in ".!?" else text + "."


def summary_for(rec: Recommendation, limit: int = 280) -> str:
    """First sentence of the rationale, capped at `limit` characters."""
    text = rationale_for(rec)
    first = re.split(r"(?<=[.!?])\s", text, maxsplit=1)[0]
    if len(first) > limit:
        first = first[: limit - 1].rsplit(" ", 1)[0] + "…"
    return first


def _evidence_events(db: Session, recs: list[Recommendation]) -> dict[str, Event]:
    """Every event cited as evidence by `recs`, by id string (one query)."""
    ids: set[uuid.UUID] = set()
    for rec in recs:
        for raw in rec.evidence_json or []:
            try:
                ids.add(uuid.UUID(str(raw)))
            except ValueError:
                continue
    events = db.scalars(select(Event).where(Event.id.in_(ids))).all() if ids else []
    return {str(e.id): e for e in events}


def _evidence(rec: Recommendation, events: dict[str, Event]) -> list[dict]:
    out = []
    for raw in rec.evidence_json or []:
        raw = str(raw)
        event = events.get(raw)
        if event is None:
            out.append({"id": raw, "label": "No direct evidence" if raw.startswith("no-") else "Event",
                        "source": None, "observed_at": None, "weight": 0.0})
            continue
        out.append({
            "id": raw, "label": describe.event_label(event), "source": describe.origin_of(event),
            "observed_at": clock.aware(event.received_at), "weight": describe.event_weight(event),
        })
    return out


def resources_used(rec: Recommendation) -> list[dict]:
    """What approving this would commit, read from the agent's details."""
    d = rec.details_json or {}
    out = []
    if isinstance(d.get("assigned_team"), dict):
        out.append({"type": "rescue_team", "count": 1, "label": d["assigned_team"].get("name", "Rescue team")})
    if isinstance(d.get("hospital"), dict):
        beds = int(d.get("casualty_estimate") or 0) or 1
        out.append({"type": "hospital_beds", "count": beds, "label": f"Beds at {d['hospital'].get('name', 'hospital')}"})
    if isinstance(d.get("ambulance"), dict):
        out.append({"type": "ambulance", "count": 1, "label": d["ambulance"].get("name") or "Ambulance"})
    if isinstance(d.get("shelter"), dict):
        out.append({"type": "shelter", "count": 1, "label": d["shelter"].get("name", "Shelter")})
        for item, qty in (d.get("needed") or {}).items():
            if qty:
                out.append({"type": f"supply_{item}", "count": int(qty), "label": item.replace("_", " ").capitalize()})
    return out


def alternatives_for(rec: Recommendation) -> list[dict]:
    alts = (rec.details_json or {}).get("alternatives") or []
    return [{"text": a["text"], "rejected_because": a["rejected_because"]}
            for a in alts if isinstance(a, dict) and "text" in a and "rejected_because" in a]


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


def channels_by_agency(db: Session, agency_ids: set) -> dict[uuid.UUID, list[AgencyChannel]]:
    ids = {a for a in agency_ids if a is not None}
    rows = db.scalars(
        select(AgencyChannel).where(AgencyChannel.agency_id.in_(ids), AgencyChannel.enabled.is_(True))
    ).all() if ids else []
    out: dict[uuid.UUID, list[AgencyChannel]] = {}
    for row in rows:
        out.setdefault(row.agency_id, []).append(row)
    return out


def with_channels(db: Session, recipients: list[dict]) -> list[dict]:
    """Expand recipients to one entry per channel ("Will notify"): console
    always, plus each enabled email/webhook channel of the recipient's agency
    (every agency's, for "All agencies"). Targets are never exposed."""
    if any(r.get("is_global") for r in recipients):
        agency_ids = set(db.scalars(select(Agency.id)))
    else:
        agency_ids = {r.get("agency_id") for r in recipients}
    channels = channels_by_agency(db, agency_ids)
    out = []
    for r in recipients:
        out.append({"id": r["id"], "name": r["name"], "channel": "console"})
        owners = agency_ids if r.get("is_global") else {r.get("agency_id")}
        for agency_id in owners:
            for ch in channels.get(agency_id, []):
                out.append({"id": r["id"], "name": r["name"], "channel": ch.channel.value})
    # One line per (recipient, channel) even if several addresses share a channel.
    seen, unique = set(), []
    for entry in out:
        key = (entry["id"], entry["channel"])
        if key not in seen:
            seen.add(key)
            unique.append(entry)
    return unique


class Item(BaseModel):
    id: uuid.UUID
    incident_id: uuid.UUID
    incident: dict | None
    agent_id: str
    kind: str
    title: str
    summary: str
    rationale: str
    severity: str
    severity_score: float
    confidence: float
    evidence: list[dict]
    resources_used: list[dict]
    alternatives: list[dict]
    recipients: list[dict]
    status: str
    decided_by: str | None
    decided_at: datetime | None
    reject_reason: str | None
    created_at: datetime
    age_seconds: int


def sort_key(rec: Recommendation):
    """Pending first, then highest severity, then newest."""
    created = clock.aware(rec.created_at)
    return (rec.status != RecommendationStatusEnum.PENDING, -(rec.severity or 0.0), -created.timestamp())


def to_items(db: Session, recs: list[Recommendation]) -> list[Item]:
    events = _evidence_events(db, recs)
    incident_ids = {r.incident_id for r in recs}
    incidents = list(db.scalars(select(Incident).where(Incident.id.in_(incident_ids)))) if incident_ids else []
    info = describe.describe_incidents(db, incidents)
    now = clock.now()
    decider_ids = {r.decided_by_user_id for r in recs if r.decided_by_user_id}
    deciders = {u.id: u.email for u in db.scalars(select(User).where(User.id.in_(decider_ids)))} if decider_ids else {}
    items = []
    for rec in recs:
        status = rec.status.value.lower()
        incident_info = info.get(rec.incident_id)
        items.append(Item(
            id=rec.id,
            incident_id=rec.incident_id,
            incident=incident_info.brief() if incident_info else None,
            agent_id=rec.agent_id,
            kind=kind_of(rec.action),
            title=title_for(rec),
            summary=summary_for(rec),
            rationale=rationale_for(rec),
            severity=severity_label(rec.severity),
            severity_score=round(max(0.0, min(1.0, rec.severity or 0.0)), 3),
            confidence=max(0.0, min(1.0, rec.confidence or 0.0)),
            evidence=_evidence(rec, events),
            resources_used=resources_used(rec),
            alternatives=alternatives_for(rec),
            recipients=with_channels(db, recipients_for(db, rec)),
            status=status,
            decided_by=deciders.get(rec.decided_by_user_id),
            decided_at=rec.decided_at,
            reject_reason=rec.decision_reason if status == "rejected" else None,
            created_at=rec.created_at,
            age_seconds=max(0, int((now - clock.aware(rec.created_at)).total_seconds())),
        ))
    return items


def filter_recs(recs: list[Recommendation], *, status: str, severity: str | None) -> list[Recommendation]:
    """Filter, then order pending first, highest severity, newest."""
    if status != "all":
        recs = [r for r in recs if r.status.value.lower() == status]
    if severity is not None:
        recs = [r for r in recs if severity_label(r.severity) == severity]
    return sorted(recs, key=sort_key)
