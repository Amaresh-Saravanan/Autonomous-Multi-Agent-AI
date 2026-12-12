"""Persistent IncidentService (Phase 10). Replaces V1's in-memory registry."""

import uuid
from datetime import datetime, timezone

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.errors import NotFoundError
from app.incidents.clustering import find_cluster_candidate
from app.models.incident import Incident, IncidentStatusEnum, LocationStateEnum

FIRST_INCIDENT_NUMBER = 1001


def incident_code(incident: Incident) -> str:
    """Display code such as "INC-1042"; falls back to a short id for rows
    created before numbering existed and not yet backfilled."""
    return f"INC-{incident.number}" if incident.number else f"INC-{str(incident.id)[:8].upper()}"


OPEN_STATUSES = (
    IncidentStatusEnum.DETECTED,
    IncidentStatusEnum.ASSESSING,
    IncidentStatusEnum.ACTIVE,
    IncidentStatusEnum.CONTAINED,
)


class IncidentService:
    def __init__(self, db: Session):
        self.db = db

    def _open_incidents(self) -> list[Incident]:
        return list(self.db.scalars(select(Incident).where(Incident.status.in_(OPEN_STATUSES))))

    def create(
        self, *, latitude: float | None, longitude: float | None, location_state: LocationStateEnum
    ) -> Incident:
        # Next INC number = max + 1. Two creators racing for the same number
        # hit the unique constraint; the loser retries with the next one.
        for _ in range(5):
            incident = Incident(
                status=IncidentStatusEnum.DETECTED,
                location_state=location_state,
                latitude=latitude,
                longitude=longitude,
                number=(self.db.scalar(select(func.max(Incident.number))) or FIRST_INCIDENT_NUMBER - 1) + 1,
            )
            self.db.add(incident)
            try:
                self.db.commit()
                return incident
            except IntegrityError:
                self.db.rollback()
        raise RuntimeError("could not allocate an incident number")

    def associate_event(
        self,
        *,
        latitude: float | None,
        longitude: float | None,
        location_state: LocationStateEnum,
        received_at: datetime,
    ) -> Incident:
        """Find an open incident this event belongs to, or start a new one.
        An event with unknown/missing location cannot be clustered — it gets
        its own incident rather than silently joining an unrelated one."""
        if location_state == LocationStateEnum.UNKNOWN or latitude is None or longitude is None:
            return self.create(latitude=None, longitude=None, location_state=LocationStateEnum.UNKNOWN)

        candidate = find_cluster_candidate(
            self._open_incidents(), latitude=latitude, longitude=longitude, received_at=received_at
        )
        if candidate is not None:
            candidate.updated_at = received_at
            self.db.commit()
            return candidate
        return self.create(latitude=latitude, longitude=longitude, location_state=location_state)

    def get(self, incident_id: uuid.UUID | str) -> Incident:
        if isinstance(incident_id, str):
            incident_id = uuid.UUID(incident_id)
        incident = self.db.get(Incident, incident_id)
        if incident is None:
            raise NotFoundError(f"Incident {incident_id} not found")
        return incident

    def list_all(self) -> list[Incident]:
        return list(self.db.scalars(select(Incident).order_by(Incident.updated_at.desc())))

    def update_severity(self, incident_id: uuid.UUID, severity: float) -> Incident:
        incident = self.get(incident_id)
        incident.severity = severity
        if incident.status == IncidentStatusEnum.DETECTED:
            incident.status = IncidentStatusEnum.ASSESSING
        self.db.commit()
        return incident

    def close(self, incident_id: uuid.UUID) -> Incident:
        incident = self.get(incident_id)
        incident.status = IncidentStatusEnum.CLOSED
        incident.closed_at = datetime.now(timezone.utc)
        self.db.commit()
        return incident

    def reopen(self, incident_id: uuid.UUID) -> Incident:
        incident = self.get(incident_id)
        incident.status = IncidentStatusEnum.ACTIVE
        incident.closed_at = None
        self.db.commit()
        return incident
