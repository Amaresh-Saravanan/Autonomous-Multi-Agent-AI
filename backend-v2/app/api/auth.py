from fastapi import APIRouter, Depends, Request
from sqlalchemy.orm import Session

from app.infrastructure.database import get_db
from app.models.security import User
from app.errors import AuthenticationError, RateLimitError, ValidationError
from app.models.audit import ActorTypeEnum
from app.schemas.auth import ChangePasswordRequest, LoginRequest, MeResponse, TokenResponse
from app.security.auth import (
    authenticate_user,
    hash_password,
    require_user,
    require_user_allow_password_change,
    revoke_sessions,
    verify_password,
)
from app.security.client_ip import client_ip
from app.services.audit_service import record as audit_record
from app.security.jwt import create_access_token
from app.security.rate_limit import get_login_limiter

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])


@router.post("/login", response_model=TokenResponse)
def login(body: LoginRequest, request: Request, db: Session = Depends(get_db)) -> TokenResponse:
    limiter = get_login_limiter()
    ip = client_ip(request)
    wait = limiter.retry_after(body.email, ip)
    if wait is not None:
        raise RateLimitError("Too many failed sign-in attempts. Try again later.",
                             details={"retry_after_seconds": wait})
    try:
        user = authenticate_user(db, body.email, body.password)
    except AuthenticationError:
        limiter.record_failure(body.email, ip)
        raise
    limiter.record_success(body.email, ip)
    return _token_response(user)


def _token_response(user: User) -> TokenResponse:
    token = create_access_token(
        subject=str(user.id), role=user.role.value, agency_id=str(user.agency_id),
        token_version=user.token_version or 0,
    )
    return TokenResponse(
        access_token=token,
        role=user.role.value,
        agency_id=str(user.agency_id),
        agency_name=user.agency.name if user.agency else None,
        email=user.email,
        must_change_password=user.must_change_password,
    )


@router.get("/me", response_model=MeResponse)
def me(user: User = Depends(require_user_allow_password_change)) -> MeResponse:
    """Session check: lets the frontend (and its server-side proxies) verify
    a bearer token and learn the caller's role without trusting the JWT
    payload client-side."""
    return MeResponse(
        email=user.email,
        role=user.role.value,
        agency_id=str(user.agency_id),
        agency_name=user.agency.name if user.agency else None,
        must_change_password=user.must_change_password,
    )


@router.post("/change-password", response_model=TokenResponse)
def change_password(
    body: ChangePasswordRequest,
    db: Session = Depends(get_db),
    user: User = Depends(require_user_allow_password_change),
) -> TokenResponse:
    """Changes the password and signs out every other session (ASVS 3.3.3).
    Returns a fresh token for this browser so the user stays signed in."""
    if not verify_password(body.current_password, user.hashed_password):
        raise AuthenticationError("Current password is incorrect")
    if body.new_password == body.current_password:
        raise ValidationError("New password must differ from the current one")
    if body.new_password.strip().lower() in {user.email.lower(), user.email.split("@")[0].lower()}:
        raise ValidationError("New password can't be your email address")
    user.hashed_password = hash_password(body.new_password)
    user.must_change_password = False
    revoke_sessions(user)
    db.commit()
    audit_record(
        db, actor_type=ActorTypeEnum.USER, actor_id=user.email, action="password_changed", agency_id=user.agency_id
    )
    return _token_response(user)


@router.post("/logout-all", status_code=204)
def logout_all(db: Session = Depends(get_db), user: User = Depends(require_user)) -> None:
    """Sign out everywhere: every token issued so far stops working,
    including the one that made this call."""
    revoke_sessions(user)
    db.commit()
    audit_record(
        db, actor_type=ActorTypeEnum.USER, actor_id=user.email, action="sessions_revoked", agency_id=user.agency_id
    )
