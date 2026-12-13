"""Open-Meteo Air Quality API (CAMS model estimates) with US AQI categories."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..cache import CacheMeta, TTLCache
from ..config import get_settings
from ..errors import UpstreamError
from ..http import get_json

PROVIDER = "Open-Meteo air quality"
POLLUTANTS = ["pm2_5", "pm10", "carbon_monoxide", "nitrogen_dioxide", "ozone", "sulphur_dioxide"]
CURRENT_VARS = ["us_aqi", *POLLUTANTS]
HOURLY_VARS = ["us_aqi", "pm2_5", "pm10"]

# US EPA AQI breakpoints: (upper bound, category, colour, guidance)
US_AQI_BANDS: list[tuple[int, str, str, str]] = [
    (50, "Good", "#00e400", "Air quality is considered satisfactory."),
    (100, "Moderate", "#ffff00", "Acceptable for most people; unusually sensitive people may notice effects."),
    (150, "Unhealthy for Sensitive Groups", "#ff7e00",
     "People with respiratory or heart conditions, children and older adults may want to limit prolonged outdoor exertion."),
    (200, "Unhealthy", "#ff0000", "Everyone may begin to experience effects; sensitive groups may be more affected."),
    (300, "Very Unhealthy", "#8f3f97", "Health alert: the risk of effects is increased for everyone."),
    (10_000, "Hazardous", "#7e0023", "Emergency-level air quality; avoid outdoor exertion."),
]
POLLUTANT_LABELS = {"pm2_5": "PM2.5", "pm10": "PM10", "carbon_monoxide": "CO", "nitrogen_dioxide": "NO₂",
                    "ozone": "O₃", "sulphur_dioxide": "SO₂"}

_cache: TTLCache | None = None


def cache() -> TTLCache:
    global _cache
    if _cache is None:
        s = get_settings()
        _cache = TTLCache(s.cache_max_entries, s.cache_stale_ttl_s)
    return _cache


def reset_cache() -> None:
    global _cache
    _cache = None


def us_aqi_category(aqi: float | None) -> dict[str, Any]:
    """US AQI category for a value; honest 'Unavailable' when there is no value."""
    if aqi is None:
        return {"category": "Unavailable", "color": "#9aa4b2", "guidance": "Air quality data is not available for this location."}
    v = max(0, round(float(aqi)))
    for upper, name, color, guidance in US_AQI_BANDS:
        if v <= upper:
            return {"category": name, "color": color, "guidance": guidance}
    return {"category": "Hazardous", "color": "#7e0023", "guidance": US_AQI_BANDS[-1][3]}


def _key(lat: float, lon: float) -> tuple[float, float]:
    return round(lat, 2), round(lon, 2)


async def get_air_quality(lat: float, lon: float, *, refresh: bool = False) -> tuple[dict, CacheMeta]:
    s = get_settings()
    la, lo = _key(lat, lon)

    async def factory() -> dict:
        raw = await get_json(
            s.open_meteo_air_quality_url,
            {"latitude": la, "longitude": lo, "timezone": "auto", "current": ",".join(CURRENT_VARS),
             "hourly": ",".join(HOURLY_VARS), "past_days": 1, "forecast_days": 2},
            provider=PROVIDER)
        return _parse(raw)

    payload, meta = await cache().fetch(("aq", la, lo), s.cache_ttl_air_quality_s, factory,
                                        refresh_after_s=60 if refresh else None)
    out = dict(payload)
    out["meta"] = {
        "source": "Open-Meteo Air Quality API (CAMS model estimates, not ground-station measurements)",
        "attribution": "Air quality data by Open-Meteo.com (CAMS, CC BY 4.0)",
        "standard": "US AQI (US EPA breakpoints)",
        "fetched_at": datetime.fromtimestamp(meta.fetched_at, tz=timezone.utc).isoformat(timespec="seconds"),
        "cached": meta.cached, "stale": meta.stale,
    }
    return out, meta


def _parse(raw: Any) -> dict:
    if isinstance(raw, dict) and raw.get("error"):
        raise UpstreamError("Open-Meteo returned an error.", details={"reason": str(raw.get("reason"))[:200]})
    if not isinstance(raw, dict) or "current" not in raw:
        raise UpstreamError("Open-Meteo air quality returned an unexpected response shape.")
    return _build(raw)


def _build(item: dict) -> dict:
    cur = item.get("current") or {}
    aqi = cur.get("us_aqi")
    info = us_aqi_category(aqi)
    pollutants = [{"key": k, "label": POLLUTANT_LABELS[k], "value": cur.get(k), "unit": "µg/m³"} for k in POLLUTANTS]
    hourly = item.get("hourly") or {}
    times = hourly.get("time") or []
    trend = [{"time": t, "us_aqi": a, "pm2_5": p} for t, a, p in
             zip(times, hourly.get("us_aqi") or [None] * len(times), hourly.get("pm2_5") or [None] * len(times))]
    return {
        "time": cur.get("time"), "timezone": item.get("timezone"),
        "us_aqi": aqi, **info, "pollutants": pollutants, "trend": trend,
        "available": aqi is not None,
    }


async def get_air_quality_multi(coords: list[tuple[float, float]]) -> tuple[list[dict], CacheMeta]:
    """One request for several places (city comparison). Each item has the same shape as get_air_quality()."""
    s = get_settings()
    keys = [_key(la, lo) for la, lo in coords]

    async def factory() -> list[dict]:
        raw = await get_json(
            s.open_meteo_air_quality_url,
            {"latitude": ",".join(str(k[0]) for k in keys), "longitude": ",".join(str(k[1]) for k in keys),
             "timezone": "auto", "current": "us_aqi,pm2_5,pm10"},
            provider=PROVIDER)
        items = raw if isinstance(raw, list) else [raw]
        if len(items) != len(keys) or any(not isinstance(i, dict) or "current" not in i for i in items):
            raise UpstreamError("Open-Meteo air quality returned an unexpected response shape.")
        return [_build(i) for i in items]

    return await cache().fetch(("aqm", tuple(keys)), s.cache_ttl_air_quality_s, factory)
