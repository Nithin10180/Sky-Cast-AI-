"""SkyCast AI - FastAPI application entrypoint.

Serves the JSON API under /api and the HTML/CSS/JS frontend from the same origin (single Render web service).
Run:  uvicorn app.main:app --host 0.0.0.0 --port $PORT --proxy-headers   (ONE worker on a 512 MB host)
"""
from __future__ import annotations

import hashlib
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.middleware.gzip import GZipMiddleware

from . import __version__, database
from .cities import get_cities
from .config import get_settings
from .errors import AppError, error_body
from .http import close_client
from .routers import air_quality, location, prediction, system, weather
from .services import prediction_service

APP_DIR = Path(__file__).resolve().parent
log = logging.getLogger("skycast")

# (url path, template, nav key). The sidebar in base.html lists these in the same order.
PAGES = [
    ("/", "index.html", "overview"), ("/hourly", "hourly.html", "hourly"), ("/daily", "daily.html", "daily"),
    ("/intelligence", "intelligence.html", "intelligence"),
    ("/lab", "prediction.html", "lab"), ("/map", "map.html", "map"), ("/analytics", "analytics.html", "analytics"),
    ("/performance", "performance.html", "performance"), ("/accuracy", "accuracy.html", "accuracy"),
    ("/air-quality", "air.html", "air"), ("/compare", "compare.html", "compare"), ("/about", "about.html", "about"),
    ("/settings", "settings.html", "settings"),
]

# Dedicated SkyCast Intelligence views routed to the shared template (no duplicate API paths).
INTELLIGENCE_ROUTES = [
    ("/intelligence/adaptive-ai", "adaptive-ai", "SkyCast Adaptive AI", "Predict & Understand"),
    ("/intelligence/trust", "trust", "SkyCast Trust", "Predict & Understand"),
    ("/intelligence/explainable-ai", "explainable-ai", "Explainable AI", "Predict & Understand"),
    ("/intelligence/scoreboard", "scoreboard", "Forecast Scoreboard", "Predict & Understand"),
    ("/intelligence/planner", "planner", "Activity Planner", "Plan Your Day"),
    ("/intelligence/assistant", "assistant", "Weather Assistant", "Plan Your Day"),
    ("/intelligence/comfort", "comfort", "Personal Comfort Score", "Plan Your Day"),
    ("/intelligence/packing", "packing", "Smart Packing Assistant", "Plan Your Day"),
    ("/intelligence/future-replay", "future-replay", "Future Weather Replay", "Explore Weather"),
    ("/intelligence/time-machine", "time-machine", "Weather Time Machine", "Explore Weather"),
    ("/intelligence/anomalies", "anomalies", "Weather Anomaly Detection", "Explore Weather"),
    ("/intelligence/immersive", "immersive", "Immersive Weather Mode", "Explore Weather"),
]


def configure_logging() -> None:
    logging.basicConfig(level=get_settings().log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)  # httpx logs full URLs (incl. coordinates) at INFO


@asynccontextmanager
async def lifespan(app: FastAPI):
    s = get_settings()
    configure_logging()
    cities = get_cities()  # startup validation: raises on a malformed cities.json
    trained = prediction_service.registry().available_cities() if s.enable_ml else {}
    tracking = database.init_db()
    log.info("SkyCast AI %s started: %d cities configured, ML trained for %s, tracking=%s (%s)", __version__, len(cities),
             sorted(trained) or "none", database.status["state"], "persistent" if s.db_is_persistent else "temporary SQLite")
    if s.enable_ml and not trained:
        log.warning("No trained ML artifacts found in %s: the dashboard works, ML features show 'ML model not trained'.", s.artifacts_dir)
    if not s.nominatim_enabled:
        log.info("Reverse geocoding is off (set NOMINATIM_CONTACT to enable it); location detection falls back to coordinates.")
    del tracking
    yield
    await close_client()
    database.dispose()


def _static_hash() -> str:
    """Short content hash of static CSS/JS files so browsers drop stale cached assets after edits."""
    h = hashlib.sha256()
    static_dir = APP_DIR / "static"
    for sub in ("css", "js"):
        for p in sorted((static_dir / sub).rglob("*")):
            if p.is_file() and "vendor" not in p.parts:
                h.update(p.read_bytes())
    return f"{__version__}-{h.hexdigest()[:8]}"


def create_app() -> FastAPI:
    s = get_settings()
    app = FastAPI(
        title="SkyCast AI API", version=__version__, lifespan=lifespan,
        description="Live weather, offline-trained ML temperature forecasts, historical analytics and model evaluation. "
                    "Weather data by Open-Meteo.com (CC BY 4.0).",
        docs_url="/docs" if s.enable_docs else None, redoc_url=None, openapi_url="/openapi.json" if s.enable_docs else None)

    app.add_middleware(GZipMiddleware, minimum_size=800)
    if s.cors_origin_list:  # same-origin by default; only needed for the split Vercel + Render deployment
        app.add_middleware(CORSMiddleware, allow_origins=s.cors_origin_list, allow_methods=["GET", "POST"],
                           allow_headers=["Content-Type", "X-Reconcile-Token"], max_age=600)

    asset_v = _static_hash()
    page_paths = {p[0] for p in PAGES} | {r[0] for r in INTELLIGENCE_ROUTES}

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        resp = await call_next(request)
        h = resp.headers
        h.setdefault("X-Content-Type-Options", "nosniff")
        h.setdefault("X-Frame-Options", "DENY")
        # OSM tile policy needs the Referer origin to be sent.
        h.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        h.setdefault("Permissions-Policy", "geolocation=(self), camera=(), microphone=()")
        if not request.url.path.startswith(("/docs", "/openapi.json")):
            h.setdefault("Content-Security-Policy", content_security_policy())
        if request.url.path.startswith("/api/"):
            h.setdefault("Cache-Control", "no-store")
        elif request.url.path.startswith("/static/"):
            h.setdefault("Cache-Control", "public, no-cache" if s.is_production else "no-store, must-revalidate")
        elif not s.is_production and request.url.path in page_paths and request.cookies.get("skycast_asset_v") != asset_v:
            # Ensure local dev browsers drop any stale cached ES sub-modules once per asset hash.
            h.setdefault("Clear-Site-Data", '"cache"')
            resp.set_cookie("skycast_asset_v", asset_v, max_age=86400, httponly=True, samesite="lax")
        return resp

    _register_errors(app)
    for r in (system.router, weather.router, location.router, air_quality.router, prediction.router):
        app.include_router(r)

    app.mount("/static", StaticFiles(directory=APP_DIR / "static"), name="static")
    templates = Jinja2Templates(directory=APP_DIR / "templates")

    def make_page(template: str, key: str, extra: dict | None = None):
        async def page(request: Request):
            ctx = {"active": key, "version": __version__, "asset_v": asset_v, "github_url": s.github_url, "pages": PAGES,
                   "intel_view": "hub", "intel_title": "SkyCast Intelligence", "intel_category": None}
            if extra:
                ctx.update(extra)
            return templates.TemplateResponse(request, template, ctx)
        return page

    for path, template, key in PAGES:
        app.add_api_route(path, make_page(template, key), methods=["GET"], include_in_schema=False)

    for path, view, title, cat in INTELLIGENCE_ROUTES:
        app.add_api_route(
            path,
            make_page("intelligence.html", "intelligence", {"intel_view": view, "intel_title": title, "intel_category": cat}),
            methods=["GET"],
            include_in_schema=False,
        )

    @app.get("/sw.js", include_in_schema=False)
    async def service_worker():
        return FileResponse(APP_DIR / "static" / "sw.js", media_type="application/javascript", headers={"Cache-Control": "no-cache"})

    return app


def content_security_policy() -> str:
    """The one CSP used by the API server AND by the generated Vercel config (scripts/build_static.py)."""
    return ("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data: https://tile.openstreetmap.org https://*.tile.openstreetmap.org " + _overlay_origin() + "; connect-src 'self'; "
            "font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'")


def _overlay_origin() -> str:
    url = get_settings().overlay_tile_url
    if not url.startswith("https://"):
        return ""
    return url.split("/")[2].replace("{s}", "*")


def _register_errors(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError):
        return JSONResponse(error_body(exc.code, exc.message, exc.details), status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        details = [{"field": ".".join(str(p) for p in e["loc"][1:]) or str(e["loc"][0]), "problem": e["msg"]} for e in exc.errors()[:10]]
        return JSONResponse(error_body("validation_error", "The request parameters are invalid.", {"errors": details}), status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_: Request, exc: StarletteHTTPException):
        code = {404: "not_found", 405: "method_not_allowed"}.get(exc.status_code, "http_error")
        return JSONResponse(error_body(code, str(exc.detail)), status_code=exc.status_code, headers=getattr(exc, "headers", None))

    @app.exception_handler(Exception)
    async def unhandled(request: Request, exc: Exception):
        log.exception("unhandled error on %s", request.url.path)  # path only: no query string, so no coordinates are logged
        return JSONResponse(error_body("internal_error", "Something went wrong on the server."), status_code=500)


app = create_app()
