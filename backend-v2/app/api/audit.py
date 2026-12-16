"""Audit read endpoint (Phase 20), ADMIN-only like V1.

Filters run in the database and the page is capped, so the Audit page
never pulls the whole table. The CSV export escapes cells that a
spreadsheet would run as a formula (OWASP CSV injection guidance)."""

import csv
import json
import io
from datetime import datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.infrastructure.database import get_db
from app.models.audit import ActorTypeEnum, AuditLog
from app.models.security import RoleEnum, User
from app.security.permissions import require_role

router = APIRouter(prefix="/api/v1/audit", tags=["audit"])
DEFAULT_LIMIT = 500
MAX_LIMIT = 5000
_FORMULA_START = ("=", "+", "-", "@", "\t", "\r")


def _serialize(r: AuditLog) -> dict:
    return {
        "id": str(r.id), "timestamp": r.timestamp.isoformat(), "actor_type": r.actor_type.value,
        "actor_id": r.actor_id, "action": r.action,
        "agency_id": str(r.agency_id) if r.agency_id else None,
        "incident_id": str(r.incident_id) if r.incident_id else None,
        "recommendation_id": str(r.recommendation_id) if r.recommendation_id else None,
        "metadata": r.metadata_json,
    }


def _query(action: str | None, actor_type: ActorTypeEnum | None, actor: str | None,
           since: datetime | None, until: datetime | None, limit: int):
    q = select(AuditLog)
    if action:
        q = q.where(AuditLog.action.startswith(action, autoescape=True))
    if actor_type:
        q = q.where(AuditLog.actor_type == actor_type)
    if actor:
        q = q.where(AuditLog.actor_id == actor)
    if since:
        q = q.where(AuditLog.timestamp >= since)
    if until:
        q = q.where(AuditLog.timestamp <= until)
    return q.order_by(AuditLog.timestamp.desc()).limit(limit)


def _filters(
    action: str | None = Query(default=None, max_length=100),
    actor_type: ActorTypeEnum | None = Query(default=None),
    actor: str | None = Query(default=None, max_length=255),
    since: datetime | None = Query(default=None),
    until: datetime | None = Query(default=None),
    limit: int = Query(default=DEFAULT_LIMIT, ge=1, le=MAX_LIMIT),
):
    return _query(action, actor_type, actor, since, until, limit)


@router.get("")
def list_audit(q=Depends(_filters), db: Session = Depends(get_db),
               user: User = Depends(require_role(RoleEnum.ADMIN))) -> list[dict]:
    return [_serialize(r) for r in db.scalars(q)]


def csv_cell(value) -> str:
    text = "" if value is None else str(value)
    return "'" + text if text.startswith(_FORMULA_START) else text


@router.get("/export.csv")
def export_audit(q=Depends(_filters), db: Session = Depends(get_db),
                 user: User = Depends(require_role(RoleEnum.ADMIN))) -> Response:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["timestamp", "actor_type", "actor", "action", "agency_id", "incident_id", "details"])
    for r in db.scalars(q):
        row = _serialize(r)
        writer.writerow([csv_cell(v) for v in (row["timestamp"], row["actor_type"], row["actor_id"], row["action"],
                                               row["agency_id"], row["incident_id"],
                                               json.dumps(row["metadata"], default=str))])
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": 'attachment; filename="audit-log.csv"'})
