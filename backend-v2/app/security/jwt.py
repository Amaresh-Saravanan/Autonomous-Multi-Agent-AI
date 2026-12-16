"""JWT encode/decode (Phase 6).

Every token carries `iat` and `ver` (the user's token_version). A token
whose `ver` is older than the user's current token_version is rejected,
which is how password changes, role changes, deactivation and "sign out
everywhere" revoke sessions that were already issued (ASVS V3.3)."""

from datetime import datetime, timedelta, timezone

import jwt

from app.config import get_settings
from app.errors import AuthenticationError


def create_access_token(
    *,
    subject: str,
    role: str,
    agency_id: str,
    expires_minutes: int | None = None,
    token_version: int = 0,
) -> str:
    settings = get_settings()
    now = datetime.now(timezone.utc)
    expire = now + timedelta(minutes=expires_minutes or settings.jwt_access_token_expire_minutes)
    payload = {
        "sub": subject,
        "role": role,
        "agency_id": agency_id,
        "ver": token_version,
        "iat": now,
        "exp": expire,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict:
    settings = get_settings()
    try:
        # Pin the algorithm list (no "none", no algorithm confusion) and
        # require the claims the rest of the app relies on.
        return jwt.decode(
            token,
            settings.jwt_secret,
            algorithms=[settings.jwt_algorithm],
            options={"require": ["exp", "sub"]},
        )
    except jwt.PyJWTError as exc:
        raise AuthenticationError("Invalid or expired token") from exc


def token_is_current(payload: dict, current_version: int) -> bool:
    """Tokens minted before the user's last revocation are stale."""
    try:
        return int(payload.get("ver", 0)) == int(current_version or 0)
    except (TypeError, ValueError):
        return False
