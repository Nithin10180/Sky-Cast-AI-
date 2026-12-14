"""Shared fixtures.

The whole suite runs offline: the app talks to tests/fake_upstream.py (a fake of the free Open-Meteo / Nominatim
APIs, started in a background thread on a free port). A small model set is trained once per session on SYNTHETIC
data in a temp directory, purely to exercise the code paths; those numbers are never real weather results.
"""
from __future__ import annotations

import os
import shutil
import socket
import tempfile
import threading
import time
from pathlib import Path

import httpx
import pytest


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PORT = _free_port()
BASE = f"http://127.0.0.1:{PORT}"
TMP = Path(tempfile.mkdtemp(prefix="skycast-tests-"))
ARTIFACTS = TMP / "artifacts"

# Ensure loopback requests to the in-process fake upstream bypass any system HTTP(S)_PROXY.
_existing_no_proxy = [x.strip() for x in os.environ.get("NO_PROXY", "").split(",") if x.strip()]
for _host in ("127.0.0.1", "localhost"):
    if _host not in _existing_no_proxy:
        _existing_no_proxy.append(_host)
os.environ["NO_PROXY"] = ",".join(_existing_no_proxy)
os.environ["no_proxy"] = os.environ["NO_PROXY"]

# Must be set before any `app` module reads settings.
os.environ.update({
    "OPEN_METEO_FORECAST_URL": f"{BASE}/v1/forecast", "OPEN_METEO_ARCHIVE_URL": f"{BASE}/v1/archive",
    "OPEN_METEO_GEOCODING_URL": f"{BASE}/v1/search", "OPEN_METEO_AIR_QUALITY_URL": f"{BASE}/v1/air-quality",
    "PHOTON_URL": f"{BASE}/photon", "MET_NO_FORECAST_URL": f"{BASE}/metno",
    "NOMINATIM_URL": f"{BASE}/reverse", "NOMINATIM_CONTACT": "tests@example.invalid",
    "HTTP_BACKOFF_S": "0.01", "HTTP_RETRIES": "1", "DATABASE_URL": f"sqlite:///{TMP / 'test.db'}",
    "DATA_DIR": str(TMP / "data"), "ARTIFACTS_DIR": str(ARTIFACTS), "ENVIRONMENT": "test", "RATE_LIMIT_PER_MIN": "100000",
    "RATE_LIMIT_PREDICT_PER_MIN": "100000", "CORS_ORIGINS": "", "ENABLE_XGBOOST": "false",
})


@pytest.fixture(scope="session", autouse=True)
def upstream():
    import uvicorn
    from tests.fake_upstream import app as fake

    server = uvicorn.Server(uvicorn.Config(fake, host="127.0.0.1", port=PORT, log_level="warning"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    for _ in range(200):
        if server.started:
            break
        time.sleep(0.05)
    assert server.started, "fake upstream did not start"
    yield BASE
    server.should_exit = True
    thread.join(timeout=5)
    shutil.rmtree(TMP, ignore_errors=True)


def set_scene(**params) -> None:
    httpx.get(f"{BASE}/__scene", params=params, timeout=5).raise_for_status()


@pytest.fixture
def scene():
    """Control the fake upstream from a test (never import conftest directly: that would load a second copy of it)."""
    return set_scene


@pytest.fixture(scope="session")
def synthetic_artifacts() -> Path:
    """Train linear / tree / forest for Bengaluru on synthetic data (fast mode) into a temp artifacts dir."""
    from app.cities import get_cities
    from app.ml import train as T
    from tests.synth import make_city_frame

    city = get_cities()["bengaluru"]
    raw = make_city_frame(days=420, seed=1)
    result = T.train_city(raw, city, models=["linear_regression", "decision_tree", "random_forest"], horizons=[1, 6],
                          fast=True, cv_folds=2, n_jobs=1, log=lambda *a, **k: None)
    T.save_city_artifacts(ARTIFACTS, "bengaluru", result)
    return ARTIFACTS


@pytest.fixture(scope="session")
def client(synthetic_artifacts):
    from fastapi.testclient import TestClient
    from app.main import create_app

    with TestClient(create_app()) as c:
        yield c


@pytest.fixture(autouse=True)
def _isolate(request):
    """Fresh caches, cooldowns, rate-limit buckets and fake-upstream scene for every test."""
    from app import http, ratelimit
    from app.services import air_quality_service, geocoding_service, weather_service

    for mod in (weather_service, air_quality_service, geocoding_service):
        mod._cache = None
    weather_service._ml_cache = None
    http.reset_cooldowns()
    ratelimit.reset()
    set_scene(code=2)
    yield
    http.reset_cooldowns()
    set_scene(code=2)


@pytest.fixture
def clean_db(client):
    from app import database as db
    from sqlalchemy import delete

    with db.session() as s:
        s.execute(delete(db.Prediction))
        s.commit()
    yield db
