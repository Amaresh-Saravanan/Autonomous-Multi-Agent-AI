"""alerts (Phase 2, 21)."""

import enum
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, String, Text, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPkMixin, enum_column


class AlertLevelEnum(str, enum.Enum):
    INFO = "INFO"
    WARNING = "WARNING"
    HIGH = "HIGH"
    CRITICAL = "CRITICAL"


class AlertStatusEnum(str, enum.Enum):
    PUBLISHED = "PUBLISHED"
    SUPPRESSED = "SUPPRESSED"
    # Approval alerts wait out the decision's undo window before publishing;
    # an undo inside the window cancels them so they are never delivered.
    QUEUED = "QUEUED"
    CANCELLED = "CANCELLED"


class Alert(Base, UUIDPkMixin, TimestampMixin):
    __tablename__ = "alerts"
    __table_args__ = (
        Index("ix_alerts_incident_id", "incident_id"),
        Index("ix_alerts_target_agency_id", "target_agency_id"),
        Index("ix_alerts_dedup_key", "dedup_key"),
    )

    incident_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("incidents.id"))
    level: Mapped[AlertLevelEnum] = mapped_column(enum_column(AlertLevelEnum))
    message: Mapped[str] = mapped_column(Text)
    target_agency_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("agencies.id"), nullable=True
    )
    is_global: Mapped[bool] = mapped_column(Boolean, default=False, server_default="0")
    dedup_key: Mapped[str] = mapped_column(String(300))
    status: Mapped[AlertStatusEnum] = mapped_column(enum_column(AlertStatusEnum), default=AlertStatusEnum.PUBLISHED)
    # Set for alerts created by a human approval (Command page): which
    # recommendation they came from and when a QUEUED one may be delivered.
    recommendation_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("recommendations.id"), nullable=True, index=True
    )
    deliver_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    acknowledged_by_user_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("users.id"), nullable=True
    )
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
