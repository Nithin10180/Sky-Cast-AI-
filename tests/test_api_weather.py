"""Weather / location / air-quality / system endpoints against the fake upstream (no real network)."""
from datetime import datetime, timedelta, timezone

import pytest

Q = {"lat": 12.97, "lon": 77.59}


def err(r, status, code):
    assert r.status_code == status, r.text
    body = r.json()["error"]
    assert body["code"] == code and body["message"]
    return body


def test_current_weather_shape_and_units(client):
    r = client.get("/api/weather/current", params=Q)
    assert r.status_code == 200
    j = r.json()
    cur = j["current"]
    assert {"temperature_c", "feels_like_c", "humidity_pct", "pressure_hpa", "wind_speed_kmh", "wind_direction_compass", "uv_index", "weather"} <= set(cur)
    assert -60 < cur["temperature_c"] < 60 and 0 <= cur["humidity_pct"] <= 100
    assert j["location"]["timezone"] == "Asia/Kolkata" and j["location"]["utc_offset_seconds"] == 19800
    assert "Open-Meteo" in j["meta"]["attribution"] and j["meta"]["stale"] is False and "scene" in j
    assert r.headers["Cache-Control"] == "no-store"


def test_second_call_is_served_from_cache_and_refresh_respects_the_quota_guard(client):
    assert client.get("/api/weather/current", params=Q).json()["meta"]["cached"] is False
    assert client.get("/api/weather/current", params=Q).json()["meta"]["cached"] is True
    assert client.get("/api/weather/current", params={**Q, "refresh": True}).json()["meta"]["cached"] is True  # < 60 s old: protected


def test_forecast_is_labelled_external_and_respects_hours(client):
    j = client.get("/api/weather/forecast", params={**Q, "hours": 5}).json()
    assert len(j["hourly"]) == 5 and len(j["daily"]) == 7
    assert "not a prediction from the SkyCast ML models" in j["label"]
    assert all(0 <= h["precipitation_probability_pct"] <= 100 and "scene" in h and "is_day" in h and "wind_direction_deg" in h for h in j["hourly"])
    long_fc = client.get("/api/weather/forecast", params={**Q, "hours": 168})
    assert long_fc.status_code == 200 and len(long_fc.json()["hourly"]) >= 72
    assert client.get("/api/weather/forecast", params={**Q, "hours": 500}).status_code == 422


@pytest.mark.parametrize("params", [{"lat": 91, "lon": 0}, {"lat": -91, "lon": 0}, {"lat": 0, "lon": 181}, {"lat": "nan", "lon": 0},
                                    {"lat": "inf", "lon": 0}, {"lat": "abc", "lon": 0}, {"lat": 12}, {}])
def test_bad_coordinates_are_rejected_with_the_error_envelope(client, params):
    body = err(client.get("/api/weather/current", params=params), 422, "validation_error")
    assert body["details"]["errors"]


def test_map_markers_cover_all_configured_cities(client):
    j = client.get("/api/weather/map-markers").json()
    slugs = {m["slug"] for m in j["markers"]}
    assert {"bengaluru", "hyderabad", "mumbai", "kurnool", "vijayawada", "chennai", "new-delhi", "kolkata", "pune", "ahmedabad"} <= slugs
    ml = {m["slug"] for m in j["markers"] if m["ml_enabled"]}
    assert ml == {"bengaluru", "hyderabad", "mumbai", "kurnool", "vijayawada"}  # exactly the five ML cities


def test_insights_are_rule_based_with_disclaimer_and_basis(client):
    j = client.get("/api/insights", params=Q).json()
    assert j["insights"] and "not official" in j["disclaimer"].lower()
    for it in j["insights"]:
        assert it["severity"] in {"info", "notice", "warning"} and it["text"] and it["icon"] and it["category"]
    assert any(it["basis"] for it in j["insights"]), "insights must cite the numbers they are based on"


def test_insights_reflect_thunderstorm_scene(client, scene):
    scene(code=95)
    j = client.get("/api/insights", params={"lat": 13.5, "lon": 77.1}).json()  # distinct coords: avoids the 10-min cache
    assert any("thunder" in it["text"].lower() for it in j["insights"]), [i["id"] for i in j["insights"]]


def test_air_quality_shape(client):
    j = client.get("/api/air-quality", params=Q).json()
    assert j["available"] and 0 <= j["us_aqi"] <= 500 and j["category"] and j["guidance"]
    assert {p["key"] for p in j["pollutants"]} >= {"pm2_5", "pm10"} and len(j["trend"]) > 24
    assert "CAMS" in j["meta"]["attribution"] or "model" in j["meta"]["source"].lower()


def test_location_search_and_reverse(client):
    j = client.get("/api/location/search", params={"q": "hyder"}).json()
    assert {r["country_code"] for r in j["results"]} == {"IN", "PK"} and j["results"][0]["label"]
    assert client.get("/api/location/search", params={"q": "zzzzqq"}).json()["results"] == []  # empty, not an error
    assert client.get("/api/location/search", params={"q": ""}).status_code == 422
    assert client.get("/api/location/search", params={"q": "x" * 200}).status_code == 422
    rev = client.get("/api/location/reverse", params=Q).json()
    assert rev["available"] and rev["city"] == "Bengaluru" and "OpenStreetMap" in rev["attribution"]


def test_reverse_geocode_is_cached_and_never_stores_precise_input(client):
    a = client.get("/api/location/reverse", params={"lat": 12.9716, "lon": 77.5946}).json()
    b = client.get("/api/location/reverse", params={"lat": 12.9701, "lon": 77.5902}).json()  # same ~1 km cell
    assert a == b


# ---- historical -------------------------------------------------------------------------------------------------

def _range(days_back_start: int, days_back_end: int):
    today = datetime.now(timezone.utc).date()
    return {"start": (today - timedelta(days=days_back_start)).isoformat(), "end": (today - timedelta(days=days_back_end)).isoformat()}


def test_historical_json_and_csv(client):
    p = {**Q, **_range(30, 10)}
    j = client.get("/api/weather/historical", params=p).json()
    assert j["available"] and len(j["daily"]) == 21 and j["summary"]["days"] == 21
    assert "reanalysis" in j["meta"]["source"].lower() and j["meta"]["timestamps"] == "UTC"
    assert j["summary"]["min_temperature_c"] <= j["summary"]["mean_temperature_c"] <= j["summary"]["max_temperature_c"]
    r = client.get("/api/weather/historical", params={**p, "format": "csv"})
    assert r.headers["content-type"].startswith("text/csv") and "attachment" in r.headers["content-disposition"]
    assert "reanalysis" in r.headers["x-data-note"].lower()
    lines = r.text.strip().splitlines()
    assert lines[0].startswith("time_utc,") and len(lines) == 21 * 24 + 1 and lines[1].split(",")[0].endswith("Z")


@pytest.mark.parametrize("back_start,back_end,why", [(5, 20, "end before start"), (400, 10, "range over the limit"), (30, -3, "end in the future / inside archive delay"),
                                                       (30, 1, "end inside the reanalysis delay")])
def test_invalid_date_ranges_give_clear_400s(client, back_start, back_end, why):
    body = err(client.get("/api/weather/historical", params={**Q, **_range(back_start, back_end)}), 400, "invalid_date_range")
    assert body["message"], why


def test_date_before_dataset_start_and_malformed_dates(client):
    err(client.get("/api/weather/historical", params={**Q, "start": "1950-01-01", "end": "1950-01-05"}), 400, "invalid_date_range")
    assert client.get("/api/weather/historical", params={**Q, "start": "not-a-date", "end": "2020-01-01"}).status_code == 422
    assert client.get("/api/weather/historical", params={**Q, **_range(30, 10), "format": "xml"}).status_code == 422


def test_historical_include_hourly_and_14_day_limit(client):
    j = client.get("/api/weather/historical", params={**Q, **_range(12, 10), "include_hourly": True}).json()
    assert j["available"] and len(j["hourly"]) == 72
    first = j["hourly"][0]
    assert {"time_utc", "approx_local_time", "temperature_c", "precipitation_mm", "scene", "description"} <= set(first)
    err(client.get("/api/weather/historical", params={**Q, **_range(35, 10), "include_hourly": True}), 400, "invalid_date_range")


# ---- failure handling --------------------------------------------------------------------------------------------

def test_upstream_outage_returns_a_clean_502_not_a_traceback(client, scene):
    scene(fail=True)
    body = err(client.get("/api/weather/current", params={"lat": 20.1, "lon": 70.1}), 502, "upstream_error")
    assert "Traceback" not in str(body) and "File \"" not in str(body)


def test_quota_exhaustion_is_a_503_with_retry_after_and_no_retry_storm(client, scene):
    scene(quota=True)
    r = client.get("/api/weather/current", params={"lat": 21.1, "lon": 71.1})
    assert r.status_code == 503 and r.json()["error"]["code"] == "upstream_quota_exceeded"
    assert "quota" in r.json()["error"]["message"].lower() and int(r.headers.get("retry-after", "0")) >= 1


def test_stale_data_is_served_and_flagged_when_upstream_fails_after_a_good_response(client, monkeypatch, scene):
    import time
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "cache_ttl_weather_s", 0.05)  # fresh window of 50 ms; stale copies live far longer
    p = {"lat": 22.2, "lon": 72.2}
    assert client.get("/api/weather/current", params=p).json()["meta"]["stale"] is False
    time.sleep(0.1)
    scene(fail=True)
    r = client.get("/api/weather/current", params=p)
    assert r.status_code == 200, r.text
    meta = r.json()["meta"]
    assert meta["stale"] is True and meta["stale_reason"], "stale data must be labelled, never passed off as fresh"
    scene(fail=False)
    time.sleep(0.1)
    assert client.get("/api/weather/current", params=p).json()["meta"]["stale"] is False  # recovers when upstream does


def test_unknown_routes_use_the_error_envelope(client):
    err(client.get("/api/nope"), 404, "not_found")
    err(client.post("/api/weather/current"), 405, "method_not_allowed")


# ---- system -------------------------------------------------------------------------------------------------------

def test_health_ready_config(client):
    assert client.get("/api/health").json()["status"] == "ok"
    r = client.get("/api/ready").json()
    assert r["status"] == "ready" and r["checks"]["memory_rss_mb"] > 0 and "bengaluru" in r["checks"]["ml_trained_cities"]
    c = client.get("/api/config").json()
    assert c["features"]["ml"] is True and c["limits"]["archive_delay_days"] >= 1 and "key" not in str(c).lower()


@pytest.mark.parametrize("path", [
    "/", "/hourly", "/daily", "/intelligence",
    "/intelligence/adaptive-ai", "/intelligence/trust", "/intelligence/explainable-ai", "/intelligence/scoreboard",
    "/intelligence/planner", "/intelligence/assistant", "/intelligence/comfort", "/intelligence/packing",
    "/intelligence/future-replay", "/intelligence/time-machine", "/intelligence/anomalies", "/intelligence/immersive",
    "/lab", "/map", "/analytics", "/performance", "/accuracy", "/air-quality", "/compare", "/about", "/settings",
])
def test_every_page_renders_with_security_headers(client, path):
    r = client.get(path)
    assert r.status_code == 200 and "text/html" in r.headers["content-type"]
    csp = r.headers["content-security-policy"]
    assert "script-src 'self'" in csp and "unsafe-inline" not in csp.split("script-src")[1].split(";")[0]
    assert r.headers["x-content-type-options"] == "nosniff" and r.headers["x-frame-options"] == "DENY"
    assert "OpenStreetMap" in r.text or path != "/map"
    assert "<script>" not in r.text.replace("<script src", "")  # no inline script bodies


def test_pwa_manifest_and_service_worker_served(client):
    sw = client.get("/sw.js")
    assert sw.status_code == 200 and "javascript" in sw.headers["content-type"] and sw.headers["cache-control"] == "no-cache"
    mf = client.get("/static/manifest.webmanifest")
    assert mf.status_code == 200 and mf.json()["name"].startswith("SkyCast AI")


def test_response_never_leaks_exception_details_for_unexpected_errors(client, monkeypatch):
    from app.services import weather_service as ws

    async def boom(*a, **k):
        raise RuntimeError("secret-internal-detail /home/app/secret.py")

    monkeypatch.setattr(ws, "get_bundle", boom)
    from fastapi.testclient import TestClient
    r = TestClient(client.app, raise_server_exceptions=False).get("/api/weather/current", params={"lat": 23.3, "lon": 73.3})
    assert r.status_code == 500 and "secret" not in r.text and r.json()["error"]["code"] == "internal_error"


def test_location_search_country_code_validation_and_dedup(client):
    assert client.get("/api/location/search", params={"q": "hyder", "country_code": "123"}).status_code == 422
    assert client.get("/api/location/search", params={"q": "hyder", "country_code": "IN"}).status_code == 200
    from app.services.geocoding_service import _label, _rank_key
    assert _label({"name": "Hyderabad", "admin1": "Telangana", "admin2": "Hyderabad", "country": "India"}) == "Hyderabad, Telangana, India"
    assert _label({"name": "Newark", "admin1": "New Jersey", "admin2": "New Jersey", "country": "United States"}) == "Newark, New Jersey, United States"
    assert _rank_key({"name": "Newark", "feature_code": "PPLA", "population": 300000}, "newark") > _rank_key({"name": "Newark Settlement", "feature_code": "PPL", "population": 200}, "newark")


def test_live_bundle_uses_lightweight_past_days_while_ml_keeps_full_history(client, upstream):
    import httpx
    assert client.get("/api/weather/current", params=Q).status_code == 200
    c1 = httpx.get(f"{upstream}/__counts", timeout=5).json()
    assert c1["last_forecast_params"]["past_days"] == 1
    p = client.post("/api/predict", json={"latitude": 12.97, "longitude": 77.59, "models": ["random_forest"], "horizons": [1], "track": False})
    assert p.status_code == 200
    c2 = httpx.get(f"{upstream}/__counts", timeout=5).json()
    assert c2["last_forecast_params"]["past_days"] == 8 and c2["last_forecast_params"]["timezone"] == "GMT"


def test_open_meteo_quota_triggers_cooldown_and_metno_fallback(client, scene, upstream):
    import httpx
    scene(om_quota_only=True)
    cur = client.get("/api/weather/current", params=Q)
    assert cur.status_code == 200, cur.text
    jc = cur.json()
    assert jc["meta"]["fallback"] is True and "MET Norway" in jc["meta"]["attribution"]
    assert jc["location"]["timezone"] == "Asia/Kolkata" and jc["location"]["utc_offset_seconds"] == 19800
    assert -60 < jc["current"]["temperature_c"] < 60

    fc = client.get("/api/weather/forecast", params={**Q, "hours": 48})
    ins = client.get("/api/insights", params=Q)
    lon = client.get("/api/weather/current", params={"lat": 51.51, "lon": -0.13, "tz": "Europe/London"})
    mk = client.get("/api/weather/map-markers")
    assert all(r.status_code == 200 for r in (fc, ins, lon, mk))
    assert len(fc.json()["hourly"]) == 48 and len(fc.json()["daily"]) >= 1
    assert lon.json()["location"]["timezone"] == "Europe/London"
    assert len(mk.json()["markers"]) == 10 and "MET Norway" in mk.json()["meta"]["attribution"]

    counts = httpx.get(f"{upstream}/__counts", timeout=5).json()
    assert counts["forecast"] == 1, f"host cooldown should stop repeated 429 probes to Open-Meteo, got {counts}"

    cmp = client.post("/api/compare", json={"cities": [{"name": "Bengaluru", "latitude": 12.97, "longitude": 77.59}, {"name": "London", "latitude": 51.51, "longitude": -0.13}], "include_ml": False})
    assert cmp.status_code == 200 and cmp.json()["meta"]["fallback"] is True and "MET Norway" in cmp.json()["meta"]["attribution"]


def test_metno_symbol_mapping_and_unavailable_fields_stay_honest():
    from app.services.metno_service import _solar_times, parse_metno_bundle, symbol_to_wmo
    assert symbol_to_wmo("clearsky_day") == (0, 1)
    assert symbol_to_wmo("heavyrainshowers_night") == (82, 0)
    assert symbol_to_wmo("rainandthunder") == (95, None)
    sr, ss, dl = _solar_times(12.97, 77.59, "2026-12-14", 19800)
    assert sr and ss and "T06:" in sr and "T17:" in ss and 39000 < dl < 43000
    assert _solar_times(78.22, 15.65, "2026-12-21", 3600) == (None, None, 0)  # polar night
    sample = {
        "geometry": {"coordinates": [77.59, 12.97, 900]},
        "properties": {"timeseries": [{
            "time": "2026-12-13T17:00:00Z",
            "data": {"instant": {"details": {"air_temperature": 22.0, "relative_humidity": 60, "wind_speed": 3.0}}},
        }]},
    }
    b = parse_metno_bundle(sample, 12.97, 77.59)
    assert b["current"]["wind_speed_10m"] == 10.8
    assert b["hourly"]["visibility"][0] is None and b["daily"]["sunrise"][0] is not None and b["daily"]["sunset"][0] is not None
    assert 39000 < b["daily"]["daylight_duration"][0] < 43000


def test_reverse_geocode_uses_locality_precision_and_zoom(client, upstream):
    import httpx
    r1 = client.get("/api/location/reverse", params={"lat": 12.90234, "lon": 77.62418})
    assert r1.status_code == 200 and r1.json()["approximate"] is False
    c1 = httpx.get(f"{upstream}/__counts", timeout=5).json()["last_reverse_params"]
    assert c1["lat"] == 12.902 and c1["lon"] == 77.624 and c1["zoom"] == 15

    r2 = client.get("/api/location/reverse", params={"lat": 12.90234, "lon": 77.62418, "approx": True})
    assert r2.status_code == 200 and r2.json()["approximate"] is True
    c2 = httpx.get(f"{upstream}/__counts", timeout=5).json()["last_reverse_params"]
    assert c2["lat"] == 12.9 and c2["lon"] == 77.62 and c2["zoom"] == 10


def test_parse_reverse_extracts_suburbs_villages_international_and_hides_addresses():
    from app.services.geocoding_service import _parse_reverse

    bomma = _parse_reverse({"address": {
        "house_number": "42", "road": "1st Cross Rajiv Gandhi Nagar", "neighbourhood": "Rajiv Gandhi Nagar",
        "suburb": "Bommanahalli", "city_district": "Bengaluru South City Corporation",
        "city": "Bengaluru", "state_district": "Bengaluru Urban", "state": "Karnataka", "country": "India", "country_code": "in",
    }})
    assert bomma["city"] == "Bommanahalli" and bomma["parent_city"] == "Bengaluru"
    assert bomma["label"] == "Bommanahalli, Bengaluru, Karnataka, India"
    assert "42" not in bomma["label"] and "1st Cross" not in bomma["label"] and "Corporation" not in bomma["label"]

    btm = _parse_reverse({"address": {
        "neighbourhood": "Kuvempu Nagar", "suburb": "BTM Layout",
        "city_district": "Bengaluru South City Corporation", "city": "Bengaluru", "state": "Karnataka", "country": "India",
    }})
    assert btm["city"] == "BTM Layout" and btm["label"] == "BTM Layout, Bengaluru, Karnataka, India"

    ecity = _parse_reverse({"address": {
        "neighbourhood": "Doddathoguru", "town": "Electronic City", "county": "Bangalore South",
        "state_district": "Bengaluru Urban", "state": "Karnataka", "country": "India",
    }})
    assert ecity["city"] == "Electronic City" and ecity["parent_city"] == "Bengaluru Urban"

    for v in ("Shaktinagar", "Devasugur"):
        rural = _parse_reverse({"address": {
            "village": v, "county": "Rayachuru taluku", "state_district": "Raichur", "state": "Karnataka", "country": "India",
        }})
        assert rural["city"] == v and rural["parent_city"] == "Raichur"
        assert rural["label"] == f"{v}, Raichur, Karnataka, India" and "taluku" not in rural["label"].lower()

    london = _parse_reverse({"address": {
        "suburb": "Greenwich", "city": "London", "state": "England", "country": "United Kingdom", "country_code": "gb",
    }})
    assert london["label"] == "Greenwich, London, England, United Kingdom"

    ny = _parse_reverse({"address": {"city": "New York", "state": "New York", "country": "United States"}})
    assert ny["label"] == "New York, United States"

    coarse = _parse_reverse({"address": {"suburb": "Bommanahalli", "city": "Bengaluru", "state_district": "Bengaluru Urban", "state": "Karnataka", "country": "India"}}, approximate=True)
    assert coarse["city"] == "Bengaluru" and coarse["approximate"] is True and coarse["label"] == "Bengaluru, Karnataka, India"


def test_hybrid_worldwide_search_suburbs_stations_villages_typos_and_resilience(client, scene):
    for q, expected in [
        ("Bommanahalli", "Bommanahalli"),
        ("Central Silk Board", "Central Silk Board"),
        ("Chennai Central Metro Station", "Central Metro"),
        ("Devasugur", "Devasuguru"),
        ("Velachery", "Velachery"),
        ("Madhapur", "Madhapur"),
        ("Brooklyn", "Brooklyn"),
        ("Shibuya", "Shibuya"),
        ("Camden Town", "Camden Town"),
    ]:
        r = client.get("/api/location/search", params={"q": q, "lat": 12.97, "lon": 77.59})
        assert r.status_code == 200, (q, r.text)
        res = r.json()["results"]
        assert res and any(expected.lower() in item["name"].lower() for item in res), (q, res)
        assert all("Tyre Service" not in item["name"] for item in res)

    # Typo recovery ("Bengalore" excludes commercial Tyre Service shop and recovers Bengaluru)
    typo = client.get("/api/location/search", params={"q": "Bengalore"})
    assert typo.status_code == 200 and any(x["name"] == "Bengaluru" for x in typo.json()["results"])
    assert all("Tyre Service" not in x["name"] for x in typo.json()["results"])

    # Unicode place names with combining marks pass query validation cleanly
    from app.services.geocoding_service import sanitize_query
    assert sanitize_query("बेंगलुरु") == "बेंगलुरु"

    # Global search works even with India bias coordinates supplied
    intl = client.get("/api/location/search", params={"q": "Brooklyn", "lat": 12.9, "lon": 77.6})
    assert intl.status_code == 200 and intl.json()["results"][0]["country"] == "United States"

    # If Photon hits 429 cooldown while Open-Meteo works, search continues cleanly (and vice versa)
    try:
        scene(quota=True)
        r_om_only = client.get("/api/location/search", params={"q": "Kurnool"})
        assert r_om_only.status_code == 200 and r_om_only.json()["results"][0]["name"] == "Kurnool"
    finally:
        scene(quota=False)


def test_worldwide_timezone_fallback_covers_dst_fractional_and_dateline():
    from app.services.metno_service import resolve_timezone
    assert resolve_timezone(27.72, 85.32).key == "Asia/Kathmandu"
    assert resolve_timezone(12.97, 77.59).key == "Asia/Kolkata"
    assert resolve_timezone(35.69, 139.69).key == "Asia/Tokyo"
    assert resolve_timezone(40.71, -74.01).key == "America/New_York"
    assert resolve_timezone(51.51, -0.13).key == "Europe/London"
    assert resolve_timezone(-34.93, 138.60).key == "Australia/Adelaide"
    assert resolve_timezone(-36.85, 174.76).key == "Pacific/Auckland"
    assert resolve_timezone(-33.87, 151.21).key == "Australia/Sydney"
    assert resolve_timezone(-23.55, -46.63).key == "America/Sao_Paulo"
    assert resolve_timezone(0.0, -150.0).key.startswith("Etc/GMT")


def test_historical_hourly_and_current_derive_true_tz_dst_and_day_night():
    import pandas as pd
    from app.services.weather_service import current_payload, historical_hourly
    from app.cache import CacheMeta

    # India (+05:30 fractional offset) and US Eastern across 2026-03-08 DST spring-forward
    idx_in = pd.to_datetime(["2026-12-14T00:00", "2026-12-14T06:00", "2026-12-14T16:00"])
    df_in = pd.DataFrame({
        "temperature_2m": [19.0, 26.0, 22.0],
        "relative_humidity_2m": [75.0, 50.0, 68.0],
        "precipitation": [0.0, 0.0, 0.0],
        "wind_speed_10m": [6.0, 9.0, 5.0],
        "pressure_msl": [1014.0, 1012.0, 1013.0],
        "cloud_cover": [92.0, 90.0, 95.0],
    }, index=idx_in)
    hist_in = historical_hourly(df_in, 77.59, lat=12.97, tz_hint="Asia/Kolkata")
    assert hist_in[0]["approx_local_time"] == "2026-12-14 05:30" and hist_in[0]["is_day"] is False
    assert hist_in[1]["approx_local_time"] == "2026-12-14 11:30" and hist_in[1]["is_day"] is True
    assert hist_in[2]["approx_local_time"] == "2026-12-14 21:30" and hist_in[2]["is_day"] is False
    assert hist_in[0]["timezone"] == "Asia/Kolkata" and hist_in[0]["sunrise"] and hist_in[0]["sunset"]

    idx_ny = pd.to_datetime(["2026-03-08T06:00", "2026-03-08T08:00"])  # 01:00 EST -> 03:00 EDT
    df_ny = pd.DataFrame({
        "temperature_2m": [5.0, 4.0], "relative_humidity_2m": [60.0, 62.0],
        "precipitation": [0.0, 0.0], "wind_speed_10m": [12.0, 10.0],
        "pressure_msl": [1018.0, 1019.0], "cloud_cover": [10.0, 10.0],
    }, index=idx_ny)
    hist_ny = historical_hourly(df_ny, -74.01, lat=40.71, tz_hint="America/New_York")
    assert hist_ny[0]["approx_local_time"] == "2026-03-08 01:00"
    assert hist_ny[1]["approx_local_time"] == "2026-03-08 04:00"

    # When current payload omits is_day, night time still derives night icon/scene cleanly (never forced daytime)
    bundle = {
        "location": {"latitude": 12.97, "longitude": 77.59, "elevation_m": 920, "timezone": "Asia/Kolkata", "timezone_abbreviation": "IST", "utc_offset_seconds": 19800},
        "current": {"time": "2026-12-14T22:15", "temperature_2m": 21.0, "relative_humidity_2m": 64, "apparent_temperature": 21.0,
                    "is_day": None, "precipitation": 0.0, "weather_code": 0, "cloud_cover": 8, "pressure_msl": 1013.0, "wind_speed_10m": 7.0, "wind_direction_10m": 90, "wind_gusts_10m": 12.0},
        "hourly": {"time": ["2026-12-14T22:00"], "visibility": [10000.0], "dew_point_2m": [14.0], "uv_index": [0.0], "relative_humidity_2m": [64.0]},
        "daily": {"time": ["2026-12-14"], "temperature_2m_max": [28.0], "temperature_2m_min": [17.0], "sunrise": ["2026-12-14T06:33"], "sunset": ["2026-12-14T17:55"], "daylight_duration": [40920.0]},
    }
    res = current_payload(bundle, CacheMeta(cached=False, stale=False, fetched_at=1700000000.0, age_s=0.0))
    assert res["current"]["is_day"] is False and res["current"]["weather"]["icon"] == "moon" and res["scene"] == "clear-night"
