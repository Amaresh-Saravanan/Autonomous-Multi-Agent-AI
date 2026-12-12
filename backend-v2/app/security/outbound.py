"""Outbound URL checks for webhooks (OWASP SSRF prevention cheat sheet,
ASVS 12.6.1 / 5.2.6).

A webhook URL is chosen by an admin and fetched by the server, so it could
be pointed at the cloud metadata service (169.254.169.254), localhost or the
private network. Only https URLs whose host resolves exclusively to public
addresses are allowed, and the check runs both when the URL is saved and
right before every delivery (the DNS answer may have changed). Redirects are
never followed by the sender.

ponytail: the address is checked, then httpx resolves it again to connect,
so a DNS server answering differently within that gap (rebinding) is not
covered. Upgrade trigger: webhooks to third-party endpoints we don't vet;
then connect to the checked IP with an explicit Host/SNI."""

import ipaddress
import socket
from urllib.parse import urlsplit

MAX_URL_LENGTH = 500


class UnsafeUrlError(ValueError):
    pass


def _resolve(host: str, port: int) -> list[str]:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise UnsafeUrlError("webhook host doesn't resolve") from exc
    return sorted({info[4][0] for info in infos})


def check_webhook_url(url: str, *, resolver=None) -> str:
    """Returns the URL unchanged if it is safe to POST to, else raises."""
    if not isinstance(url, str) or len(url) > MAX_URL_LENGTH:
        raise UnsafeUrlError("webhook URL is too long")
    parts = urlsplit(url.strip())
    if parts.scheme != "https":
        raise UnsafeUrlError("webhook URL must use https")
    if parts.username or parts.password:
        raise UnsafeUrlError("webhook URL can't contain a username or password")
    host = parts.hostname
    if not host:
        raise UnsafeUrlError("webhook URL needs a host")
    if host.lower() in {"localhost", "localhost.localdomain"} or host.lower().endswith(".internal"):
        raise UnsafeUrlError("webhook host must be public")
    try:
        port = parts.port or 443
    except ValueError as exc:
        raise UnsafeUrlError("webhook URL has an invalid port") from exc
    addresses = (resolver or _resolve)(host, port)
    if not addresses:
        raise UnsafeUrlError("webhook host doesn't resolve")
    for addr in addresses:
        ip = ipaddress.ip_address(addr.split("%", 1)[0])
        if not ip.is_global or ip.is_multicast:
            raise UnsafeUrlError("webhook host must resolve to public addresses only")
    return url.strip()
