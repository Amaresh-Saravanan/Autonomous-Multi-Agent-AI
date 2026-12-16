"""`/ws/alerts` (Phase 22).

Browsers can't set an Authorization header on a WebSocket handshake. The
token travels in the Sec-WebSocket-Protocol header as two values,
`["bearer", <jwt>]`, and the server answers with the `bearer` subprotocol.
Unlike a `?token=` query parameter, a header is not written to access logs,
proxy logs or browser history (OWASP ASVS 3.1.1, WebSocket cheat sheet).

Cross-site WebSocket hijacking: a browser always sends Origin on the
handshake, so a handshake from an origin outside CORS_ORIGINS is refused.
Non-browser clients (no Origin) still need a valid token."""

import asyncio

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.config import get_settings
from app.errors import AuthenticationError
from app.infrastructure.database import SessionLocal
from app.infrastructure.websocket import get_connection_manager
from app.security.auth import user_from_token

router = APIRouter(tags=["websocket"])

HEARTBEAT_TIMEOUT_S = 30
SUBPROTOCOL = "bearer"
POLICY_VIOLATION = 1008
UNAUTHORIZED = 4401  # the frontend signs out on this code


def _token_from_subprotocols(websocket: WebSocket) -> str | None:
    raw = websocket.headers.get("sec-websocket-protocol", "")
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    if len(parts) == 2 and parts[0] == SUBPROTOCOL:
        return parts[1]
    return None


def _origin_allowed(websocket: WebSocket) -> bool:
    origin = websocket.headers.get("origin")
    if origin is None:
        return True
    return origin.rstrip("/") in get_settings().cors_origins_list


@router.websocket("/ws/alerts")
async def ws_alerts(websocket: WebSocket):
    if not _origin_allowed(websocket):
        await websocket.close(code=POLICY_VIOLATION)
        return
    token = _token_from_subprotocols(websocket)
    if not token:
        await websocket.close(code=UNAUTHORIZED)
        return

    db = SessionLocal()
    try:
        user = user_from_token(db, token)
    except AuthenticationError:
        user = None
    finally:
        db.close()

    if user is None:
        await websocket.close(code=UNAUTHORIZED)
        return

    manager = get_connection_manager()
    await manager.connect(websocket, user, subprotocol=SUBPROTOCOL)
    try:
        while True:
            await asyncio.wait_for(websocket.receive_text(), timeout=HEARTBEAT_TIMEOUT_S)
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    finally:
        manager.disconnect(websocket)
