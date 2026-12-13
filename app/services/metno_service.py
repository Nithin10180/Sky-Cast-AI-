"""Keyless CC BY 4.0 fallback weather provider via MET Norway Locationforecast 2.0.

Used ONLY when Open-Meteo is quota-exhausted (HTTP 429) or unreachable and no cached Open-Meteo
copy exists. Obeys MET Norway's Terms of Service: descriptive identifying User-Agent, 30-minute
cache lifetime, bounded concurrency, CC BY 4.0 attribution, and zero fabricated fields (values
not provided by Locationforecast stay None so the UI displays Unavailable honestly).
"""
from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from ..cities import get_cities, match_city
from ..config import get_settings
from ..errors import UpstreamError
from ..http import get_json, user_agent
from ..units import round_or_none

log = logging.getLogger("skycast.metno")
PROVIDER = "MET Norway"

# Prefix of MET Norway `symbol_code` (after stripping `_day`, `_night`, `_polartwilight`) -> WMO code.
_SYMBOL_PREFIX_TO_WMO: dict[str, int] = {
    "clearsky": 0,
    "fair": 1,
    "partlycloudy": 2,
    "cloudy": 3,
    "fog": 45,
    "lightrain": 61,
    "rain": 63,
    "heavyrain": 65,
    "lightrainshowers": 80,
    "rainshowers": 81,
    "heavyrainshowers": 82,
    "lightsleet": 66,
    "sleet": 66,
    "heavysleet": 67,
    "lightsleetshowers": 66,
    "sleetshowers": 66,
    "heavysleetshowers": 67,
    "lightsnow": 71,
    "snow": 73,
    "heavysnow": 75,
    "lightsnowshowers": 85,
    "snowshowers": 85,
    "heavysnowshowers": 86,
}


def symbol_to_wmo(symbol: str | None) -> tuple[int | None, int | None]:
    """Map MET Norway symbol_code to (WMO code, is_day_flag)."""
    if not symbol:
        return None, None
    s = symbol.lower()
    is_day = 1 if s.endswith("_day") else (0 if (s.endswith("_night") or s.endswith("_polartwilight")) else None)
    base = s.removesuffix("_day").removesuffix("_night").removesuffix("_polartwilight")
    if "thunder" in base:
        code = 99 if "heavy" in base else 95
        return code, is_day
    return _SYMBOL_PREFIX_TO_WMO.get(base, 3), is_day


def resolve_timezone(lat: float, lon: float, tz_hint: str | None = None) -> ZoneInfo:
    """Resolve an exact IANA timezone without external calls (valid caller hint -> nearby configured city -> UTC)."""
    if tz_hint:
        try:
            return ZoneInfo(tz_hint.strip())
        except (ZoneInfoNotFoundError, ValueError):
            pass
    city = match_city(lat, lon, get_cities(), radius_km=60.0, ml_only=False)
    if city is not None:
        try:
            return ZoneInfo(city.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            pass
    return ZoneInfo("UTC")


def _utc_dt(iso: str | None) -> datetime | None:
    if not iso:
        return None
    try:
        dt = datetime.fromisoformat(iso.replace("Z", "+00:00"))
        return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _kmh(ms: Any) -> float | None:
    if ms is None:
        return None
    try:
        return round(float(ms) * 3.6, 1)
    except (TypeError, ValueError):
        return None


async def fetch_metno_raw(lat: float, lon: float) -> dict:
    s = get_settings()
    raw = await get_json(
        s.met_no_forecast_url,
        {"lat": round(lat, 2), "lon": round(lon, 2)},
        headers={"User-Agent": user_agent()},
        provider=PROVIDER,
        retries=1,
    )
    if not isinstance(raw, dict) or not ((raw.get("properties") or {}).get("timeseries")):
        raise UpstreamError("MET Norway returned an unexpected response shape.")
    return raw


def parse_metno_bundle(raw: dict, lat: float, lon: float, *, tz_hint: str | None = None) -> dict:
    """Convert a MET Norway Locationforecast 2.0 GeoJSON payload into SkyCast's bundle schema."""
    props = raw["properties"]
    series: list[dict] = props["timeseries"]
    geom_coords = (raw.get("geometry") or {}).get("coordinates") or [lon, lat, None]
    elevation = geom_coords[2] if len(geom_coords) > 2 else None

    tz = resolve_timezone(lat, lon, tz_hint)
    first_utc = _utc_dt(series[0].get("time")) or datetime.now(timezone.utc)
    first_local = first_utc.astimezone(tz)
    offset_s = int((first_local.utcoffset() or timezone.utc.utcoffset(first_local)).total_seconds())
    tz_abbr = first_local.tzname() or "UTC"

    times: list[str] = []
    hourly_cols: dict[str, list[Any]] = {k: [] for k in (
        "temperature_2m", "relative_humidity_2m", "dew_point_2m", "apparent_temperature", "pressure_msl",
        "cloud_cover", "visibility", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
        "precipitation", "precipitation_probability", "uv_index", "weather_code", "shortwave_radiation",
    )}
    day_buckets: dict[str, dict[str, list[Any]]] = {}
    parsed_utcs: list[datetime] = []

    for idx, item in enumerate(series):
        utc_dt = _utc_dt(item.get("time"))
        if utc_dt is None:
            continue
        parsed_utcs.append(utc_dt)
        local_dt = utc_dt.astimezone(tz)
        # Snap hour key to :00 so half-hour offsets (e.g. Asia/Kolkata UTC+5:30) align with current[:13]+":00".
        hour_str = local_dt.replace(minute=0, second=0, microsecond=0).strftime("%Y-%m-%dT%H:%M")
        day_str = local_dt.date().isoformat()
        inst = ((item.get("data") or {}).get("instant") or {}).get("details") or {}
        n1 = (item.get("data") or {}).get("next_1_hours") or {}
        n6 = (item.get("data") or {}).get("next_6_hours") or {}
        n12 = (item.get("data") or {}).get("next_12_hours") or {}
        sym = ((n1.get("summary") or n6.get("summary") or n12.get("summary") or {}).get("symbol_code"))
        wmo, is_day_hint = symbol_to_wmo(sym)

        n1_det = n1.get("details") or {}
        n6_det = n6.get("details") or {}
        step_h = (parsed_utcs[-1] - parsed_utcs[-2]).total_seconds() / 3600.0 if len(parsed_utcs) >= 2 else 1.0

        precip = n1_det.get("precipitation_amount")
        if precip is None and step_h >= 5.5:
            precip = n6_det.get("precipitation_amount")
        prob = n1_det.get("probability_of_precipitation") or n6_det.get("probability_of_precipitation")

        temp = round_or_none(inst.get("air_temperature"), 1)
        feels = round_or_none(inst.get("apparent_air_temperature"), 1)
        rh = round_or_none(inst.get("relative_humidity"), 0)
        dew = round_or_none(inst.get("dew_point_temperature"), 1)
        pres = round_or_none(inst.get("air_pressure_at_sea_level"), 1)
        cloud = round_or_none(inst.get("cloud_area_fraction"), 0)
        wspd = _kmh(inst.get("wind_speed"))
        wdir = round_or_none(inst.get("wind_from_direction"), 0)
        wgust = _kmh(inst.get("wind_speed_of_gust"))
        uv = round_or_none(inst.get("ultraviolet_index_clear_sky"), 1)

        if idx == 0 or not times or hour_str != times[-1]:
            times.append(hour_str)
            hourly_cols["temperature_2m"].append(temp)
            hourly_cols["relative_humidity_2m"].append(rh)
            hourly_cols["dew_point_2m"].append(dew)
            hourly_cols["apparent_temperature"].append(feels)
            hourly_cols["pressure_msl"].append(pres)
            hourly_cols["cloud_cover"].append(cloud)
            hourly_cols["visibility"].append(None)
            hourly_cols["wind_speed_10m"].append(wspd)
            hourly_cols["wind_direction_10m"].append(wdir)
            hourly_cols["wind_gusts_10m"].append(wgust)
            hourly_cols["precipitation"].append(round_or_none(precip, 2))
            hourly_cols["precipitation_probability"].append(round_or_none(prob, 0))
            hourly_cols["uv_index"].append(uv)
            hourly_cols["weather_code"].append(wmo)
            hourly_cols["shortwave_radiation"].append(None)

        db = day_buckets.setdefault(day_str, {
            "temps": [], "precip": [], "probs": [], "wspd": [], "gusts": [], "uv": [], "wmos": [],
        })
        if temp is not None:
            db["temps"].append(temp)
        for edge in (n6_det.get("air_temperature_max"), n6_det.get("air_temperature_min")):
            if edge is not None:
                db["temps"].append(float(edge))
        if n1_det.get("precipitation_amount") is not None:
            db["precip"].append(float(n1_det["precipitation_amount"]))
        elif step_h >= 5.5 and n6_det.get("precipitation_amount") is not None:
            db["precip"].append(float(n6_det["precipitation_amount"]))
        if prob is not None:
            db["probs"].append(float(prob))
        if wspd is not None:
            db["wspd"].append(wspd)
        if wgust is not None:
            db["gusts"].append(wgust)
        if uv is not None:
            db["uv"].append(uv)
        if wmo is not None:
            db["wmos"].append(wmo)

    # Current conditions come cleanly from series[0].
    s0 = series[0]
    i0 = ((s0.get("data") or {}).get("instant") or {}).get("details") or {}
    sym0 = ((((s0.get("data") or {}).get("next_1_hours") or {}).get("summary") or {}).get("symbol_code")
            or (((s0.get("data") or {}).get("next_6_hours") or {}).get("summary") or {}).get("symbol_code"))
    wmo0, day_hint0 = symbol_to_wmo(sym0)
    is_day0 = day_hint0 if day_hint0 is not None else (1 if 6 <= first_local.hour < 18 else 0)
    n1_0 = (((s0.get("data") or {}).get("next_1_hours") or {}).get("details") or {})
    current = {
        "time": first_local.strftime("%Y-%m-%dT%H:%M"),
        "temperature_2m": round_or_none(i0.get("air_temperature"), 1),
        "relative_humidity_2m": round_or_none(i0.get("relative_humidity"), 0),
        "apparent_temperature": round_or_none(i0.get("apparent_air_temperature"), 1),
        "is_day": is_day0,
        "precipitation": round_or_none(n1_0.get("precipitation_amount"), 2),
        "weather_code": wmo0,
        "cloud_cover": round_or_none(i0.get("cloud_area_fraction"), 0),
        "pressure_msl": round_or_none(i0.get("air_pressure_at_sea_level"), 1),
        "wind_speed_10m": _kmh(i0.get("wind_speed")),
        "wind_direction_10m": round_or_none(i0.get("wind_from_direction"), 0),
        "wind_gusts_10m": _kmh(i0.get("wind_speed_of_gust")),
    }

    day_keys = sorted(day_buckets)[:7]
    daily = {
        "time": day_keys,
        "weather_code": [max(day_buckets[d]["wmos"]) if day_buckets[d]["wmos"] else None for d in day_keys],
        "temperature_2m_max": [round(max(day_buckets[d]["temps"]), 1) if day_buckets[d]["temps"] else None for d in day_keys],
        "temperature_2m_min": [round(min(day_buckets[d]["temps"]), 1) if day_buckets[d]["temps"] else None for d in day_keys],
        "sunrise": [None for _ in day_keys],
        "sunset": [None for _ in day_keys],
        "daylight_duration": [None for _ in day_keys],
        "uv_index_max": [round(max(day_buckets[d]["uv"]), 1) if day_buckets[d]["uv"] else None for d in day_keys],
        "precipitation_sum": [round(sum(day_buckets[d]["precip"]), 1) if day_buckets[d]["precip"] else None for d in day_keys],
        "precipitation_probability_max": [round(max(day_buckets[d]["probs"]), 0) if day_buckets[d]["probs"] else None for d in day_keys],
        "wind_speed_10m_max": [round(max(day_buckets[d]["wspd"]), 1) if day_buckets[d]["wspd"] else None for d in day_keys],
        "wind_gusts_10m_max": [round(max(day_buckets[d]["gusts"]), 1) if day_buckets[d]["gusts"] else None for d in day_keys],
    }

    return {
        "location": {
            "latitude": round(lat, 2),
            "longitude": round(lon, 2),
            "elevation_m": elevation,
            "timezone": getattr(tz, "key", "UTC"),
            "timezone_abbreviation": tz_abbr,
            "utc_offset_seconds": offset_s,
        },
        "current": current,
        "hourly": {"time": times, **hourly_cols},
        "daily": daily,
        "_provider": PROVIDER,
        "_source": "MET Norway Locationforecast 2.0 (free fallback; Open-Meteo quota paused)",
        "_attribution": "Weather forecast data by MET Norway (CC BY 4.0)",
        "_forecast_label": "External weather-provider forecast (MET Norway fallback), not a prediction from the SkyCast ML models.",
        "_fallback": True,
    }
