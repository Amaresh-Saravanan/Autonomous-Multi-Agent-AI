"""Resource snapshot endpoint — matches V1's `/resources` for the frontend
dashboard (Phase 25 compat) — plus the operator update used by the
Resources page's details card, and adding, bulk-importing and removing
resources so a deployment can hold its real hospitals and shelters instead
of the dev seed.

Operators add and remove their own agency's resources; admins may name any
agency and use the bulk import."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum
from app.models.incident import Incident, IncidentStatusEnum
from app.models.resource import (
    Ambulance,
    AmbulanceStatusEnum,
    Hospital,
    RescueTeam,
    RescueTeamStatusEnum,
    Resource,
    Shelter,
)
from app.models.security import Agency, RoleEnum, User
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


MAX_IMPORT_ROWS = 500


class _NewResource(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    lat: float = Field(ge=-90, le=90)
    lon: float = Field(ge=-180, le=180)
    agency_id: uuid.UUID | None = None  # admins only; operators always get their own agency
    beds_total: int | None = Field(default=None, ge=0)
    free_beds: int | None = Field(default=None, ge=0)
    capacity: int | None = Field(default=None, ge=0)
    occupied: int | None = Field(default=0, ge=0)
    status: str | None = None
    hospital_id: uuid.UUID | None = None


class ImportBody(BaseModel):
    agency_id: uuid.UUID
    items: list[_NewResource] = Field(min_length=1, max_length=MAX_IMPORT_ROWS)


def _build(category: str, body: _NewResource, agency_id: uuid.UUID, db: Session):
    common = {"name": body.name.strip(), "agency_id": agency_id, "latitude": body.lat, "longitude": body.lon}
    if category == "hospitals":
        if body.beds_total is None:
            raise HTTPException(status_code=422, detail="beds_total is required for a hospital")
        free = body.beds_total if body.free_beds is None else body.free_beds
        if free > body.beds_total:
            raise HTTPException(status_code=422, detail="free_beds can't be more than beds_total")
        return Hospital(**common, beds_total=body.beds_total, beds_free=free)
    if category == "shelters":
        if body.capacity is None:
            raise HTTPException(status_code=422, detail="capacity is required for a shelter")
        if (body.occupied or 0) > body.capacity:
            raise HTTPException(status_code=422, detail="occupied can't be more than capacity")
        return Shelter(**common, capacity=body.capacity, occupied=body.occupied or 0)
    enum = _STATUSES[category]
    try:
        status = enum(body.status) if body.status else list(enum)[0]
    except ValueError:
        allowed = ", ".join(s.value for s in enum)
        raise HTTPException(status_code=422, detail=f"status must be one of: {allowed}") from None
    if category == "ambulances":
        if body.hospital_id is not None and db.get(Hospital, body.hospital_id) is None:
            raise HTTPException(status_code=422, detail="hospital_id doesn't match a hospital")
        return Ambulance(**common, status=status, hospital_id=body.hospital_id)
    return RescueTeam(**common, status=status)


def _target_agency(user: User, requested: uuid.UUID | None, db: Session) -> uuid.UUID:
    if requested is None or requested == user.agency_id:
        return user.agency_id
    if user.role != RoleEnum.ADMIN:
        raise HTTPException(status_code=403, detail="operators can only add their own agency's resources")
    if db.get(Agency, requested) is None:
        raise HTTPException(status_code=422, detail="agency_id doesn't match an agency")
    return requested


def _item(db: Session, category: str, row_id) -> dict:
    return next(item for item in load_resource_snapshot(db)[category] if item["id"] == str(row_id))


@router.post("/{category}", status_code=201)
def create_resource(
    category: Category,
    body: _NewResource,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    row = _build(category, body, _target_agency(user, body.agency_id, db), db)
    db.add(row)
    db.commit()
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=user.email, agency_id=row.agency_id,
                 action="resource_created", metadata={"category": category, "resource_id": str(row.id), "name": row.name})
    return _item(db, category, row.id)


@router.post("/{category}/import", status_code=201)
def import_resources(
    category: Category,
    body: ImportBody,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.ADMIN)),
) -> dict:
    """All-or-nothing: one bad row rejects the whole file, naming the row."""
    agency_id = _target_agency(user, body.agency_id, db)
    rows = []
    for i, item in enumerate(body.items, start=1):
        try:
            rows.append(_build(category, item, agency_id, db))
        except HTTPException as exc:
            raise HTTPException(status_code=422, detail=f"row {i} ({item.name}): {exc.detail}") from None
    db.add_all(rows)
    db.commit()
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=user.email, agency_id=agency_id,
                 action="resources_imported", metadata={"category": category, "count": len(rows)})
    return {"category": category, "imported": len(rows)}


@router.delete("/{category}/{resource_id}", status_code=204)
def delete_resource(
    category: Category,
    resource_id: uuid.UUID,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> None:
    row = db.get(_MODELS[category], resource_id)
    if row is None:
        raise HTTPException(status_code=404, detail="resource not found")
    if user.role != RoleEnum.ADMIN and row.agency_id != user.agency_id:
        raise HTTPException(status_code=403, detail="resource belongs to another agency")
    if category == "hospitals" and db.scalars(select(Ambulance).where(Ambulance.hospital_id == row.id)).first():
        raise HTTPException(status_code=409, detail="move or remove this hospital's ambulances first")
    name, agency_id = row.name, row.agency_id
    db.delete(row)
    db.commit()
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=user.email, agency_id=agency_id,
                 action="resource_deleted", metadata={"category": category, "resource_id": str(resource_id), "name": name})


@router.get("")
def get_resources(db: Session = Depends(get_db), user: User = Depends(require_role(RoleEnum.VIEWER))) -> dict:
    return load_resource_snapshot(db)


def _current(category: str, row) -> int | str:
    if category == "hospitals":
        return row.beds_free
    if category == "shelters":
        return row.occupied
    return row.status.value


class SupplyUpdate(BaseModel):
    quantity: int = Field(ge=0, le=10_000_000)


@router.patch("/supplies/{supply_category}")
def update_supply(
    supply_category: str,
    body: SupplyUpdate,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    """Set how much of one supply (water, food, medkits ...) the user's own
    agency holds. Declared before the generic /{category}/{id} route so
    "supplies" is not read as a resource category. Audited with the old
    and new amount. Returns the new totals across agencies."""
    category = supply_category.strip().lower()
    if not category or len(category) > 50 or not category.replace("_", "").replace("-", "").isalnum():
        raise HTTPException(status_code=422, detail="supply category must be letters, numbers, - or _")
    row = db.scalar(select(Resource).where(Resource.agency_id == user.agency_id, Resource.category == category))
    before = row.quantity if row else 0
    if row is None:
        row = Resource(name=category.replace("_", " ").title(), category=category, agency_id=user.agency_id,
                       quantity=body.quantity, unit="unit")
        db.add(row)
    row.quantity = body.quantity
    if body.quantity != before:
        db.commit()
        audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=user.email, agency_id=user.agency_id,
                     action="supply_update", metadata={"category": category, "from": before, "to": body.quantity})
    return load_resource_snapshot(db)["supplies"]


class AssignBody(BaseModel):
    incident_id: uuid.UUID | None = None  # None releases the unit


_ASSIGNED = {"teams": (RescueTeamStatusEnum.DEPLOYED, RescueTeamStatusEnum.AVAILABLE),
             "ambulances": (AmbulanceStatusEnum.DISPATCHED, AmbulanceStatusEnum.AVAILABLE)}
_CLOSED_INCIDENT = {IncidentStatusEnum.RESOLVED, IncidentStatusEnum.CLOSED}


@router.post("/{category}/{resource_id}/assign")
def assign_resource(
    category: Literal["teams", "ambulances"],
    resource_id: uuid.UUID,
    body: AssignBody,
    db: Session = Depends(get_db),
    user: User = Depends(require_role(RoleEnum.OPERATOR)),
) -> dict:
    """Send a team or ambulance to an incident (it becomes deployed or
    dispatched), or release it (incident_id null: back to available).
    Same agency rule and audit as the status change."""
    row = db.get(_MODELS[category], resource_id)
    if row is None:
        raise HTTPException(status_code=404, detail="resource not found")
    if user.role != RoleEnum.ADMIN and row.agency_id != user.agency_id:
        raise HTTPException(status_code=403, detail="resource belongs to another agency")
    busy, free = _ASSIGNED[category]
    before = {"status": row.status.value, "incident_id": str(row.assigned_incident_id) if row.assigned_incident_id else None}
    if body.incident_id is None:
        row.assigned_incident_id, row.status = None, free
    else:
        incident = db.get(Incident, body.incident_id)
        if incident is None:
            raise HTTPException(status_code=422, detail="incident_id doesn't match an incident")
        if incident.status in _CLOSED_INCIDENT:
            raise HTTPException(status_code=409, detail="this incident is already resolved")
        if category == "ambulances" and row.status == AmbulanceStatusEnum.OFFLINE:
            raise HTTPException(status_code=409, detail="this ambulance is offline")
        row.assigned_incident_id, row.status = incident.id, busy
    after = {"status": row.status.value, "incident_id": str(row.assigned_incident_id) if row.assigned_incident_id else None}
    if after != before:
        db.commit()
        audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=user.email, agency_id=row.agency_id,
                     incident_id=row.assigned_incident_id or body.incident_id,
                     action="resource_assigned" if body.incident_id else "resource_released",
                     metadata={"category": category, "resource_id": str(row.id), "name": row.name,
                               "from": before, "to": after})
    return next(item for item in load_resource_snapshot(db)[category] if item["id"] == str(row.id))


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
            if row.status != _ASSIGNED[category][0]:
                row.assigned_incident_id = None  # no longer out on an incident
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
