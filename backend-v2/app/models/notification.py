"""Per-agency notification channels and per-alert delivery attempts
(Alerts page). Console delivery is the WebSocket broadcast; email and
webhook go through app/services/delivery_service.py."""

import enum
import uuid
from datetime import datetime

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Uuid
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base, TimestampMixin, UUIDPkMixin, enum_column


class ChannelEnum(str, enum.Enum):
    CONSOLE = "console"
    EMAIL = "email"
    WEBHOOK = "webhook"


class DeliveryStatusEnum(str, enum.Enum):
    QUEUED = "queued"
    DELIVERED = "delivered"
    RETRYING = "retrying"
    FAILED = "failed"
    CANCELLED = "cancelled"


class AgencyChannel(Base, UUIDPkMixin, TimestampMixin):
    """An email address or webhook URL an agency wants alerts sent to.
    Console needs no row: every agency always gets console delivery."""

    __tablename__ = "agency_channels"

    agency_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("agencies.id"), index=True)
    channel: Mapped[ChannelEnum] = mapped_column(enum_column(ChannelEnum))
    target: Mapped[str] = mapped_column(String(500))  # email address or https URL; never returned by the API
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class AlertDelivery(Base, UUIDPkMixin, TimestampMixin):
    __tablename__ = "alert_deliveries"
    __table_args__ = (Index("ix_alert_deliveries_status_next", "status", "next_attempt_at"),)

    alert_id: Mapped[uuid.UUID] = mapped_column(Uuid(as_uuid=True), ForeignKey("alerts.id"), index=True)
    recipient_agency_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid(as_uuid=True), ForeignKey("agencies.id"), nullable=True
    )
    recipient: Mapped[str] = mapped_column(String(200))
    channel: Mapped[ChannelEnum] = mapped_column(enum_column(ChannelEnum))
    target: Mapped[str | None] = mapped_column(String(500), nullable=True)
    status: Mapped[DeliveryStatusEnum] = mapped_column(enum_column(DeliveryStatusEnum), default=DeliveryStatusEnum.QUEUED)
    attempt: Mapped[int] = mapped_column(Integer, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, default=3)
    error_code: Mapped[int | None] = mapped_column(Integer, nullable=True)
    last_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    next_attempt_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
