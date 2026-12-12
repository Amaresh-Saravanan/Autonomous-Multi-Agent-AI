import asyncio
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.access import router as access_router
from app.api.alerts import router as alerts_router
from app.api.audit import router as audit_router
from app.api.command import router as command_router
from app.api.auth import router as auth_router
from app.api.citizen import router as citizen_router
from app.api.health import router as health_router
from app.api.incidents import router as incidents_router
from app.api.ingestion import router as ingestion_router
from app.api.metrics import router as metrics_router
from app.api.recommendations import router as recommendations_router
from app.api.resources import router as resources_router
from app.api.users import router as users_router
from app.api.channels import router as channels_router
from app.api.websocket import router as websocket_router
from app.config import get_settings
from app.errors import register_exception_handlers
from app.infrastructure.redis import get_redis_client
from app.infrastructure.websocket import get_connection_manager, run_pubsub_bridge
from app.ingestion.pollers.runner import start_poller_thread
from app.observability.logging import configure_logging
from app.observability.metrics import API_REQUEST_LATENCY
from app.security.http import BodySizeLimitMiddleware, SecurityHeadersMiddleware
from app.orchestration.graph import start_worker_thread
from app.services.alert_service import start_alert_dispatcher_thread

settings = get_settings()
configure_logging(settings.log_level)


@asynccontextmanager
async def lifespan(app: FastAPI):
    stop_event = start_worker_thread()
    dispatcher_stop_event = start_alert_dispatcher_thread()
    poller_stop_event = start_poller_thread()
    pubsub_stop = asyncio.Event()
    pubsub_task = asyncio.create_task(
        run_pubsub_bridge(get_redis_client(), get_connection_manager(), pubsub_stop)
    )
    yield
    stop_event.set()
    dispatcher_stop_event.set()
    poller_stop_event.set()
    pubsub_stop.set()
    await pubsub_task


IS_PRODUCTION = settings.app_env == "production"
DOCS_PATHS = ("/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect")

# The interactive docs and the OpenAPI schema map every endpoint; useful in
# development, needless attack-surface detail in production (ASVS 14.3).
app = FastAPI(
    title="Disaster Response Platform v2",
    lifespan=lifespan,
    docs_url=None if IS_PRODUCTION else "/docs",
    redoc_url=None if IS_PRODUCTION else "/redoc",
    openapi_url=None if IS_PRODUCTION else "/openapi.json",
)

# The console authenticates with a bearer token, never a cookie, so CORS
# doesn't need credentials; methods and headers are the ones the frontend
# actually sends. A wildcard origin is refused outright.
if "*" in settings.cors_origins_list:
    raise RuntimeError("CORS_ORIGINS must list exact origins, not '*'.")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "X-Device-Id", "X-Device-Secret"],
    max_age=600,
)
app.add_middleware(BodySizeLimitMiddleware, max_bytes=settings.max_body_bytes)
app.add_middleware(SecurityHeadersMiddleware, hsts=IS_PRODUCTION, docs_paths=DOCS_PATHS)

register_exception_handlers(app)
app.include_router(auth_router)
app.include_router(access_router)
app.include_router(health_router)
app.include_router(ingestion_router)
app.include_router(websocket_router)
app.include_router(incidents_router)
app.include_router(recommendations_router)
app.include_router(citizen_router)
app.include_router(alerts_router)
app.include_router(resources_router)
app.include_router(audit_router)
app.include_router(metrics_router)
app.include_router(command_router)
app.include_router(users_router)
app.include_router(channels_router)


@app.middleware("http")
async def record_api_latency(request: Request, call_next):
    start = time.monotonic()
    response = await call_next(request)
    # Label by the route template (/api/v1/incidents/{incident_id}), not the
    # raw path: raw paths would let any caller create unbounded metric series
    # by requesting random URLs (memory exhaustion).
    route = request.scope.get("route")
    path = getattr(route, "path", None) or "unmatched"
    API_REQUEST_LATENCY.labels(path=path, method=request.method).observe(time.monotonic() - start)
    return response


@app.get("/health")
def health() -> dict:
    return {"status": "ok"}
