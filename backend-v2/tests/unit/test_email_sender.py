"""SMTP email sender: used only when SMTP_HOST is set; SMTP errors become
DeliveryError codes so the normal retry/backoff applies."""

import smtplib
import uuid
from types import SimpleNamespace

import pytest

from app.config import get_settings
from app.models.alert import AlertLevelEnum
from app.services import delivery_service
from app.services.delivery_service import DeliveryError, NO_RESPONSE, SmtpEmailSender


class _FakeSMTP:
    instances = []
    fail = None

    def __init__(self, host, port, timeout):
        self.host, self.port = host, port
        self.sent = []
        self.calls = []
        _FakeSMTP.instances.append(self)

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def starttls(self, context=None):
        self.calls.append("starttls")

    def login(self, user, password):
        self.calls.append(("login", user))

    def send_message(self, msg):
        if _FakeSMTP.fail:
            raise _FakeSMTP.fail
        self.sent.append(msg)


@pytest.fixture
def smtp(monkeypatch):
    _FakeSMTP.instances, _FakeSMTP.fail = [], None
    monkeypatch.setattr(smtplib, "SMTP", _FakeSMTP)
    s = get_settings()
    for k, v in {"smtp_host": "smtp.example.org", "smtp_port": 587, "smtp_username": "u",
                 "smtp_password": "p", "smtp_from": "alerts@example.org", "smtp_starttls": True}.items():
        monkeypatch.setattr(s, k, v)
    return _FakeSMTP


def _alert():
    return SimpleNamespace(id=uuid.uuid4(), incident_id=uuid.uuid4(), level=AlertLevelEnum.CRITICAL,
                           message="AG-1: raise_severity")


def _delivery():
    return SimpleNamespace(target="ops@city.example.org", recipient="City EOC")


def test_sends_over_smtp_with_tls_and_login(smtp):
    SmtpEmailSender().send(_delivery(), _alert())
    conn = smtp.instances[0]
    assert (conn.host, conn.port) == ("smtp.example.org", 587)
    assert conn.calls == ["starttls", ("login", "u")]
    msg = conn.sent[0]
    assert msg["To"] == "ops@city.example.org" and msg["From"] == "alerts@example.org"
    assert "CRITICAL" in msg["Subject"] and "AG-1: raise_severity" in msg.get_content()


def test_rejection_maps_to_smtp_code(smtp):
    smtp.fail = smtplib.SMTPResponseException(550, b"mailbox unavailable")
    with pytest.raises(DeliveryError) as e:
        SmtpEmailSender().send(_delivery(), _alert())
    assert e.value.error_code == 550


def test_unreachable_server_is_no_response(smtp):
    smtp.fail = ConnectionRefusedError()
    with pytest.raises(DeliveryError) as e:
        SmtpEmailSender().send(_delivery(), _alert())
    assert e.value.error_code == NO_RESPONSE


def test_without_smtp_host_emails_are_only_logged(monkeypatch):
    monkeypatch.setattr(get_settings(), "smtp_host", None)
    monkeypatch.setattr(smtplib, "SMTP", lambda *a, **k: (_ for _ in ()).throw(AssertionError("no SMTP")))
    delivery_service.SENDERS[delivery_service.ChannelEnum.EMAIL].send(_delivery(), _alert())
