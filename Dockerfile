# SkyCast AI - single-service image for the Render FREE web service (512 MB RAM, 1 Uvicorn worker).
# Only runtime dependencies are installed; models are NOT trained here: artifacts/ is copied in from git.
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    ENVIRONMENT=production \
    PORT=10000

WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app
COPY artifacts ./artifacts
COPY scripts ./scripts

# Unprivileged user; data/ holds the temporary SQLite file when no DATABASE_URL is set.
RUN useradd --create-home --uid 10001 skycast && mkdir -p /app/data && chown -R skycast:skycast /app/data
USER skycast

EXPOSE 10000
HEALTHCHECK --interval=60s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import os,urllib.request as u; u.urlopen('http://127.0.0.1:%s/api/health' % os.environ.get('PORT','10000'), timeout=4)"

# One worker on purpose: the free tier has 512 MB and the model/response caches are per process.
# --proxy-headers lets the per-IP rate limiter see the real client behind Render's proxy.
# --no-access-log: request URLs carry the visitor's (2-decimal) coordinates, so they are not written to logs.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --workers 1 --proxy-headers --forwarded-allow-ips='*' --no-server-header --no-access-log"]
