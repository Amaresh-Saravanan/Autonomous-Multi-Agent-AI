"""citizen_reports (Phase 2; fed by the citizen normalizer / AG-7)."""

import uuid

from datetime import datetime

from sqlalchemy import Boolean, DateTime, Float, ForeignKey, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPkMixin, enum_column
from app.models.incident import LocationStateEnum


class CitizenReport(Base, UUIDPkMixin, TimestampMixin):
    __tablename__ = "citizen_reports"

    incident_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("incidents.id"), nullable=True, index=True
    )
    reporter_contact: Mapped[str | None] = mapped_column(String(200), nullable=True)
    message: Mapped[str] = mapped_column(Text)
    location_state: Mapped[LocationStateEnum] = mapped_column(enum_column(LocationStateEnum), default=LocationStateEnum.UNKNOWN)
    latitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    longitude: Mapped[float | None] = mapped_column(Float, nullable=True)
    verification_score: Mapped[float] = mapped_column(Float, default=0.0)
    source: Mapped[str] = mapped_column(String(30), default="app")
    claimed_severity: Mapped[float] = mapped_column(Float, default=0.5, server_default="0.5")
    flagged_for_review: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    event_id: Mapped[uuid.UUID | None] = mapped_column(Uuid(as_uuid=True), ForeignKey("events.id"), nullable=True)
    # Operator review (Citizens page): pending until someone verifies or
    # dismisses the report. Reviewing never changes the incident by itself;
    # it records a human judgement next to the trust score.
    review_status: Mapped[str] = mapped_column(String(20), default="pending", server_default="pending")
    reviewed_by: Mapped[str | None] = mapped_column(String(255), nullable=True)
    reviewed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
