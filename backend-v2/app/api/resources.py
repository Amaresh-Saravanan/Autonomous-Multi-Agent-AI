"""Resource snapshot endpoint — matches V1's `/resources` for the frontend
dashboard (Phase 25 compat) — plus the operator update used by the
Resources page's details card."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum
from app.models.resource import (
    Ambulance,
    AmbulanceStatusEnum,
    Hospital,
    RescueTeam,
    RescueTeamStatusEnum,
    Shelter,
)
from app.models.security import RoleEnum, User
from app.security.permissions import require_role
from app.services.audit_service import record as audit_record
from app.services.resource_service import load_resource_snapshot

router = APIRouter(prefix="/api/v1/resources", tags=["resources"])

Category = Literal["hospitals", "shelters", "teams", "ambulances"]
_MODELS = {"hospitals": Hospital, "shelters": Shelter, "teams": RescueTeam, "ambulances": Ambulance}
_STATUSES = {"teams": RescueTeamStatusEnum, "ambulances": AmbulanceStatusEnum}


class ResourceUpdate(BaseModel):
    """One field per category: `status` for teams and ambulances,
    `free_beds` for hospitals, `occupied` for shelters."""

    status: str | None = None
    free_beds: int | None = Field(default=None, ge=0)
    occupied: int | None = Field(default=None, ge=0)


@router.get("")
def get_resources(db: Session = Depends(get_db), user: User = Depends(require_role(RoleEnum.VIEWER))) -> dict:
    return load_resource_snapshot(db)


def _current(category: str, row) -> int | str:
    if category == "hospitals":
        return row.beds_free
    if category == "shelters":
        return row.occupied
    return row.status.value


@router.patch("/{category}/{resource_id}")
def update_resource(
    category: Category,
    resource_id: uuid.UUID,
    body: ResourceUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    """Change a resource's live value: a team's or ambulance's status, a
    hospital's free beds or a shelter's occupancy. Operators may only change
    their own agency's resources; admins may change any. Every change is
    audited with the old and new value. Returns the item in the same shape
    as GET /resources."""
    row = db.get(_MODELS[category], resource_id)
    if row is None:
        raise HTTPException(status_code=404, detail="resource not found")
    if user.role != RoleEnum.ADMIN and row.agency_id != user.agency_id:
        raise HTTPException(status_code=403, detail="resource belongs to another agency")

    before = _current(category, row)
    if category in _STATUSES:
        if body.status is None:
            raise HTTPException(status_code=422, detail="status is required for this category")
        try:
            row.status = _STATUSES[category](body.status)
        except ValueError:
            allowed = ", ".join(s.value for s in _STATUSES[category])
            raise HTTPException(status_code=422, detail=f"status must be one of: {allowed}") from None
    elif category == "hospitals":
        if body.free_beds is None or body.free_beds > row.beds_total:
            raise HTTPException(status_code=422, detail=f"free_beds must be between 0 and {row.beds_total}")
        row.beds_free = body.free_beds
    else:
        if body.occupied is None or body.occupied > row.capacity:
            raise HTTPException(status_code=422, detail=f"occupied must be between 0 and {row.capacity}")
        row.occupied = body.occupied

    after = _current(category, row)
    if after != before:
        db.commit()
        audit_record(
            db,
            actor_type=ActorTypeEnum.USER,
            actor_id=user.email,
            agency_id=user.agency_id,
            action="resource_update",
            metadata={"category": category, "resource_id": str(row.id), "from": before, "to": after},
        )
    return next(item for item in load_resource_snapshot(db)[category] if item["id"] == str(row.id))
