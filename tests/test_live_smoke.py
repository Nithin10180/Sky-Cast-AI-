"""OPTIONAL checks against the REAL free APIs. Skipped unless SKYCAST_LIVE=1 (needs internet; ~6 requests; be polite).

    PowerShell:  $env:SKYCAST_LIVE = "1"; python -m pytest tests/test_live_smoke.py -m live
    bash:        SKYCAST_LIVE=1 python -m pytest tests/test_live_smoke.py -m live
"""
import os

import pytest

pytestmark = [pytest.mark.live, pytest.mark.skipif(os.environ.get("SKYCAST_LIVE") != "1", reason="set SKYCAST_LIVE=1 to call the real Open-Meteo API")]


@pytest.fixture
def real_upstream(monkeypatch):
    from app.config import Settings, get_settings
    s, d = get_settings(), Settings.model_fields
    for f in ("open_meteo_forecast_url", "open_meteo_archive_url", "open_meteo_geocoding_url", "open_meteo_air_quality_url"):
        monkeypatch.setattr(s, f, d[f].default)


def test_real_current_weather_is_plausible(client, real_upstream):
    j = client.get("/api/weather/current", params={"lat": 15.83, "lon": 78.04}).json()  # Kurnool
    assert -10 < j["current"]["temperature_c"] < 55 and j["location"]["timezone"] == "Asia/Kolkata"


def test_real_search_and_air_quality(client, real_upstream):
    assert any(r["country_code"] == "IN" for r in client.get("/api/location/search", params={"q": "Kurnool"}).json()["results"])
    assert 0 <= client.get("/api/air-quality", params={"lat": 15.83, "lon": 78.04}).json()["us_aqi"] <= 500


def test_real_archive_is_utc_hourly(client, real_upstream):
    from datetime import datetime, timedelta, timezone
    end = datetime.now(timezone.utc).date() - timedelta(days=12)
    r = client.get("/api/weather/historical", params={"lat": 15.83, "lon": 78.04, "start": (end - timedelta(days=2)).isoformat(), "end": end.isoformat(), "format": "csv"})
    lines = r.text.strip().splitlines()
    assert len(lines) == 3 * 24 + 1 and lines[1].split(",")[0].endswith("T00:00:00Z")
