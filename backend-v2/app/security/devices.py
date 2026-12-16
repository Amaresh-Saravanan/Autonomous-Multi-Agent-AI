"""Device authentication for ingestion (Phase 7). Ingestion is never
publicly writable: every ingest call must carry valid device credentials,
and a device may only submit the `source_type` it was provisioned for."""

from datetime import datetime, timezone

from fastapi import Depends, Header, Request
from sqlalchemy.orm import Session

from app.errors import AuthenticationError, AuthorizationError, RateLimitError
from app.infrastructure.database import get_db
from app.models.security import Device, DeviceStatusEnum
from app.security.auth import verify_password
from app.security.client_ip import client_ip
from app.security.rate_limit import get_device_failure_limiter, get_device_request_limiter


def authenticate_device(db: Session, device_id: str, secret: str, source_type: str) -> Device:
    device = db.query(Device).filter(Device.device_id == device_id).first()
    if not device or device.status != DeviceStatusEnum.ACTIVE:
        raise AuthenticationError("Invalid or revoked device credentials")
    if not verify_password(secret, device.hashed_secret):
        raise AuthenticationError("Invalid or revoked device credentials")
    if device.source_type != source_type:
        raise AuthorizationError(
            f"Device '{device_id}' is not authorized to submit source_type='{source_type}'"
        )
    device.last_seen_at = datetime.now(timezone.utc)
    db.commit()
    return device


def require_device(source_type: str):
    def dependency(
        request: Request,
        x_device_id: str = Header(..., max_length=100),
        x_device_secret: str = Header(..., max_length=256),
        db: Session = Depends(get_db),
    ) -> Device:
        failure_key = f"{x_device_id}|{client_ip(request)}"
        failures = get_device_failure_limiter()
        # A client already over the failure limit is refused before the
        # argon2 check runs.
        wait = failures.blocked(failure_key)
        if wait is not None:
            raise RateLimitError("Too many failed device sign-ins.", details={"retry_after_seconds": wait})
        try:
            device = authenticate_device(db, x_device_id, x_device_secret, source_type)
        except AuthenticationError:
            failures.hit(failure_key)
            raise
        wait = get_device_request_limiter().hit(device.device_id)
        if wait is not None:
            raise RateLimitError("Too many requests from this device.", details={"retry_after_seconds": wait})
        return device

    return dependency
