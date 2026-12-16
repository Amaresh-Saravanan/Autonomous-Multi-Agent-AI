"""Alert destinations per agency (Settings page): the email addresses and
webhook URLs that alerts are sent to besides the console.

Reading: operators see their own agency's channels, admins see any. The
target is masked in every response (an address or URL can carry a token).
Changing: ADMIN only, audited. A webhook must be a public https URL
(checked again before every send, see app/security/outbound.py)."""

import uuid
from typing import Literal

from fastapi import APIRouter, Depends, Query, Response
from pydantic import BaseModel, EmailStr, Field, TypeAdapter
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.errors import NotFoundError, ValidationError
from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum
from app.models.notification import AgencyChannel, ChannelEnum
from app.models.security import Agency, RoleEnum, User
from app.security.outbound import UnsafeUrlError, check_webhook_url
from app.security.permissions import require_agency_access, require_permission, require_role
from app.services.audit_service import record as audit_record
from app.services.delivery_service import _mask

router = APIRouter(prefix="/api/v1/channels", tags=["channels"])
require_admin = require_permission("manage_users")
MAX_CHANNELS_PER_AGENCY = 20
_email = TypeAdapter(EmailStr)


class ChannelCreate(BaseModel):
    agency_id: uuid.UUID
    channel: Literal["email", "webhook"]
    target: str = Field(min_length=3, max_length=500)


class ChannelUpdate(BaseModel):
    enabled: bool


def _serialize(c: AgencyChannel) -> dict:
    return {"id": str(c.id), "agency_id": str(c.agency_id), "channel": c.channel.value,
            "target_masked": _mask(c.target), "enabled": c.enabled}


def _clean_target(channel: str, target: str) -> str:
    target = target.strip()
    if channel == "email":
        try:
            return str(_email.validate_python(target))
        except ValueError as exc:
            raise ValidationError("Enter a valid email address") from exc
    try:
        return check_webhook_url(target)
    except UnsafeUrlError as exc:
        raise ValidationError(str(exc)) from exc


def _get(db: Session, channel_id: uuid.UUID) -> AgencyChannel:
    c = db.get(AgencyChannel, channel_id)
    if c is None:
        raise NotFoundError("Channel not found")
    return c


def _audit(db: Session, admin: User, action: str, c: AgencyChannel) -> None:
    audit_record(db, actor_type=ActorTypeEnum.USER, actor_id=admin.email, action=action, agency_id=c.agency_id,
                 metadata={"channel_id": str(c.id), "channel": c.channel.value, "target": _mask(c.target),
                           "enabled": c.enabled})


@router.get("")
def list_channels(agency_id: uuid.UUID | None = Query(default=None), db: Session = Depends(get_db),
                  user: User = Depends(require_role(RoleEnum.OPERATOR))) -> list[dict]:
    target_agency = agency_id or user.agency_id
    require_agency_access(user, target_agency)
    rows = db.scalars(select(AgencyChannel).where(AgencyChannel.agency_id == target_agency)
                      .order_by(AgencyChannel.created_at))
    return [_serialize(c) for c in rows]


@router.post("", status_code=201)
def create_channel(body: ChannelCreate, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> dict:
    if db.get(Agency, body.agency_id) is None:
        raise ValidationError("Choose a valid agency")
    count = len(db.scalars(select(AgencyChannel.id).where(AgencyChannel.agency_id == body.agency_id)).all())
    if count >= MAX_CHANNELS_PER_AGENCY:
        raise ValidationError(f"An agency can have at most {MAX_CHANNELS_PER_AGENCY} alert destinations")
    c = AgencyChannel(agency_id=body.agency_id, channel=ChannelEnum(body.channel),
                      target=_clean_target(body.channel, body.target), enabled=True)
    db.add(c)
    db.commit()
    _audit(db, admin, "channel_added", c)
    return _serialize(c)


@router.patch("/{channel_id}")
def update_channel(channel_id: uuid.UUID, body: ChannelUpdate, db: Session = Depends(get_db),
                   admin: User = Depends(require_admin)) -> dict:
    c = _get(db, channel_id)
    c.enabled = body.enabled
    db.commit()
    _audit(db, admin, "channel_enabled" if body.enabled else "channel_disabled", c)
    return _serialize(c)


@router.delete("/{channel_id}", status_code=204)
def delete_channel(channel_id: uuid.UUID, db: Session = Depends(get_db), admin: User = Depends(require_admin)) -> Response:
    c = _get(db, channel_id)
    _audit(db, admin, "channel_removed", c)
    db.delete(c)
    db.commit()
    return Response(status_code=204)
