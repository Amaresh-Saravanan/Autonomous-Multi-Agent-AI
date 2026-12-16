FROM python:3.11-slim

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY . .
RUN useradd --system --create-home app && chown -R app:app /app
USER app

EXPOSE 8001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s \
  CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/api/v1/health/live' % os.environ.get('PORT', '8001'), timeout=3).status == 200 else 1)"

# Migrations are applied before the server starts. Run exactly ONE process:
# the agent queue worker runs inside the API process (see app/main.py lifespan).
# SEED_ON_START=1 runs the idempotent seed (admin + devices from env) first,
# for hosts with no shell or pre-deploy hook. PORT is set by hosts like Render.
# Forwarded headers are trusted only from FORWARDED_ALLOW_IPS (default: none
# but localhost), so a client can't spoof its IP; the app reads the real
# client IP itself with TRUSTED_PROXY_HOPS (app/security/client_ip.py).
CMD ["sh", "-c", "alembic upgrade head && if [ \"$SEED_ON_START\" = \"1\" ]; then python -m app.seed; fi && exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8001} --proxy-headers --forwarded-allow-ips=\"${FORWARDED_ALLOW_IPS:-127.0.0.1}\""]
