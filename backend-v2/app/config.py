"""Centralized configuration. All settings come from environment variables
(or `.env`); nothing here is a hardcoded secret, model name, or infra URL."""

from functools import lru_cache
from typing import Literal

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    app_env: Literal["development", "test", "production"] = "development"
    debug: bool = False

    database_url: str = "sqlite:///./v2_dev.db"
    # No in-process fallback scheme here on purpose (V1 problem #2 was a
    # silent memory downgrade on Redis outage) — `uvicorn app.main:app`
    # genuinely requires a reachable Redis; use QUEUE_BACKEND=memory only
    # in tests, never as a production default.
    redis_url: str = "redis://localhost:6379/0"

    jwt_secret: str | None = None
    jwt_algorithm: str = "HS256"
    jwt_access_token_expire_minutes: int = 60
    # Failed logins allowed per email + client IP inside the window before
    # the API answers 429 (the per-IP limit is 6x this).
    login_max_attempts: int = 5
    login_window_seconds: float = 900.0

    # Command page: an approve/reject can be undone by the same user for this
    # long, and approval alerts are held (QUEUED) for the same window.
    decision_undo_seconds: int = 60
    # How often the dispatcher thread publishes due alerts and runs due
    # email/webhook deliveries.
    alert_dispatch_interval_seconds: float = 5.0
    # The dispatcher only queries the database when something is due (see
    # services/dispatch_schedule.py). This is the safety-net full pass; keep
    # it long so a scale-to-zero database (Neon free tier) can suspend.
    alert_sweep_interval_seconds: float = 3600.0
    # Email/webhook delivery: attempts before a delivery is marked failed, and
    # the first retry delay (doubles per attempt).
    delivery_max_attempts: int = 3
    delivery_backoff_seconds: int = 30
    webhook_timeout_seconds: float = 5.0
    # Alerts page context line: resources within this radius count as "in range".
    resources_in_range_km: float = 50.0

    llm_provider: str = "groq"
    llm_model: str = "llama-3.3-70b-versatile"
    groq_api_key: str | None = None

    cors_origins: str = "http://localhost:3000"

    # Security (OWASP ASVS V12/V13/V14). How many reverse proxies sit in front
    # of the API and append to X-Forwarded-For: the client IP used by rate
    # limits is the entry that many hops from the right. 0 = use the socket
    # peer address. Render's edge adds one hop (render.yaml sets 1).
    trusted_proxy_hops: int = 0
    # Largest request body accepted (bytes). The biggest legitimate body is a
    # 500-row resource import; 1 MiB leaves plenty of headroom.
    max_body_bytes: int = 1_048_576
    # Prometheus scrape token for /api/v1/health/metrics. Unset in production
    # = the endpoint answers 404, so latency/route data isn't public.
    metrics_token: str | None = None
    # Device-credential callers (the Next.js citizen proxy) per minute, per
    # device. Caps LLM spend and report floods even if the proxy is bypassed.
    device_requests_per_minute: int = 120

    queue_backend: Literal["memory", "redis"] = "memory"
    # How long the worker's BRPOP blocks when the queue is empty. Only affects
    # idle Redis command volume (and shutdown latency), not job latency.
    queue_block_seconds: float = 1.0

    routing_provider: Literal["fallback", "osrm"] = "fallback"
    osrm_url: str | None = None

    log_level: str = "INFO"

    # Email alerts. With no SMTP_HOST, emails are logged instead of sent.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_from: str | None = None
    smtp_starttls: bool = True
    smtp_timeout_seconds: float = 10.0

    map_provider: str = "leaflet"

    pollers_enabled: bool = False
    poll_interval_seconds: int = 900
    poller_min_magnitude: float = 2.5
    # "name:lat:lon,name:lat:lon,..." -- string, not list, so pydantic-settings
    # doesn't try to JSON-parse a plain CSV env var (see cors_origins above).
    poller_points: str = "Erode:11.341:77.7172,Chennai:13.0827:80.2707,Mumbai:19.0760:72.8777"
    # "min_lon,min_lat,max_lon,max_lat" -- same ordering as SatelliteEvent.area_bounds.
    poller_bbox: str = "68,6,98,38"

    @property
    def poller_points_list(self) -> list[tuple[str, float, float]]:
        points = []
        for entry in self.poller_points.split(","):
            if not entry.strip():
                continue
            name, lat, lon = entry.split(":")
            points.append((name.strip(), float(lat), float(lon)))
        return points

    @property
    def poller_bbox_tuple(self) -> tuple[float, float, float, float]:
        min_lon, min_lat, max_lon, max_lat = (float(v) for v in self.poller_bbox.split(","))
        return min_lon, min_lat, max_lon, max_lat

    @field_validator("database_url")
    @classmethod
    def _use_psycopg3_driver(cls, url: str) -> str:
        # Hosted Postgres (Neon, Render, Heroku-style) hands out bare
        # postgres:// or postgresql:// URLs; SQLAlchemy maps those to
        # psycopg2, which isn't installed. Pin the psycopg (v3) driver and keep
        # the query string (e.g. Neon's sslmode=require) untouched.
        for prefix in ("postgres://", "postgresql://"):
            if url.startswith(prefix):
                return "postgresql+psycopg://" + url[len(prefix):]
        return url

    @model_validator(mode="after")
    def _require_jwt_secret_outside_dev(self) -> "Settings":
        if self.jwt_secret:
            return self
        if self.app_env == "development":
            # ponytail: dev-only fallback so `uvicorn --reload` works with no .env;
            # raise instead of substituting a secret the moment APP_ENV != development.
            self.jwt_secret = "dev-only-insecure-secret-do-not-use-in-production"
            return self
        raise RuntimeError(
            "JWT_SECRET is required when APP_ENV is not 'development'. "
            "Refusing to start with no secret configured."
        )

    @model_validator(mode="after")
    def _require_strong_secret_in_production(self) -> "Settings":
        if self.app_env == "production" and self.jwt_secret and (
            len(self.jwt_secret) < 32 or "change-me" in self.jwt_secret.lower()
        ):
            raise RuntimeError(
                "JWT_SECRET must be at least 32 characters and not a placeholder when APP_ENV=production."
            )
        return self

    @property
    def cors_origins_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
