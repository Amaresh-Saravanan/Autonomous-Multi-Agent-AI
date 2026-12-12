"""Per-alert deliveries (Alerts page). Every recipient agency gets a console
delivery (the WebSocket broadcast) plus one email/webhook delivery per
enabled AgencyChannel. Status flow for email/webhook:

    queued -> delivered
           -> retrying (backoff doubles per attempt) -> ... -> failed (error_code)

Console deliveries are delivered the moment the alert is broadcast. An alert
held for its undo window keeps its deliveries queued; cancelling the alert
cancels them."""

import json
import logging
from datetime import timedelta
from typing import Protocol

import httpx
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import clock
from app.config import get_settings
from app.infrastructure.redis import RedisLike, get_redis_client
from app.models.alert import Alert, AlertStatusEnum
from app.models.notification import AgencyChannel, AlertDelivery, ChannelEnum, DeliveryStatusEnum
from app.models.security import Agency

logger = logging.getLogger("app.delivery")

NO_RESPONSE = 0  # error_code when the target never answered (timeout, DNS, refused)


class DeliveryError(Exception):
    def __init__(self, error_code: int, message: str = ""):
        super().__init__(message or f"delivery failed ({error_code})")
        self.error_code = error_code


class Sender(Protocol):
    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        """Deliver or raise DeliveryError."""


class LoggingEmailSender:
    """ponytail: no email provider is wired yet, so this logs and reports
    success; the queued/delivered status flow is still real. Replace with an
    SMTP or provider-API sender once one is configured."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        logger.info("email alert %s to %s (%s): %s", alert.id, delivery.recipient,
                    _mask(delivery.target), alert.message)


class HttpWebhookSender:
    """POSTs the alert as JSON. Any non-2xx answer fails with its status code."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        try:
            resp = httpx.post(
                delivery.target or "",
                json={"alert_id": str(alert.id), "incident_id": str(alert.incident_id),
                      "level": alert.level.value, "message": alert.message},
                timeout=get_settings().webhook_timeout_seconds,
            )
        except httpx.HTTPError as exc:
            raise DeliveryError(NO_RESPONSE, type(exc).__name__) from exc
        if not 200 <= resp.status_code < 300:
            raise DeliveryError(resp.status_code)


SENDERS: dict[ChannelEnum, Sender] = {
    ChannelEnum.EMAIL: LoggingEmailSender(),
    ChannelEnum.WEBHOOK: HttpWebhookSender(),
}


def _mask(target: str | None) -> str:
    if not target:
        return "-"
    if "@" in target:
        name, _, domain = target.partition("@")
        return f"{name[:1]}***@{domain}"
    return target.split("?", 1)[0]


def broadcast(alert: Alert, event_type: str, extra: dict | None = None,
              redis_client: RedisLike | None = None) -> None:
    """Push an event to the alert's audience over the existing alerts:*
    channels (WebSocket bridge). Old clients only read incident_id/level/
    message, so those are always present."""
    client = redis_client or get_redis_client()
    channel = "alerts:global" if alert.is_global else f"alerts:{alert.target_agency_id or 'unassigned'}"
    client.publish(channel, json.dumps({
        "type": event_type, "alert_id": str(alert.id), "incident_id": str(alert.incident_id),
        "level": alert.level.value, "message": alert.message, **(extra or {}),
    }, default=str))


def _recipient_agencies(db: Session, alert: Alert) -> list[Agency]:
    if alert.is_global:
        return list(db.scalars(select(Agency).order_by(Agency.name)))
    if alert.target_agency_id is None:
        return []
    agency = db.get(Agency, alert.target_agency_id)
    return [agency] if agency else []


def create_deliveries(db: Session, alert: Alert) -> list[AlertDelivery]:
    """Rows for every recipient/channel. A published alert's console rows are
    delivered at once and its email/webhook rows are due now; a QUEUED alert's
    rows wait for publication. The caller commits."""
    published = alert.status == AlertStatusEnum.PUBLISHED
    now = clock.now()
    max_attempts = get_settings().delivery_max_attempts
    agencies = _recipient_agencies(db, alert)
    channels = db.scalars(select(AgencyChannel).where(
        AgencyChannel.agency_id.in_([a.id for a in agencies]), AgencyChannel.enabled.is_(True)
    )).all() if agencies else []
    rows = []
    for agency in agencies:
        rows.append(AlertDelivery(
            alert_id=alert.id, recipient_agency_id=agency.id, recipient=agency.name, channel=ChannelEnum.CONSOLE,
            status=DeliveryStatusEnum.DELIVERED if published else DeliveryStatusEnum.QUEUED,
            attempt=1 if published else 0, max_attempts=1, last_attempt_at=now if published else None,
        ))
        for ch in (c for c in channels if c.agency_id == agency.id and c.channel != ChannelEnum.CONSOLE):
            rows.append(AlertDelivery(
                alert_id=alert.id, recipient_agency_id=agency.id, recipient=agency.name, channel=ch.channel,
                target=ch.target, status=DeliveryStatusEnum.QUEUED, attempt=0, max_attempts=max_attempts,
                next_attempt_at=now if published else None,
            ))
    db.add_all(rows)
    return rows


def on_published(db: Session, alert: Alert) -> None:
    """A held alert went out: console rows delivered, the rest due now."""
    now = clock.now()
    for d in db.scalars(select(AlertDelivery).where(AlertDelivery.alert_id == alert.id,
                                                    AlertDelivery.status == DeliveryStatusEnum.QUEUED)):
        if d.channel == ChannelEnum.CONSOLE:
            d.status, d.attempt, d.last_attempt_at = DeliveryStatusEnum.DELIVERED, 1, now
        else:
            d.next_attempt_at = now


def cancel_for_alert(db: Session, alert: Alert) -> int:
    rows = db.scalars(select(AlertDelivery).where(
        AlertDelivery.alert_id == alert.id,
        AlertDelivery.status.in_([DeliveryStatusEnum.QUEUED, DeliveryStatusEnum.RETRYING]),
    )).all()
    for d in rows:
        d.status = DeliveryStatusEnum.CANCELLED
    return len(rows)


def process_due(db: Session, redis_client: RedisLike | None = None) -> int:
    """Attempt every email/webhook delivery that is due on a published alert."""
    settings = get_settings()
    now = clock.now()
    candidates = db.scalars(select(AlertDelivery).where(
        AlertDelivery.status.in_([DeliveryStatusEnum.QUEUED, DeliveryStatusEnum.RETRYING]),
        AlertDelivery.channel != ChannelEnum.CONSOLE,
        AlertDelivery.next_attempt_at.is_not(None),
    )).all()
    attempted = 0
    for d in candidates:
        if clock.aware(d.next_attempt_at) > now:
            continue
        alert = db.get(Alert, d.alert_id)
        if alert is None or alert.status != AlertStatusEnum.PUBLISHED:
            continue
        attempted += 1
        d.attempt += 1
        d.last_attempt_at = now
        try:
            SENDERS[d.channel].send(d, alert)
            d.status, d.error_code, d.next_attempt_at = DeliveryStatusEnum.DELIVERED, None, None
        except DeliveryError as exc:
            d.error_code = exc.error_code
            if d.attempt >= d.max_attempts:
                d.status, d.next_attempt_at = DeliveryStatusEnum.FAILED, None
            else:
                delay = settings.delivery_backoff_seconds * 2 ** (d.attempt - 1)
                d.status, d.next_attempt_at = DeliveryStatusEnum.RETRYING, now + timedelta(seconds=delay)
        except Exception:  # noqa: BLE001 - a sender bug must not stop the worker
            logger.exception("sender crashed for delivery %s", d.id)
            d.error_code = NO_RESPONSE
            d.status = DeliveryStatusEnum.FAILED if d.attempt >= d.max_attempts else DeliveryStatusEnum.RETRYING
            d.next_attempt_at = None if d.status == DeliveryStatusEnum.FAILED else now + timedelta(
                seconds=settings.delivery_backoff_seconds * 2 ** (d.attempt - 1))
        db.commit()
        broadcast(alert, "delivery_status", {
            "delivery_id": str(d.id), "channel": d.channel.value, "status": d.status.value,
            "attempt": d.attempt, "error_code": d.error_code,
        }, redis_client)
    return attempted


def retry_failed(db: Session, alert: Alert) -> int:
    """Re-queue this alert's failed deliveries with a fresh set of attempts."""
    now = clock.now()
    failed = db.scalars(select(AlertDelivery).where(
        AlertDelivery.alert_id == alert.id, AlertDelivery.status == DeliveryStatusEnum.FAILED
    )).all()
    for d in failed:
        d.status, d.attempt, d.error_code, d.next_attempt_at = DeliveryStatusEnum.QUEUED, 0, None, now
    return len(failed)


def channel_summary(deliveries: list[AlertDelivery]) -> dict:
    """{console: "ok"|None, email: {sent, total}|None, webhook: "ok"|"failed"|None}."""
    by = {c: [d for d in deliveries if d.channel == c] for c in ChannelEnum}
    console = by[ChannelEnum.CONSOLE]
    email = by[ChannelEnum.EMAIL]
    webhook = by[ChannelEnum.WEBHOOK]
    if any(d.status == DeliveryStatusEnum.FAILED for d in webhook):
        webhook_state = "failed"
    elif webhook and all(d.status == DeliveryStatusEnum.DELIVERED for d in webhook):
        webhook_state = "ok"
    else:
        webhook_state = None
    return {
        "console": "ok" if console and all(d.status == DeliveryStatusEnum.DELIVERED for d in console) else None,
        "email": {"sent": sum(d.status == DeliveryStatusEnum.DELIVERED for d in email), "total": len(email)} if email else None,
        "webhook": webhook_state,
    }
