"""Recommendation read + human-decision endpoints (Phase 17/18)."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends
from pydantic import BaseModel, field_validator
from sqlalchemy.orm import Session

from app.errors import AuthorizationError
from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum
from app.models.incident import Incident
from app.models.security import RoleEnum, User
from app.recommendations import command_view, service
from app.recommendations.trail import build_trail
from app.recommendations.schemas import RecommendationDecision, RecommendationResponse
from app.security.permissions import ROLE_RANK, require_role
from app.services.audit_service import record as audit_record

router = APIRouter(prefix="/api/v1/recommendations", tags=["recommendations"])


@router.get("")
def list_recommendations(
    incident_id: uuid.UUID | None = None,
    status: Literal["pending", "approved", "rejected", "all"] | None = None,
    severity: Literal["critical", "high", "medium", "low"] | None = None,
    view: Literal["command"] | None = None,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> list[RecommendationResponse] | list[command_view.Item]:
    """Default: the original console shape. With `view=command`, `status` or
    `severity`: the readable Command-page shape (titles, severity labels,
    labelled evidence, recipients), filtered."""
    if view is None and status is None and severity is None:
        return service.list_responses(db, user, incident_id=incident_id)
    recs = service.list_for_user(db, user, incident_id=incident_id)
    recs = command_view.filter_recs(recs, status=status or "all", severity=severity)
    return command_view.to_items(db, recs)


@router.get("/counts")
def recommendation_counts(
    db: Session = Depends(get_db), user: User = Depends(require_role(RoleEnum.VIEWER))
) -> dict:
    recs = service.list_for_user(db, user)
    counts = {"pending": 0, "approved": 0, "rejected": 0}
    for rec in recs:
        key = rec.status.value.lower()
        if key in counts:
            counts[key] += 1
    return counts


@router.get("/{recommendation_id}/trail")
def recommendation_trail(
    recommendation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.VIEWER)),
) -> list[dict]:
    return build_trail(db, service.get_visible(db, recommendation_id, user))


class RejectBody(BaseModel):
    reason: str

    @field_validator("reason")
    @classmethod
    def _reason_length(cls, value: str) -> str:
        value = value.strip()
        if not 3 <= len(value) <= 500:
            raise ValueError("Give a reason of 3 to 500 characters")
        return value


def _audit_decision(db: Session, user: User, rec, action: str, metadata: dict) -> None:
    audit_record(
        db,
        actor_type=ActorTypeEnum.USER,
        actor_id=user.email,
        agency_id=user.agency_id,
        action=action,
        incident_id=rec.incident_id,
        recommendation_id=rec.id,
        metadata={"agent_id": rec.agent_id, "action": rec.action, **metadata},
    )


@router.post("/{recommendation_id}/approve")
def approve_recommendation(
    recommendation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    rec, alerts_created = service.approve_with_alerts(db, recommendation_id, user)
    _audit_decision(db, user, rec, "recommendation_approve",
                    {"status": rec.status.value, "alerts_created": alerts_created})
    return {"recommendation": command_view.to_items(db, [rec])[0], "alerts_created": alerts_created}


@router.post("/{recommendation_id}/reject")
def reject_recommendation(
    recommendation_id: uuid.UUID,
    body: RejectBody,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    rec = service.reject(db, recommendation_id, user, body.reason)
    _audit_decision(db, user, rec, "recommendation_reject", {"status": rec.status.value, "reason": body.reason})
    return {"recommendation": command_view.to_items(db, [rec])[0]}


@router.post("/{recommendation_id}/undo")
def undo_decision(
    recommendation_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    rec, previous, alerts_cancelled = service.undo(db, recommendation_id, user)
    _audit_decision(db, user, rec, "recommendation_undo",
                    {"previous_status": previous, "alerts_cancelled": alerts_cancelled})
    return {"recommendation": command_view.to_items(db, [rec])[0], "alerts_cancelled": alerts_cancelled}


@router.post("/{recommendation_id}/decide", response_model=RecommendationResponse)
def decide_recommendation(
    recommendation_id: uuid.UUID,
    body: RecommendationDecision,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> RecommendationResponse:
    if body.decision == "override" and ROLE_RANK[user.role] < ROLE_RANK[RoleEnum.ADMIN]:
        raise AuthorizationError("Only ADMIN may override a recommendation")
    rec = service.decide(
        db, recommendation_id, user,
        decision=body.decision, reason=body.reason, replacement_action=body.replacement_action,
    )
    # PRD SEC-2: every human decision is in the audit log.
    audit_record(
        db,
        actor_type=ActorTypeEnum.USER,
        actor_id=user.email,
        agency_id=user.agency_id,
        action=f"recommendation_{body.decision}",
        incident_id=rec.incident_id,
        recommendation_id=rec.id,
        metadata={"agent_id": rec.agent_id, "action": rec.action, "reason": body.reason, "status": rec.status.value},
    )
    return service.to_response(rec, db.get(Incident, rec.incident_id))
