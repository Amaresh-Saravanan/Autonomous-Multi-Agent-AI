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
import smtplib
import ssl
from email.message import EmailMessage
from datetime import timedelta
from typing import Protocol

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app import clock
from app.config import get_settings
from app.infrastructure.redis import RedisLike, get_redis_client
from app.models.alert import Alert, AlertStatusEnum
from app.models.notification import AgencyChannel, AlertDelivery, ChannelEnum, DeliveryStatusEnum
from app.models.security import Agency
from app.security.outbound import UnsafeUrlError, check_webhook_url
from app.services.dispatch_schedule import get_dispatch_schedule

logger = logging.getLogger("app.delivery")

NO_RESPONSE = 0  # error_code when the target never answered (timeout, DNS, refused)
BLOCKED_TARGET = -1  # error_code when the webhook URL is not a public https address


class DeliveryError(Exception):
    def __init__(self, error_code: int, message: str = ""):
        super().__init__(message or f"delivery failed ({error_code})")
        self.error_code = error_code


class Sender(Protocol):
    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        """Deliver or raise DeliveryError."""


class LoggingEmailSender:
    """Used when SMTP_HOST is not set (local dev, tests): logs and reports
    success, so the queued/delivered status flow still runs end to end."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        logger.info("email alert %s to %s (%s): %s", alert.id, delivery.recipient,
                    _mask(delivery.target), alert.message)


class SmtpEmailSender:
    """Sends the alert over SMTP (any provider: Gmail app password, Brevo,
    SendGrid, Amazon SES SMTP). A rejected message fails with the server's
    SMTP reply code; an unreachable server fails with NO_RESPONSE, and both
    go through the normal retry/backoff."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        s = get_settings()
        msg = EmailMessage()
        msg["From"] = s.smtp_from or s.smtp_username or "alerts@localhost"
        msg["To"] = delivery.target or ""
        msg["Subject"] = f"[{alert.level.value.upper()}] Disaster alert"
        msg.set_content(
            f"{alert.message}\n\nLevel: {alert.level.value}\nIncident: {alert.incident_id}\n"
            f"Alert: {alert.id}\n\nSent to {delivery.recipient} by the disaster response platform."
        )
        try:
            with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=s.smtp_timeout_seconds) as smtp:
                if s.smtp_starttls:
                    smtp.starttls(context=ssl.create_default_context())
                if s.smtp_username and s.smtp_password:
                    smtp.login(s.smtp_username, s.smtp_password)
                smtp.send_message(msg)
        except smtplib.SMTPResponseException as exc:
            raise DeliveryError(exc.smtp_code, "smtp rejected") from exc
        except smtplib.SMTPRecipientsRefused as exc:
            code = next(iter(exc.recipients.values()))[0] if exc.recipients else NO_RESPONSE
            raise DeliveryError(code, "recipient refused") from exc
        except (OSError, smtplib.SMTPException) as exc:
            raise DeliveryError(NO_RESPONSE, type(exc).__name__) from exc


class _EmailSender:
    """Picks SMTP when SMTP_HOST is configured, else the logging sender.
    Decided per send so a settings change needs no code change."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        sender = SmtpEmailSender() if get_settings().smtp_host else LoggingEmailSender()
        sender.send(delivery, alert)


class HttpWebhookSender:
    """POSTs the alert as JSON. Any non-2xx answer fails with its status code."""

    def send(self, delivery: AlertDelivery, alert: Alert) -> None:
        try:
            target = check_webhook_url(delivery.target or "")
        except UnsafeUrlError as exc:
            # Re-checked at send time: a hostname that now resolves to a
            # private address must not be fetched (SSRF).
            raise DeliveryError(BLOCKED_TARGET, str(exc)) from exc
        try:
            resp = httpx.post(
                target,
                follow_redirects=False,
                json={"alert_id": str(alert.id), "incident_id": str(alert.incident_id),
                      "level": alert.level.value, "message": alert.message},
                timeout=get_settings().webhook_timeout_seconds,
            )
        except httpx.HTTPError as exc:
            raise DeliveryError(NO_RESPONSE, type(exc).__name__) from exc
        if not 200 <= resp.status_code < 300:
            raise DeliveryError(resp.status_code)


SENDERS: dict[ChannelEnum, Sender] = {
    ChannelEnum.EMAIL: _EmailSender(),
    ChannelEnum.WEBHOOK: HttpWebhookSender(),
}


def _mask(target: str | None) -> str:
    if not target:
        return "-"
    if "@" in target:
        name, _, domain = target.partition("@")
        return f"{name[:1]}***@{domain}"
    # A webhook path often is the secret (chat webhooks put the token in
    # it), so only the scheme and host are shown.
    scheme, sep, rest = target.partition("://")
    host = rest.split("/", 1)[0].split("?", 1)[0].rsplit("@", 1)[-1]
    return f"{scheme}://{host}/…" if sep and host else "-"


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
    if published and any(r.channel != ChannelEnum.CONSOLE for r in rows):
        get_dispatch_schedule().request(now)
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
            get_dispatch_schedule().request(now)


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
            if d.attempt >= d.max_attempts or exc.error_code == BLOCKED_TARGET:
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
    if failed:
        get_dispatch_schedule().request(now)
    return len(failed)


def next_attempt_at(db: Session):
    """Earliest pending email/webhook attempt, or None."""
    return db.scalar(select(func.min(AlertDelivery.next_attempt_at)).where(
        AlertDelivery.status.in_([DeliveryStatusEnum.QUEUED, DeliveryStatusEnum.RETRYING]),
        AlertDelivery.channel != ChannelEnum.CONSOLE,
    ))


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
