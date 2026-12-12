"""Health + metrics endpoints (Phase 24)."""

import hmac

from fastapi import APIRouter, Header, HTTPException, Response
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from sqlalchemy import text

from app.config import get_settings
from app.infrastructure.database import engine

router = APIRouter(prefix="/api/v1/health", tags=["health"])


@router.get("")
def health() -> dict:
    return {"status": "ok"}


@router.get("/live")
def live() -> dict:
    """Process is up and can serve requests at all."""
    return {"status": "ok"}


@router.get("/ready")
def ready() -> dict:
    """Dependencies (DB) are actually reachable. Redis is checked
    separately — a Redis outage degrades agent/alert behavior but
    shouldn't take the whole API out of rotation for read-only routes."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        db_ok = True
    except Exception:
        db_ok = False
    return {"status": "ok" if db_ok else "degraded", "database": db_ok}


@router.get("/metrics")
def metrics(authorization: str | None = Header(default=None)) -> Response:
    """Prometheus scrape endpoint. With METRICS_TOKEN set it needs
    `Authorization: Bearer <METRICS_TOKEN>`; with none set it is open in
    development and hidden (404) in production, so route names and
    latencies aren't public (ASVS 14.3.3)."""
    settings = get_settings()
    if settings.metrics_token:
        expected = f"Bearer {settings.metrics_token}"
        if not authorization or not hmac.compare_digest(authorization, expected):
            raise HTTPException(status_code=401, detail="metrics token required")
    elif settings.app_env == "production":
        raise HTTPException(status_code=404, detail="Not Found")
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)
