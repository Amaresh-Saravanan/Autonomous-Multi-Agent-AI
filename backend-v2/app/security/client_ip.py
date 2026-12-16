"""Client IP for rate limiting, safe behind reverse proxies.

X-Forwarded-For is a list that every proxy appends to; anything left of the
entries our own proxies added was written by the client and can be forged.
With TRUSTED_PROXY_HOPS=n we take the n-th entry from the right, i.e. the
address our outermost trusted proxy actually saw. With 0 we use the socket
peer. Never the left-most entry (OWASP: don't trust client-supplied IPs)."""

from starlette.requests import HTTPConnection

from app.config import get_settings


def client_ip(conn: HTTPConnection) -> str:
    hops = max(0, get_settings().trusted_proxy_hops)
    if hops:
        raw = conn.headers.get("x-forwarded-for", "")
        parts = [p.strip() for p in raw.split(",") if p.strip()]
        if len(parts) >= hops:
            return parts[-hops]
    return conn.client.host if conn.client else "unknown"
