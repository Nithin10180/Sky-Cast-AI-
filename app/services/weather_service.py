"""Open-Meteo forecast / archive integration.

One combined forecast request (current + hourly + daily, with 8 past days) feeds the dashboard,
the hourly/daily forecast pages AND the ML feature builder, so a page load costs one upstream
call per place (cached for 10 minutes).
"""
from __future__ import annotations

import asyncio
import io
import logging
from datetime import date, datetime, timedelta, timezone
from typing import Any

import pandas as pd

from ..cache import CacheMeta, TTLCache
from ..config import get_settings
from ..errors import BadRequestError, UpstreamError
from ..http import get_json
from ..units import degrees_to_compass, round_or_none
from . import metno_service as metno
from .weather_codes import describe, ui_scene

log = logging.getLogger("skycast.weather")

PROVIDER = "Open-Meteo"
BUNDLE_PAST_DAYS = 1  # only 24 h needed for recent_humidity_mean(); keeps live calls lightweight
ML_PAST_DAYS = 8      # >= 169 h of UTC history strictly for the 168 h lag feature in ML inference
PAST_DAYS = ML_PAST_DAYS
FORECAST_DAYS = 7

CURRENT_VARS = ["temperature_2m", "relative_humidity_2m", "apparent_temperature", "is_day", "precipitation",
                "weather_code", "cloud_cover", "pressure_msl", "wind_speed_10m", "wind_direction_10m",
                "wind_gusts_10m"]
HOURLY_VARS = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "apparent_temperature", "pressure_msl",
               "cloud_cover", "visibility", "wind_speed_10m", "wind_direction_10m", "wind_gusts_10m",
               "precipitation", "precipitation_probability", "uv_index", "weather_code", "shortwave_radiation"]
DAILY_VARS = ["weather_code", "temperature_2m_max", "temperature_2m_min", "sunrise", "sunset", "daylight_duration",
              "uv_index_max", "precipitation_sum", "precipitation_probability_max", "wind_speed_10m_max",
              "wind_gusts_10m_max"]
SNAPSHOT_CURRENT = ["temperature_2m", "apparent_temperature", "relative_humidity_2m", "wind_speed_10m",
                    "weather_code", "is_day", "precipitation"]
SNAPSHOT_DAILY = ["temperature_2m_max", "temperature_2m_min", "precipitation_probability_max"]
HIST_VARS = ["temperature_2m", "relative_humidity_2m", "precipitation", "wind_speed_10m", "pressure_msl",
             "cloud_cover"]

_cache: TTLCache | None = None
_ml_cache: TTLCache | None = None


def cache() -> TTLCache:
    global _cache
    if _cache is None:
        s = get_settings()
        _cache = TTLCache(s.cache_max_entries, s.cache_stale_ttl_s)
    return _cache


def ml_cache() -> TTLCache:
    """Dedicated small cache for the 5 ML cities' UTC history so global searches never evict them."""
    global _ml_cache
    if _ml_cache is None:
        s = get_settings()
        _ml_cache = TTLCache(12, s.cache_stale_ttl_s)
    return _ml_cache


def reset_cache() -> None:
    global _cache, _ml_cache
    _cache = None
    _ml_cache = None


def _key(lat: float, lon: float) -> tuple[float, float]:
    # 2 decimals ~ 1.1 km: cheaper caching AND we never send needlessly precise coordinates upstream.
    return round(lat, 2), round(lon, 2)


def _get(d: dict | None, name: str, n: int) -> list:
    arr = (d or {}).get(name)
    return arr if isinstance(arr, list) else [None] * n


def _parse_dt(s: str | None) -> datetime | None:
    if not s:
        return None
    try:
        return datetime.fromisoformat(s)
    except ValueError:
        return None


def _check_payload(raw: Any) -> dict:
    if isinstance(raw, dict) and raw.get("error"):
        raise UpstreamError("Open-Meteo returned an error.", details={"reason": str(raw.get("reason"))[:200]})
    if not isinstance(raw, dict) or "hourly" not in raw or "current" not in raw:
        raise UpstreamError("Open-Meteo returned an unexpected response shape.")
    return raw


# ---------------------------------------------------------------------------
# Combined forecast bundle
# ---------------------------------------------------------------------------
REFRESH_MIN_AGE_S = 60  # a manual refresh never hits the provider more than once a minute per place


async def _get_metno_bundle(la: float, lo: float, *, tz_hint: str | None = None,
                            refresh: bool = False) -> tuple[dict, CacheMeta]:
    s = get_settings()

    async def factory() -> dict:
        raw = await metno.fetch_metno_raw(la, lo)
        return metno.parse_metno_bundle(raw, la, lo, tz_hint=tz_hint)

    ttl = max(int(s.cache_ttl_weather_s), 1800)  # obey MET Norway 30-min minimum reuse guideline
    return await cache().fetch(("metno", la, lo), ttl, factory, refresh_after_s=REFRESH_MIN_AGE_S if refresh else None)


async def get_bundle(lat: float, lon: float, *, refresh: bool = False,
                     tz_hint: str | None = None) -> tuple[dict, CacheMeta]:
    """Fetch (or reuse) current + hourly + daily data for a coordinate.

    Uses lightweight Open-Meteo `past_days=1` on fresh fetches, falls back to stale cache if
    present, and falls back to keyless MET Norway Locationforecast 2.0 (CC BY 4.0) if Open-Meteo
    is rate-limited / unreachable and no cached Open-Meteo copy exists.
    """
    s = get_settings()
    la, lo = _key(lat, lon)

    async def factory() -> dict:
        raw = await get_json(
            s.open_meteo_forecast_url,
            {
                "latitude": la, "longitude": lo, "timezone": "auto",
                "current": ",".join(CURRENT_VARS), "hourly": ",".join(HOURLY_VARS), "daily": ",".join(DAILY_VARS),
                "past_days": BUNDLE_PAST_DAYS, "forecast_days": FORECAST_DAYS,
                "wind_speed_unit": "kmh", "temperature_unit": "celsius", "precipitation_unit": "mm",
            },
            provider=PROVIDER,
        )
        return _parse_bundle(_check_payload(raw))

    try:
        return await cache().fetch(("bundle", la, lo), s.cache_ttl_weather_s, factory,
                                   refresh_after_s=REFRESH_MIN_AGE_S if refresh else None)
    except UpstreamError as om_exc:
        if not s.enable_met_no_fallback:
            raise
        try:
            log.info("falling back to MET Norway for (%s, %s): %s", la, lo, om_exc.code)
            return await _get_metno_bundle(la, lo, tz_hint=tz_hint, refresh=refresh)
        except UpstreamError:
            raise om_exc


def _parse_bundle(raw: dict) -> dict:
    hourly = raw.get("hourly") or {}
    times = hourly.get("time") or []
    n = len(times)
    return {
        "location": {
            "latitude": raw.get("latitude"), "longitude": raw.get("longitude"),
            "elevation_m": raw.get("elevation"), "timezone": raw.get("timezone"),
            "timezone_abbreviation": raw.get("timezone_abbreviation"),
            "utc_offset_seconds": raw.get("utc_offset_seconds", 0),
        },
        "current": raw.get("current") or {},
        # Full arrays are kept (API variable names) because the ML feature builder needs them.
        "hourly": {"time": times, **{v: _get(hourly, v, n) for v in HOURLY_VARS}},
        "daily": raw.get("daily") or {},
    }


def _hour_index(bundle: dict) -> int | None:
    """Index of the current local hour inside bundle['hourly']['time']."""
    cur_time = (bundle.get("current") or {}).get("time")
    if not cur_time:
        return None
    key = cur_time[:13] + ":00"
    try:
        return bundle["hourly"]["time"].index(key)
    except ValueError:
        return None


def _today_index(bundle: dict) -> int | None:
    cur_time = (bundle.get("current") or {}).get("time")
    days = (bundle.get("daily") or {}).get("time") or []
    if cur_time and cur_time[:10] in days:
        return days.index(cur_time[:10])
    return None


def _hours(seconds: float | None) -> float | None:
    return None if seconds is None else round(seconds / 3600.0, 2)


def current_payload(bundle: dict, meta: CacheMeta) -> dict:
    cur, hr, dy = bundle["current"], bundle["hourly"], bundle["daily"]
    hi, di = _hour_index(bundle), _today_index(bundle)

    def h(name: str) -> Any:
        return hr[name][hi] if hi is not None and hi < len(hr[name]) else None

    def d(name: str) -> Any:
        arr = dy.get(name)
        return arr[di] if di is not None and isinstance(arr, list) and di < len(arr) else None

    is_day = cur.get("is_day")
    now_local = _parse_dt(cur.get("time"))
    sunrise, sunset = d("sunrise"), d("sunset")
    sr_dt, ss_dt = _parse_dt(sunrise), _parse_dt(sunset)
    if is_day is None and now_local is not None and sr_dt is not None and ss_dt is not None:
        is_day_bool = sr_dt <= now_local < ss_dt
    else:
        is_day_bool = bool(is_day) if is_day is not None else True
    weather = describe(cur.get("weather_code"), is_day_bool)
    scene = ui_scene(weather["scene"], is_day_bool, now_local, sr_dt, ss_dt)
    current = {
        "time": cur.get("time"),
        "temperature_c": cur.get("temperature_2m"),
        "feels_like_c": cur.get("apparent_temperature"),
        "humidity_pct": cur.get("relative_humidity_2m"),
        "pressure_hpa": cur.get("pressure_msl"),
        "wind_speed_kmh": cur.get("wind_speed_10m"),
        "wind_direction_deg": cur.get("wind_direction_10m"),
        "wind_direction_compass": degrees_to_compass(cur.get("wind_direction_10m")),
        "wind_gusts_kmh": cur.get("wind_gusts_10m"),
        "cloud_cover_pct": cur.get("cloud_cover"),
        "precipitation_mm": cur.get("precipitation"),
        "visibility_m": h("visibility"),
        "dew_point_c": h("dew_point_2m"),
        "uv_index": h("uv_index"),
        "is_day": bool(is_day_bool) if (is_day is not None or (sr_dt is not None and ss_dt is not None)) else None,
        "weather": weather,
        "temp_min_c": d("temperature_2m_min"),
        "temp_max_c": d("temperature_2m_max"),
        "sunrise": sunrise,
        "sunset": sunset,
        "daylight_hours": _hours(d("daylight_duration")),
    }
    unavailable = [k for k, v in current.items() if v is None and k not in ("is_day",)]
    return {
        "location": bundle["location"],
        "current": current,
        "scene": scene,
        "unavailable_fields": unavailable,
        "meta": _meta(meta, current["time"], bundle),
    }


def forecast_payload(bundle: dict, meta: CacheMeta, hours: int = 48) -> dict:
    hr, dy = bundle["hourly"], bundle["daily"]
    hi, di = _hour_index(bundle), _today_index(bundle)
    sun_by_day: dict[str, tuple[str | None, str | None]] = {}
    if isinstance(dy, dict) and dy.get("time"):
        dn = len(dy["time"])
        srs, sss = _get(dy, "sunrise", dn), _get(dy, "sunset", dn)
        for k, d_str in enumerate(dy["time"]):
            sun_by_day[d_str] = (srs[k], sss[k])

    hourly: list[dict] = []
    if hi is not None:
        wcodes = _get(hr, "weather_code", len(hr["time"]))
        wdirs = _get(hr, "wind_direction_10m", len(hr["time"]))
        for i in range(hi, min(hi + hours, len(hr["time"]))):
            t_iso = hr["time"][i]
            sr, ss = sun_by_day.get(t_iso[:10], (None, None))
            t_dt, sr_dt, ss_dt = _parse_dt(t_iso), _parse_dt(sr), _parse_dt(ss)
            if t_dt and sr_dt and ss_dt:
                is_day_hr = sr_dt <= t_dt < ss_dt
            else:
                hh = int(t_iso[11:13]) if len(t_iso) >= 13 and t_iso[11:13].isdigit() else 12
                is_day_hr = 6 <= hh < 18
            code = wcodes[i]
            weather_info = describe(code, is_day_hr)
            hourly.append({
                "time": t_iso,
                "temperature_c": hr["temperature_2m"][i],
                "feels_like_c": hr["apparent_temperature"][i],
                "humidity_pct": hr["relative_humidity_2m"][i],
                "precipitation_probability_pct": hr["precipitation_probability"][i],
                "precipitation_mm": hr["precipitation"][i],
                "wind_speed_kmh": hr["wind_speed_10m"][i],
                "wind_direction_deg": wdirs[i],
                "wind_gusts_kmh": hr["wind_gusts_10m"][i],
                "pressure_hpa": hr["pressure_msl"][i],
                "cloud_cover_pct": hr["cloud_cover"][i],
                "uv_index": hr["uv_index"][i],
                "is_day": is_day_hr,
                "scene": ui_scene(weather_info["scene"], is_day_hr, t_dt, sr_dt, ss_dt),
                "weather": weather_info,
            })
    daily: list[dict] = []
    if di is not None:
        n = len(dy.get("time") or [])
        for i in range(di, min(di + FORECAST_DAYS, n)):
            daily.append({
                "date": dy["time"][i],
                "weather": describe(_get(dy, "weather_code", n)[i], True),
                "temp_max_c": _get(dy, "temperature_2m_max", n)[i],
                "temp_min_c": _get(dy, "temperature_2m_min", n)[i],
                "precipitation_sum_mm": _get(dy, "precipitation_sum", n)[i],
                "precipitation_probability_max_pct": _get(dy, "precipitation_probability_max", n)[i],
                "wind_speed_max_kmh": _get(dy, "wind_speed_10m_max", n)[i],
                "wind_gusts_max_kmh": _get(dy, "wind_gusts_10m_max", n)[i],
                "uv_index_max": _get(dy, "uv_index_max", n)[i],
                "sunrise": _get(dy, "sunrise", n)[i],
                "sunset": _get(dy, "sunset", n)[i],
                "daylight_hours": _hours(_get(dy, "daylight_duration", n)[i]),
            })
    return {
        "location": bundle["location"],
        "hourly": hourly,
        "daily": daily,
        "label": bundle.get("_forecast_label") or "External weather-provider forecast (Open-Meteo), not a prediction from the SkyCast ML models.",
        "meta": _meta(meta, (bundle.get("current") or {}).get("time"), bundle),
    }


def recent_humidity_mean(bundle: dict, hours: int = 24) -> float | None:
    """Mean relative humidity over the `hours` before the current hour (for insight rules)."""
    hi = _hour_index(bundle)
    if hi is None:
        return None
    vals = [v for v in bundle["hourly"]["relative_humidity_2m"][max(0, hi - hours):hi] if v is not None]
    return round(sum(vals) / len(vals), 1) if len(vals) >= hours // 2 else None


def _meta(meta: CacheMeta, observation_time: str | None, bundle: dict | None = None) -> dict:
    b = bundle or {}
    return {
        "source": b.get("_source") or f"{PROVIDER} forecast API (best-match weather models)",
        "attribution": b.get("_attribution") or "Weather data by Open-Meteo.com (CC BY 4.0)",
        "fetched_at": datetime.fromtimestamp(meta.fetched_at, tz=timezone.utc).isoformat(timespec="seconds"),
        "observation_time_local": observation_time,
        "cached": meta.cached,
        "stale": meta.stale,
        "stale_reason": meta.stale_reason,
        "fallback": bool(b.get("_fallback", False)),
    }


# ---------------------------------------------------------------------------
# ML input history on the SAME UTC-hourly grid as the training data
# ---------------------------------------------------------------------------
ML_VARS = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "pressure_msl", "wind_speed_10m", "wind_direction_10m",
           "cloud_cover", "precipitation", "shortwave_radiation"]  # must equal ml.feature_engineering.RAW_COLUMNS


async def get_ml_history(lat: float, lon: float, *, refresh: bool = False) -> tuple[pd.DataFrame, CacheMeta]:
    """Past 8 days + next 3 days of hourly values at UTC hours (timezone=GMT) for ML feature building.

    Past hours are the provider's analysis; future hours are its forecast and are discarded by build_live_row
    (only used for the provider-forecast comparison). One small cached request per supported city.
    """
    s = get_settings()
    la, lo = _key(lat, lon)

    async def factory() -> pd.DataFrame:
        raw = await get_json(
            s.open_meteo_forecast_url,
            {"latitude": la, "longitude": lo, "timezone": "GMT", "hourly": ",".join(ML_VARS), "past_days": ML_PAST_DAYS,
             "forecast_days": 2, "wind_speed_unit": "kmh", "temperature_unit": "celsius", "precipitation_unit": "mm"},
            provider=PROVIDER)
        df = hourly_to_frame_keep_future(raw, ML_VARS)
        return df

    return await ml_cache().fetch(("mlhist", la, lo), s.cache_ttl_ml_history_s, factory,
                                  refresh_after_s=REFRESH_MIN_AGE_S if refresh else None)


def hourly_to_frame_keep_future(raw: Any, variables: list[str]) -> pd.DataFrame:
    """Like hourly_to_frame but keeps trailing rows (forecast hours are needed here, null-trimming is not wanted)."""
    if isinstance(raw, dict) and raw.get("error"):
        raise UpstreamError("Open-Meteo returned an error.", details={"reason": str(raw.get("reason"))[:200]})
    hourly = (raw or {}).get("hourly") if isinstance(raw, dict) else None
    if not hourly or "time" not in hourly:
        raise UpstreamError("Open-Meteo returned an unexpected response shape.")
    n = len(hourly["time"])
    df = pd.DataFrame({v: _get(hourly, v, n) for v in variables})
    df.index = pd.to_datetime(hourly["time"])
    df.index.name = "time_utc"
    return df.apply(pd.to_numeric, errors="coerce").astype("float64")


# ---------------------------------------------------------------------------
# Multi-location snapshot (map markers, city comparison): ONE upstream call for all places
# ---------------------------------------------------------------------------
def _snapshot_from_bundle(bundle: dict) -> dict:
    cur, dy = bundle.get("current") or {}, bundle.get("daily") or {}

    def first(name: str) -> Any:
        arr = dy.get(name)
        return arr[0] if isinstance(arr, list) and arr else None

    return {
        "timezone": (bundle.get("location") or {}).get("timezone"),
        "local_time": cur.get("time"),
        "temperature_c": cur.get("temperature_2m"),
        "feels_like_c": cur.get("apparent_temperature"),
        "humidity_pct": cur.get("relative_humidity_2m"),
        "wind_speed_kmh": cur.get("wind_speed_10m"),
        "precipitation_mm": cur.get("precipitation"),
        "weather": describe(cur.get("weather_code"), cur.get("is_day")),
        "temp_max_c": first("temperature_2m_max"),
        "temp_min_c": first("temperature_2m_min"),
        "precipitation_probability_max_pct": first("precipitation_probability_max"),
    }


async def get_snapshots(coords: list[tuple[float, float]]) -> tuple[list[dict], CacheMeta]:
    s = get_settings()
    keys = [_key(la, lo) for la, lo in coords]

    async def factory() -> list[dict]:
        raw = await get_json(
            s.open_meteo_forecast_url,
            {
                "latitude": ",".join(str(k[0]) for k in keys), "longitude": ",".join(str(k[1]) for k in keys),
                "timezone": "auto", "current": ",".join(SNAPSHOT_CURRENT), "daily": ",".join(SNAPSHOT_DAILY),
                "forecast_days": 1, "wind_speed_unit": "kmh",
            },
            provider=PROVIDER,
        )
        items = raw if isinstance(raw, list) else [raw]
        if len(items) != len(keys):
            raise UpstreamError("Open-Meteo returned an unexpected number of locations.")
        return [_parse_snapshot(_check_snapshot(i)) for i in items]

    try:
        return await cache().fetch(("snap", tuple(keys)), s.cache_ttl_weather_s, factory)
    except UpstreamError as om_exc:
        if not s.enable_met_no_fallback:
            raise
        sem = asyncio.Semaphore(4)

        async def _one(la: float, lo: float) -> dict | None:
            async with sem:
                try:
                    bundle, _ = await _get_metno_bundle(la, lo)
                    return _snapshot_from_bundle(bundle)
                except UpstreamError:
                    return None

        results = await asyncio.gather(*(_one(la, lo) for la, lo in keys))
        ok = [r for r in results if r is not None]
        if not ok:
            raise om_exc
        snaps = [
            r if r is not None else {
                "timezone": None, "local_time": None, "temperature_c": None, "feels_like_c": None,
                "humidity_pct": None, "wind_speed_kmh": None, "precipitation_mm": None,
                "weather": describe(None), "temp_max_c": None, "temp_min_c": None,
                "precipitation_probability_max_pct": None,
            }
            for r in results
        ]
        now_wall = datetime.now(timezone.utc).timestamp()
        return snaps, CacheMeta(
            cached=False, stale=False, fetched_at=now_wall, age_s=0.0,
            stale_reason="MET Norway Locationforecast 2.0 (CC BY 4.0 fallback)",
        )


def _check_snapshot(item: Any) -> dict:
    if not isinstance(item, dict) or item.get("error") or "current" not in item:
        raise UpstreamError("Open-Meteo returned an unexpected response shape.")
    return item


def _parse_snapshot(item: dict) -> dict:
    cur, dy = item.get("current") or {}, item.get("daily") or {}

    def first(name: str) -> Any:
        arr = dy.get(name)
        return arr[0] if isinstance(arr, list) and arr else None

    return {
        "timezone": item.get("timezone"),
        "local_time": cur.get("time"),
        "temperature_c": cur.get("temperature_2m"),
        "feels_like_c": cur.get("apparent_temperature"),
        "humidity_pct": cur.get("relative_humidity_2m"),
        "wind_speed_kmh": cur.get("wind_speed_10m"),
        "precipitation_mm": cur.get("precipitation"),
        "weather": describe(cur.get("weather_code"), cur.get("is_day")),
        "temp_max_c": first("temperature_2m_max"),
        "temp_min_c": first("temperature_2m_min"),
        "precipitation_probability_max_pct": first("precipitation_probability_max"),
    }


# ---------------------------------------------------------------------------
# Historical (ERA5 reanalysis via the archive API)
# ---------------------------------------------------------------------------
def validate_date_range(start: date, end: date, *, today: date | None = None) -> tuple[date, date]:
    s = get_settings()
    today = today or datetime.now(timezone.utc).date()
    earliest = date.fromisoformat(s.analytics_earliest_date)
    latest = today - timedelta(days=s.archive_delay_days)
    if start > end:
        raise BadRequestError("start date must not be after end date.", code="invalid_date_range")
    if start < earliest:
        raise BadRequestError(f"start date cannot be before {earliest.isoformat()}.", code="invalid_date_range")
    if end > latest:
        raise BadRequestError(
            f"Historical reanalysis data is published with a delay; the latest available date is {latest.isoformat()}.",
            code="invalid_date_range", details={"latest_available": latest.isoformat()})
    if (end - start).days + 1 > s.analytics_max_days:
        raise BadRequestError(f"Date range is limited to {s.analytics_max_days} days per request.",
                              code="invalid_date_range", details={"max_days": s.analytics_max_days})
    return start, end


async def get_historical(lat: float, lon: float, start: date, end: date) -> tuple[pd.DataFrame, CacheMeta]:
    """Hourly ERA5 reanalysis for [start, end] as a UTC-indexed DataFrame (cached)."""
    s = get_settings()
    start, end = validate_date_range(start, end)
    la, lo = _key(lat, lon)

    async def factory() -> pd.DataFrame:
        raw = await get_json(
            s.open_meteo_archive_url,
            {"latitude": la, "longitude": lo, "start_date": start.isoformat(), "end_date": end.isoformat(),
             "hourly": ",".join(HIST_VARS), "timezone": "GMT", "wind_speed_unit": "kmh"},
            provider=PROVIDER,
        )
        return hourly_to_frame(raw, HIST_VARS)

    return await cache().fetch(("hist", la, lo, start, end), s.cache_ttl_historical_s, factory)


def hourly_to_frame(raw: Any, variables: list[str]) -> pd.DataFrame:
    """Convert an Open-Meteo hourly JSON block to a DataFrame indexed by tz-naive UTC timestamps."""
    if isinstance(raw, dict) and raw.get("error"):
        raise UpstreamError("Open-Meteo returned an error.", details={"reason": str(raw.get("reason"))[:200]})
    hourly = (raw or {}).get("hourly") if isinstance(raw, dict) else None
    if not hourly or "time" not in hourly:
        raise UpstreamError("Open-Meteo returned an unexpected response shape.")
    n = len(hourly["time"])
    df = pd.DataFrame({v: _get(hourly, v, n) for v in variables})
    df.index = pd.to_datetime(hourly["time"])
    df.index.name = "time_utc"
    df = df.apply(pd.to_numeric, errors="coerce").astype("float64")
    # The archive pads the most recent days with nulls; drop trailing all-null rows.
    last_valid = df.dropna(how="all").index.max()
    return df.loc[:last_valid] if pd.notna(last_valid) else df.iloc[0:0]


def frame_to_csv(df: pd.DataFrame) -> str:
    buf = io.StringIO()
    out = df.copy()
    out.insert(0, "time_utc", out.index.strftime("%Y-%m-%dT%H:%M:%SZ"))
    out.to_csv(buf, index=False, float_format="%.2f")
    return buf.getvalue()


async def gather_safe(*aws):
    """asyncio.gather that returns exceptions instead of raising (used where partial results are fine)."""
    return await asyncio.gather(*aws, return_exceptions=True)


def historical_hourly(
    df: pd.DataFrame,
    lon: float,
    *,
    lat: float | None = None,
    tz_hint: str | None = None,
) -> list[dict]:
    """Convert a short UTC ERA5 DataFrame into hourly replay frames with true timezone & solar phases."""
    if df.empty:
        return []
    tz = metno.resolve_timezone(float(lat) if lat is not None else 0.0, float(lon), tz_hint) if (lat is not None or tz_hint) else None
    solar_cache: dict[str, tuple[str | None, str | None]] = {}
    lon_offset_h = round(float(lon) / 15.0)
    out: list[dict] = []
    for ts, row in df.iterrows():
        temp = None if pd.isna(row.get("temperature_2m")) else round(float(row["temperature_2m"]), 2)
        hum = None if pd.isna(row.get("relative_humidity_2m")) else round(float(row["relative_humidity_2m"]), 1)
        precip = 0.0 if pd.isna(row.get("precipitation")) else round(float(row["precipitation"]), 2)
        wind = None if pd.isna(row.get("wind_speed_10m")) else round(float(row["wind_speed_10m"]), 1)
        pres = None if pd.isna(row.get("pressure_msl")) else round(float(row["pressure_msl"]), 1)
        cloud = None if pd.isna(row.get("cloud_cover")) else round(float(row["cloud_cover"]), 0)

        utc_dt = ts.to_pydatetime().replace(tzinfo=timezone.utc) if ts.tzinfo is None else ts.to_pydatetime()
        if tz is not None:
            local_dt = utc_dt.astimezone(tz)
            offset_s = int((local_dt.utcoffset() or timedelta(0)).total_seconds())
            local_naive = local_dt.replace(tzinfo=None)
            day_iso = local_naive.date().isoformat()
            if lat is not None:
                if day_iso not in solar_cache:
                    sr_s, ss_s, _ = metno._solar_times(float(lat), float(lon), day_iso, offset_s)
                    solar_cache[day_iso] = (sr_s, ss_s)
                sr_str, ss_str = solar_cache[day_iso]
            else:
                sr_str, ss_str = None, None
        else:
            local_naive = utc_dt.replace(tzinfo=None) + timedelta(hours=lon_offset_h)
            sr_str, ss_str = None, None

        sr_dt, ss_dt = _parse_dt(sr_str), _parse_dt(ss_str)
        hh = local_naive.hour
        if sr_dt is not None and ss_dt is not None:
            is_day = sr_dt <= local_naive < ss_dt
        else:
            is_day = 6 <= hh < 18

        if precip >= 5.0:
            scene, desc = "heavy-rain", "Heavy rain (ERA5)"
        elif precip >= 0.7:
            scene, desc = ("snow", "Snowfall (ERA5)") if (temp is not None and temp <= 1.5) else ("rain", "Rain (ERA5)")
        elif precip > 0.08:
            scene, desc = ("snow", "Light snow (ERA5)") if (temp is not None and temp <= 1.5) else ("drizzle", "Light rain / drizzle (ERA5)")
        elif cloud is not None and cloud >= 82:
            scene, desc = "cloudy", ("Overcast day (ERA5)" if is_day else "Overcast night (ERA5)")
        elif cloud is not None and cloud >= 35:
            scene = ui_scene("partly", is_day, local_naive, sr_dt, ss_dt)
            desc = "Partly cloudy (ERA5)"
        else:
            scene = ui_scene("clear", is_day, local_naive, sr_dt, ss_dt)
            desc = "Sunrise (ERA5)" if scene == "sunrise" else ("Sunset (ERA5)" if scene == "sunset" else ("Mostly clear (ERA5)" if is_day else "Clear night (ERA5)"))

        out.append({
            "time_utc": ts.strftime("%Y-%m-%dT%H:%MZ"),
            "time": local_naive.strftime("%Y-%m-%dT%H:%M"),
            "approx_local_time": local_naive.strftime("%Y-%m-%d %H:%M"),
            "timezone": getattr(tz, "key", None) if tz is not None else None,
            "sunrise": sr_str,
            "sunset": ss_str,
            "temperature_c": temp,
            "humidity_pct": hum,
            "precipitation_mm": precip,
            "wind_speed_kmh": wind,
            "pressure_hpa": pres,
            "cloud_cover_pct": cloud,
            "is_day": is_day,
            "scene": scene,
            "description": desc,
        })
    return out


__all__ = [
    "get_bundle", "current_payload", "forecast_payload", "get_snapshots", "get_historical", "historical_hourly",
    "validate_date_range", "hourly_to_frame", "get_ml_history", "frame_to_csv", "recent_humidity_mean",
    "round_or_none", "cache", "reset_cache",
]
