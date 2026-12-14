"""A tiny fake of the free upstream APIs (Open-Meteo forecast / archive / geocoding / air quality + Nominatim).

TEST TOOLING ONLY. It lets the whole app run and be tested offline and repeatably:

    uvicorn tests.fake_upstream:app --port 9001
    OPEN_METEO_FORECAST_URL=http://127.0.0.1:9001/v1/forecast  (and the other *_URL settings, see tests/e2e_env.sh)

The data are deterministic synthetic curves, NOT real weather: the application itself never generates weather values.
GET /__scene?code=95 overrides the current WMO weather code (to exercise rain / snow / thunder scenes in the UI).
"""
from __future__ import annotations

import hashlib
import math
from datetime import datetime, timedelta, timezone

import numpy as np
from fastapi import FastAPI, Query
from fastapi.responses import JSONResponse

app = FastAPI(title="Fake upstream APIs (tests only)")
STATE = {"code": 2, "is_day": None, "fail": False, "quota": False, "om_quota_only": False}
COUNTS = {"forecast": 0, "metno": 0, "reverse": 0, "photon": 0}
LAST_FORECAST_PARAMS: dict = {}
LAST_REVERSE_PARAMS: dict = {}
TZ_OFFSET = 19800  # Asia/Kolkata; every fake place uses it

PLACES = [
    ("Bengaluru", "Karnataka", "Karnataka", "India", "IN", 12.9716, 77.5946, 8443675),
    ("Hyderabad", "Telangana", "Hyderabad", "India", "IN", 17.3850, 78.4867, 6809970),
    ("Hyderabad", "Sindh", "Hyderabad District", "Pakistan", "PK", 25.3960, 68.3578, 1734309),
    ("Mumbai", "Maharashtra", "Mumbai", "India", "IN", 19.0760, 72.8777, 12691836),
    ("Kurnool", "Andhra Pradesh", "Kurnool", "India", "IN", 15.8281, 78.0373, 484327),
    ("Vijayawada", "Andhra Pradesh", "Krishna", "India", "IN", 16.5062, 80.6480, 1048240),
    ("London", "England", "Greater London", "United Kingdom", "GB", 51.5085, -0.1257, 8961989),
    ("London", "Ontario", "Middlesex County", "Canada", "CA", 42.9834, -81.233, 383822),
    ("New York", "New York", "New York County", "United States", "US", 40.7143, -74.006, 8804190),
    ("Tokyo", "Tokyo", "", "Japan", "JP", 35.6895, 139.6917, 8336599),
    ("Dubai", "Dubai", "", "United Arab Emirates", "AE", 25.0657, 55.1713, 3331420),
    ("Springfield", "Illinois", "Sangamon County", "United States", "US", 39.7990, -89.6440, 114394),
    ("Springfield", "Missouri", "Greene County", "United States", "US", 37.2153, -93.2982, 169176),
]


def _seed(lat: float, lon: float) -> float:
    h = hashlib.md5(f"{round(lat, 2)}{round(lon, 2)}".encode()).hexdigest()
    return int(h[:6], 16) / 0xFFFFFF


def _series(lat: float, lon: float, times: list[datetime], offset: int = TZ_OFFSET) -> dict[str, list]:
    """Deterministic synthetic weather for local `times` (naive local datetimes)."""
    sd = _seed(lat, lon)
    base = 29 - abs(lat - 15) * 0.25 + sd * 3
    out: dict[str, list] = {k: [] for k in (
        "temperature_2m", "relative_humidity_2m", "dew_point_2m", "apparent_temperature", "pressure_msl", "cloud_cover", "visibility",
        "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m", "precipitation", "precipitation_probability", "uv_index", "weather_code",
        "shortwave_radiation", "is_day")}
    for t in times:
        h = t.hour + t.minute / 60
        day_frac = (t.timetuple().tm_yday + sd * 40) / 365.25
        temp = base + 3.5 * math.sin(2 * math.pi * (day_frac - 0.3)) + 5.5 * math.sin(2 * math.pi * (h - 9) / 24) + 1.2 * math.sin(t.toordinal() * 1.7 + sd * 9)
        rh = max(18, min(98, 66 - 2.4 * (temp - base) + 8 * math.sin(t.toordinal() + sd)))
        cloud = max(0, min(100, 45 + 35 * math.sin(t.toordinal() * 0.9 + h / 5 + sd * 5)))
        sun = max(0.0, math.sin(math.pi * (h - 6) / 12))
        rain_p = max(0, min(100, 25 + 45 * math.sin(t.toordinal() * 1.3 + h / 6 + sd * 4)))
        out["temperature_2m"].append(round(temp, 1)); out["relative_humidity_2m"].append(round(rh))
        out["dew_point_2m"].append(round(temp - (100 - rh) / 5, 1)); out["apparent_temperature"].append(round(temp + 0.05 * rh - 2.5, 1))
        out["pressure_msl"].append(round(1009 + 2.2 * math.sin(2 * math.pi * (h - 4) / 12) + 1.5 * math.sin(t.toordinal() * 0.6), 1))
        out["cloud_cover"].append(round(cloud)); out["visibility"].append(24000 if cloud < 80 else 9000)
        out["wind_speed_10m"].append(round(9 + 5 * math.sin(2 * math.pi * (h - 11) / 24) + 2 * math.sin(t.toordinal() + sd), 1))
        out["wind_direction_10m"].append(round((210 + 50 * math.sin(t.toordinal() * 0.4) + 10 * sd) % 360))
        out["wind_gusts_10m"].append(round(18 + 8 * math.sin(2 * math.pi * (h - 12) / 24), 1))
        out["precipitation"].append(round(max(0, (rain_p - 70) / 12), 1)); out["precipitation_probability"].append(round(rain_p))
        out["uv_index"].append(round(9.5 * sun * (1 - cloud / 220), 1)); out["shortwave_radiation"].append(round(880 * sun * (1 - cloud / 170)))
        out["is_day"].append(1 if 6 <= h < 18.3 else 0)
        out["weather_code"].append(STATE["code"] if t.date() == (datetime.now(timezone.utc) + timedelta(seconds=offset)).date() or STATE["code"] != 2 else 2)
    return out


def _now_local() -> datetime:
    return (datetime.now(timezone.utc) + timedelta(seconds=TZ_OFFSET)).replace(tzinfo=None)


def _forecast_one(lat: float, lon: float, current: list[str], hourly: list[str], daily: list[str], past_days: int, forecast_days: int,
                  tz: str = "auto") -> dict:
    """tz='auto' -> labels are local hours (UTC+5:30); tz='GMT' -> labels are UTC hours. Curves always use LOCAL solar time."""
    utc_mode = tz.upper() == "GMT"
    off = 0 if utc_mode else TZ_OFFSET
    now = (datetime.now(timezone.utc) + timedelta(seconds=off)).replace(tzinfo=None)
    first = (now - timedelta(days=past_days)).replace(hour=0, minute=0, second=0, microsecond=0)
    times = [first + timedelta(hours=i) for i in range((past_days + forecast_days) * 24)]  # as labelled
    s = _series(lat, lon, [t + timedelta(seconds=TZ_OFFSET - off) for t in times])  # weather depends on true local time
    res: dict = {"latitude": lat, "longitude": lon, "generationtime_ms": 0.4, "utc_offset_seconds": off,
                 "timezone": "GMT" if utc_mode else "Asia/Kolkata", "timezone_abbreviation": "GMT" if utc_mode else "GMT+5:30", "elevation": 900.0}
    if hourly:
        res["hourly"] = {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in times], **{k: s[k] for k in hourly if k in s}}
    if current:
        cs = _series(lat, lon, [now.replace(minute=(now.minute // 15) * 15, second=0, microsecond=0) + timedelta(seconds=TZ_OFFSET - off)])
        if STATE["is_day"] is not None:
            cs["is_day"] = [STATE["is_day"]]
        res["current"] = {"time": now.replace(minute=(now.minute // 15) * 15, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M"), "interval": 900,
                          **{k: cs[k][0] for k in current if k in cs}}
    if daily:
        days = sorted({t.date() for t in times})
        d: dict = {"time": [x.isoformat() for x in days]}
        idx = {day: [i for i, t in enumerate(times) if t.date() == day] for day in days}
        agg = {
            "temperature_2m_max": lambda ix: max(s["temperature_2m"][i] for i in ix), "temperature_2m_min": lambda ix: min(s["temperature_2m"][i] for i in ix),
            "precipitation_sum": lambda ix: round(sum(s["precipitation"][i] for i in ix), 1),
            "precipitation_probability_max": lambda ix: max(s["precipitation_probability"][i] for i in ix),
            "wind_speed_10m_max": lambda ix: max(s["wind_speed_10m"][i] for i in ix), "wind_gusts_10m_max": lambda ix: max(s["wind_gusts_10m"][i] for i in ix),
            "uv_index_max": lambda ix: max(s["uv_index"][i] for i in ix), "weather_code": lambda ix: max(s["weather_code"][i] for i in ix),
            "daylight_duration": lambda ix: 43500.0,
        }
        for k in daily:
            if k == "sunrise":
                d[k] = [f"{day.isoformat()}T06:08" for day in days]
            elif k == "sunset":
                d[k] = [f"{day.isoformat()}T18:22" for day in days]
            elif k in agg:
                d[k] = [agg[k](idx[day]) for day in days]
        res["daily"] = d
    return res


def _split(v: str | None) -> list[str]:
    return [x for x in (v or "").split(",") if x]


@app.get("/__scene")
def set_scene(code: int = 2, is_day: int | None = None, fail: bool = False, quota: bool = False, om_quota_only: bool = False):
    STATE.update(code=code, is_day=is_day, fail=fail, quota=quota, om_quota_only=om_quota_only)
    COUNTS["forecast"] = 0
    COUNTS["metno"] = 0
    COUNTS["reverse"] = 0
    return STATE


@app.get("/__counts")
def get_counts():
    return {**COUNTS, "last_forecast_params": LAST_FORECAST_PARAMS, "last_reverse_params": LAST_REVERSE_PARAMS}


@app.get("/v1/forecast")
def forecast(latitude: str, longitude: str, current: str = "", hourly: str = "", daily: str = "", past_days: int = 0, forecast_days: int = 7, timezone: str = "GMT"):
    COUNTS["forecast"] += 1
    LAST_FORECAST_PARAMS.clear()
    LAST_FORECAST_PARAMS.update(past_days=past_days, forecast_days=forecast_days, timezone=timezone)
    if STATE["fail"]:
        return JSONResponse({"error": True, "reason": "fake outage"}, status_code=500)
    if STATE["quota"] or STATE["om_quota_only"]:
        return JSONResponse({"error": True, "reason": "Daily API request limit exceeded."}, status_code=429, headers={"Retry-After": "30"})
    lats, lons = [float(x) for x in latitude.split(",")], [float(x) for x in longitude.split(",")]
    items = [_forecast_one(a, b, _split(current), _split(hourly), _split(daily), past_days, forecast_days, timezone) for a, b in zip(lats, lons)]
    return items if len(items) > 1 else items[0]


@app.get("/metno")
def metno(lat: float, lon: float):
    COUNTS["metno"] += 1
    if STATE["fail"]:
        return JSONResponse({"error": True, "reason": "fake metno outage"}, status_code=500)
    if STATE["quota"]:
        return JSONResponse({"error": True, "reason": "fake metno rate limit"}, status_code=429, headers={"Retry-After": "30"})
    now_utc = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    times = [now_utc + timedelta(hours=i) for i in range(60)]
    local_times = [(t + timedelta(seconds=TZ_OFFSET)).replace(tzinfo=None) for t in times]
    s = _series(lat, lon, local_times)
    ts = []
    for i, utc_t in enumerate(times):
        sym = "partlycloudy_day" if s["is_day"][i] else "partlycloudy_night"
        ts.append({
            "time": utc_t.strftime("%Y-%m-%dT%H:%M:%SZ"),
            "data": {
                "instant": {"details": {
                    "air_temperature": s["temperature_2m"][i],
                    "apparent_air_temperature": s["apparent_temperature"][i],
                    "relative_humidity": s["relative_humidity_2m"][i],
                    "dew_point_temperature": s["dew_point_2m"][i],
                    "air_pressure_at_sea_level": s["pressure_msl"][i],
                    "cloud_area_fraction": s["cloud_cover"][i],
                    "wind_speed": round(s["wind_speed_10m"][i] / 3.6, 2),
                    "wind_speed_of_gust": round(s["wind_gusts_10m"][i] / 3.6, 2),
                    "wind_from_direction": s["wind_direction_10m"][i],
                    "ultraviolet_index_clear_sky": s["uv_index"][i],
                }},
                "next_1_hours": {
                    "summary": {"symbol_code": sym},
                    "details": {"precipitation_amount": s["precipitation"][i], "probability_of_precipitation": s["precipitation_probability"][i]},
                },
                "next_6_hours": {
                    "summary": {"symbol_code": sym},
                    "details": {"air_temperature_max": s["temperature_2m"][i] + 1.0, "air_temperature_min": s["temperature_2m"][i] - 1.0},
                },
            },
        })
    return {"type": "Feature", "geometry": {"type": "Point", "coordinates": [lon, lat, 900]}, "properties": {"timeseries": ts}}


@app.get("/v1/archive")
def archive(latitude: float, longitude: float, start_date: str, end_date: str, hourly: str = "", timezone: str = "GMT", wind_speed_unit: str = "kmh"):
    if STATE["fail"]:
        return JSONResponse({"error": True, "reason": "fake outage"}, status_code=500)
    a, b = datetime.fromisoformat(start_date), datetime.fromisoformat(end_date) + timedelta(hours=23)
    n = int((b - a).total_seconds() // 3600) + 1
    times = [a + timedelta(hours=i) for i in range(n)]
    s = _series(latitude, longitude, [t + timedelta(seconds=TZ_OFFSET) for t in times])
    return {"latitude": latitude, "longitude": longitude, "utc_offset_seconds": 0, "timezone": "GMT", "hourly": {
        "time": [t.strftime("%Y-%m-%dT%H:%M") for t in times], **{k: s[k] for k in _split(hourly) if k in s}}}


@app.get("/v1/search")
def search(name: str, count: int = 10, language: str = "en", format: str = "json"):
    q = name.strip().lower().split(",")[0]
    hits = [p for p in PLACES if p[0].lower().startswith(q)] if len(q) >= 2 else []
    if not hits:
        return {"generationtime_ms": 0.3}
    return {"results": [{"id": 1000 + i, "name": p[0], "latitude": p[5], "longitude": p[6], "elevation": 10.0, "feature_code": "PPL", "country_code": p[4],
                         "admin1": p[1], "admin2": p[2] or None, "timezone": "Asia/Kolkata", "population": p[7], "country": p[3]} for i, p in enumerate(hits[:count])],
            "generationtime_ms": 0.3}


@app.get("/v1/air-quality")
def air_quality(latitude: str, longitude: str, current: str = "", hourly: str = "", timezone: str = "GMT", past_days: int = 0, forecast_days: int = 5):
    out = []
    now = _now_local()
    for la, lo in zip([float(x) for x in latitude.split(",")], [float(x) for x in longitude.split(",")]):
        sd = _seed(la, lo)
        times = [(now - timedelta(days=past_days)).replace(minute=0, second=0, microsecond=0) + timedelta(hours=i) for i in range((past_days + forecast_days) * 24)]
        aqi = [round(60 + 55 * sd + 35 * math.sin(i / 7 + sd * 6)) for i in range(len(times))]
        cur = {"time": now.strftime("%Y-%m-%dT%H:00"), "interval": 3600, "us_aqi": 95 + round(60 * sd), "pm2_5": round(28 + 30 * sd, 1), "pm10": round(52 + 40 * sd, 1),
               "carbon_monoxide": 310.0, "nitrogen_dioxide": 18.2, "ozone": 71.0, "sulphur_dioxide": 9.4}
        item = {"latitude": la, "longitude": lo, "timezone": "Asia/Kolkata", "utc_offset_seconds": TZ_OFFSET,
                "current": {k: cur[k] for k in ["time", "interval", *_split(current)] if k in cur}}
        if hourly:
            item["hourly"] = {"time": [t.strftime("%Y-%m-%dT%H:%M") for t in times], "us_aqi": aqi, "pm2_5": [round(a / 3.2, 1) for a in aqi], "pm10": [round(a / 2, 1) for a in aqi]}
        out.append(item)
    return out if len(out) > 1 else out[0]


@app.get("/reverse")
def reverse(lat: float, lon: float, format: str = "jsonv2", zoom: int = 10, addressdetails: int = 1):
    COUNTS["reverse"] += 1
    LAST_REVERSE_PARAMS.clear()
    LAST_REVERSE_PARAMS.update(lat=lat, lon=lon, zoom=zoom, addressdetails=addressdetails)
    best = min(PLACES, key=lambda p: (p[5] - lat) ** 2 + (p[6] - lon) ** 2)
    if (best[5] - lat) ** 2 + (best[6] - lon) ** 2 > 4:
        return {"error": "Unable to geocode"}
    return {"display_name": f"{best[0]}, {best[1]}, {best[3]}", "address": {"city": best[0], "state": best[1], "country": best[3], "country_code": best[4].lower()}}


PHOTON_PLACES = [
    {"coords": [77.6239, 12.9089], "name": "Bommanahalli", "osm_key": "place", "osm_value": "suburb", "type": "locality", "city": "Bengaluru", "county": "Bangalore South", "state": "Karnataka", "country": "India", "countrycode": "IN"},
    {"coords": [77.6214, 12.9162], "name": "Central Silk Board", "osm_key": "landuse", "osm_value": "commercial", "type": "locality", "district": "Madiwala", "city": "Bengaluru", "county": "Bangalore South", "state": "Karnataka", "country": "India", "countrycode": "IN"},
    {"coords": [77.6103, 12.9140], "name": "BTM Layout", "osm_key": "place", "osm_value": "suburb", "type": "locality", "city": "Bengaluru", "county": "Bangalore South", "state": "Karnataka", "country": "India", "countrycode": "IN"},
    {"coords": [80.2209, 12.9773], "name": "Velachery", "osm_key": "place", "osm_value": "suburb", "type": "locality", "city": "Chennai", "county": "Chennai District", "state": "Tamil Nadu", "country": "India", "countrycode": "IN"},
    {"coords": [80.2739, 13.0817], "name": "Central Metro", "osm_key": "railway", "osm_value": "station", "type": "house", "locality": "Periamet", "city": "Chennai", "county": "Chennai District", "state": "Tamil Nadu", "country": "India", "countrycode": "IN"},
    {"coords": [77.3531, 16.3675], "name": "Shaktinagar", "osm_key": "place", "osm_value": "suburb", "type": "district", "city": "Yadlapuru", "county": "Rayachuru taluku", "state": "Karnataka", "country": "India", "countrycode": "IN"},
    {"coords": [77.3640, 16.3717], "name": "Devasuguru", "osm_key": "place", "osm_value": "village", "type": "city", "county": "Rayachuru taluku", "state": "Karnataka", "country": "India", "countrycode": "IN"},
    {"coords": [78.3916, 17.4409], "name": "Madhapur", "osm_key": "place", "osm_value": "suburb", "type": "locality", "city": "Hyderabad", "county": "Serilingampalle mandal", "state": "Telangana", "country": "India", "countrycode": "IN"},
    {"coords": [-73.9497, 40.6526], "name": "Brooklyn", "osm_key": "place", "osm_value": "suburb", "type": "district", "city": "New York", "state": "New York", "country": "United States", "countrycode": "US"},
    {"coords": [139.6965, 35.6634], "name": "Shibuya", "osm_key": "place", "osm_value": "city", "type": "district", "city": "Tokyo", "country": "Japan", "countrycode": "JP"},
    {"coords": [-0.1428, 51.5393], "name": "Camden Town", "osm_key": "place", "osm_value": "town", "type": "district", "city": "London", "state": "England", "country": "United Kingdom", "countrycode": "GB"},
    {"coords": [77.6299, 13.0015], "name": "Bengalore Tyre Service", "osm_key": "shop", "osm_value": "car_repair", "type": "house", "city": "Bengaluru", "state": "Karnataka", "country": "India", "countrycode": "IN"},
]


@app.get("/photon")
def photon(q: str = "", limit: int = 8, lat: float | None = None, lon: float | None = None):
    COUNTS["photon"] += 1
    if STATE["fail"]:
        return JSONResponse({"error": "fake photon error"}, status_code=500)
    if STATE["quota"]:
        return JSONResponse({"error": "fake photon 429"}, status_code=429)
    words = [w for w in q.lower().split() if w not in ("station", "metro")]
    feats = []
    for p in PHOTON_PLACES:
        hay = " ".join(str(p.get(k) or "") for k in ("name", "locality", "district", "city", "county", "state", "country")).lower()
        if words and all(w in hay for w in words):
            props = {k: v for k, v in p.items() if k != "coords"}
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": p["coords"]}, "properties": props})
    return {"type": "FeatureCollection", "features": feats[:limit]}
