"""Password hashing + persistent-user authentication + `require_user`
dependency (Phase 6). Replaces V1's hardcoded user list."""

import uuid

from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends
from sqlalchemy import func
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy.orm import Session

from app.errors import AuthenticationError, AuthorizationError
from app.infrastructure.database import get_db
from app.models.security import User
from app.security.jwt import decode_access_token, token_is_current

_hasher = PasswordHasher()

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login", auto_error=False)


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, hashed: str) -> bool:
    try:
        return _hasher.verify(hashed, password)
    except VerifyMismatchError:
        return False


# Verified against when the email has no account, so a miss costs the same
# argon2 work as a wrong password and response timing doesn't reveal which
# emails exist (ASVS V2.2 / OWASP authentication cheat sheet).
_DUMMY_HASH = _hasher.hash("timing-equaliser-not-a-real-password")


def authenticate_user(db: Session, email: str, password: str) -> User:
    user = db.query(User).filter(func.lower(User.email) == email.lower(), User.is_active.is_(True)).first()
    if not user:
        verify_password(password, _DUMMY_HASH)
        raise AuthenticationError("Invalid email or password")
    if not verify_password(password, user.hashed_password):
        raise AuthenticationError("Invalid email or password")
    return user


def user_from_token(db: Session, token: str) -> User:
    """Shared by HTTP and WebSocket auth: signature, expiry, active user and
    token version all have to check out."""
    payload = decode_access_token(token)
    try:
        user_id = uuid.UUID(str(payload["sub"]))
    except (KeyError, ValueError):
        raise AuthenticationError("Invalid or expired token") from None
    user = db.get(User, user_id)
    if not user or not user.is_active:
        raise AuthenticationError("User not found or inactive")
    if not token_is_current(payload, user.token_version):
        raise AuthenticationError("Session was signed out. Sign in again.")
    return user


def revoke_sessions(user: User) -> None:
    """Invalidate every token issued to this user so far. Caller commits."""
    user.token_version = (user.token_version or 0) + 1


def require_user_allow_password_change(
    token: str | None = Depends(oauth2_scheme), db: Session = Depends(get_db)
) -> User:
    """Authenticated user, even if they still hold an admin-issued temporary
    password. Only /me and /change-password use this directly."""
    if not token:
        raise AuthenticationError("Missing bearer token")
    return user_from_token(db, token)


def require_user(user: User = Depends(require_user_allow_password_change)) -> User:
    """Everything else is blocked until a temporary password is replaced."""
    if user.must_change_password:
        raise AuthorizationError("password_change_required")
    return user
