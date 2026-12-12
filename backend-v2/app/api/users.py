"""User and agency management (ADMIN only).

Admins add accounts directly (in addition to approving access requests),
change a user's role or agency, deactivate or reactivate them, and issue a
temporary password. Temporary passwords are shown once in the response and
force a change at next sign-in, same as an approved access request.

Guards: an admin can't deactivate or demote themselves, and the last active
admin can't be removed, so the platform can't be locked out of its own
admin screens. Deactivation takes effect on the user's next request (every
request reloads the user and checks `is_active`)."""

import secrets
import uuid

from fastapi import APIRouter, Depends
from pydantic import BaseModel, EmailStr, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.errors import NotFoundError, ValidationError
from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum
from app.models.security import Agency, RoleEnum, User
from app.security.auth import hash_password, revoke_sessions
from app.security.permissions import require_permission
from app.services.audit_service import record as audit_record

router = APIRouter(prefix="/api/v1", tags=["users"])
require_admin = require_permission("manage_users")


class UserCreate(BaseModel):
    email: EmailStr
    role: RoleEnum = RoleEnum.VIEWER
    agency_id: uuid.UUID


class UserUpdate(BaseModel):
    role: RoleEnum | None = None
    agency_id: uuid.UUID | None = None
    is_active: bool | None = None


class AgencyCreate(BaseModel):
    name: str = Field(min_length=2, max_length=200)
    code: str = Field(min_length=2, max_length=50, pattern=r"^[A-Za-z0-9_-]+$")


def _serialize(u: User) -> dict:
    return {
        "id": str(u.id), "email": u.email, "role": u.role.value, "agency_id": str(u.agency_id),
        "agency_name": u.agency.name if u.agency else None, "is_active": u.is_active,
        "must_change_password": u.must_change_password,
        "created_at": u.created_at.isoformat() if getattr(u, "created_at", None) else None,
    }


def _get_user(db: Session, user_id: uuid.UUID) -> User:
    user = db.get(User, user_id)
    if user is None:
        raise NotFoundError("User not found")
    return user


def _require_agency(db: Session, agency_id: uuid.UUID) -> Agency:
    agency = db.get(Agency, agency_id)
    if agency is None:
        raise ValidationError("Choose a valid agency")
    return agency


def _active_admins(db: Session) -> int:
    return db.scalar(select(func.count(User.id)).where(User.role == RoleEnum.ADMIN, User.is_active.is_(True))) or 0


def _audit(db: Session, admin: User, action: str, user: User, **extra) -> None:
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=admin.email, action=action, agency_id=user.agency_id,
                 metadata={"user_id": str(user.id), "email": user.email, **extra})


@router.get("/users")
def list_users(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> list[dict]:
    return [_serialize(u) for u in db.scalars(select(User).order_by(User.email))]


@router.post("/users", status_code=201)
def create_user(body: UserCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    email = body.email.lower()
    if db.query(User).filter(func.lower(User.email) == email).first() is not None:
        raise ValidationError("An account with this email already exists")
    _require_agency(db, body.agency_id)
    temp_password = secrets.token_urlsafe(12)
    user = User(email=email, hashed_password=hash_password(temp_password), role=body.role,
                agency_id=body.agency_id, must_change_password=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    _audit(db, admin, "user_created", user, role=user.role.value)
    return {**_serialize(user), "temporary_password": temp_password}


@router.patch("/users/{user_id}")
def update_user(user_id: uuid.UUID, body: UserUpdate, db: Session = Depends(get_db),
                admin: User = Depends(require_admin)) -> dict:
    user = _get_user(db, user_id)
    changes: dict = {}
    losing_admin = user.role == RoleEnum.ADMIN and user.is_active and (
        (body.role is not None and body.role != RoleEnum.ADMIN) or body.is_active is False)
    if losing_admin:
        if user.id == admin.id:
            raise ValidationError("You can't remove your own admin access")
        if _active_admins(db) <= 1:
            raise ValidationError("At least one active admin is required")
    if body.role is not None and body.role != user.role:
        changes["role"] = [user.role.value, body.role.value]
        user.role = body.role
    if body.agency_id is not None and body.agency_id != user.agency_id:
        _require_agency(db, body.agency_id)
        changes["agency_id"] = [str(user.agency_id), str(body.agency_id)]
        user.agency_id = body.agency_id
    if body.is_active is not None and body.is_active != user.is_active:
        changes["is_active"] = [user.is_active, body.is_active]
        user.is_active = body.is_active
    if changes:
        # A role, agency or active change must not wait for old tokens to
        # expire: tokens issued before it stop working now.
        revoke_sessions(user)
    db.commit()
    db.refresh(user)
    if changes:
        _audit(db, admin, "user_updated", user, changes=changes)
    return _serialize(user)


@router.post("/users/{user_id}/reset-password")
def reset_password(user_id: uuid.UUID, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    user = _get_user(db, user_id)
    if not user.is_active:
        raise ValidationError("Reactivate the account first")
    temp_password = secrets.token_urlsafe(12)
    user.hashed_password = hash_password(temp_password)
    user.must_change_password = True
    revoke_sessions(user)
    db.commit()
    _audit(db, admin, "user_password_reset", user)
    return {"email": user.email, "temporary_password": temp_password, "must_change_password": True}


@router.get("/agencies")
def list_agencies(db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> list[dict]:
    return [{"id": str(a.id), "name": a.name, "code": a.code} for a in db.scalars(select(Agency).order_by(Agency.name))]


@router.post("/agencies", status_code=201)
def create_agency(body: AgencyCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    code = body.code.upper()
    clash = db.scalars(select(Agency).where(
        (func.lower(Agency.name) == body.name.strip().lower()) | (Agency.code == code))).first()
    if clash is not None:
        raise ValidationError("An agency with this name or code already exists")
    agency = Agency(name=body.name.strip(), code=code)
    db.add(agency)
    db.commit()
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=admin.email, action="agency_created",
                 agency_id=agency.id, metadata={"name": agency.name, "code": agency.code})
    return {"id": str(agency.id), "name": agency.name, "code": agency.code}
