"""Download hourly historical weather for the training cities from the Open-Meteo Historical Weather API.

IMPORTANT DATA NOTE: the archive API serves ERA5 *reanalysis* (and blended ECMWF IFS / ERA5-Land "best match").
These are gridded, model-assimilated estimates (~25 km), NOT raw station observations. The metadata file saved
next to each CSV records this so it is never misrepresented downstream.

Run:   python scripts/download_data.py --cities all-ml --years 2
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import httpx
import pandas as pd

from ..cities import City, get_cities
from ..config import get_settings
from .feature_engineering import RAW_COLUMNS
from .preprocessing import add_calendar_columns, regularize_hourly, validate_dataset

CHUNK_DAYS = 366
SOURCE_NOTE = ("Open-Meteo Historical Weather API (ERA5 / ECMWF reanalysis, ~25 km grid, hourly). "
               "Reanalysis = observations assimilated into a weather model; not direct station measurements.")


def default_range(years: float, *, today: date | None = None, delay_days: int = 7) -> tuple[date, date]:
    end = (today or datetime.now(timezone.utc).date()) - timedelta(days=delay_days)
    start = end - timedelta(days=int(round(365.25 * years)) - 1)
    return start, end


def _chunks(start: date, end: date) -> list[tuple[date, date]]:
    out, cur = [], start
    while cur <= end:
        nxt = min(cur + timedelta(days=CHUNK_DAYS - 1), end)
        out.append((cur, nxt))
        cur = nxt + timedelta(days=1)
    return out


def _fetch_chunk(client: httpx.Client, url: str, lat: float, lon: float, start: date, end: date,
                 retries: int = 4) -> pd.DataFrame:
    params = {"latitude": lat, "longitude": lon, "start_date": start.isoformat(), "end_date": end.isoformat(),
              "hourly": ",".join(RAW_COLUMNS), "timezone": "GMT", "wind_speed_unit": "kmh",
              "temperature_unit": "celsius", "precipitation_unit": "mm"}
    last = "unknown"
    for attempt in range(retries + 1):
        try:
            resp = client.get(url, params=params)
            if resp.status_code == 429:
                wait = int(resp.headers.get("Retry-After", "65")) if resp.headers.get("Retry-After", "").isdigit() else 65
                print(f"    rate limited (HTTP 429); waiting {wait}s ...", file=sys.stderr)
                time.sleep(wait)
                last = "HTTP 429"
                continue
            if resp.status_code >= 500:
                last = f"HTTP {resp.status_code}"
            elif resp.status_code >= 400:
                raise RuntimeError(f"Open-Meteo rejected the request: {resp.text[:200]}")
            else:
                data = resp.json()
                hourly = data["hourly"]
                df = pd.DataFrame({c: hourly[c] for c in RAW_COLUMNS}, index=pd.to_datetime(hourly["time"]))
                df.index.name = "time_utc"
                return df.apply(pd.to_numeric, errors="coerce")
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            last = type(exc).__name__
        time.sleep(min(2 ** attempt, 30))
    raise RuntimeError(f"Download failed after {retries + 1} attempts ({last}).")


def download_city(city: City, start: date, end: date, out_dir: Path, *, force: bool = False,
                  fmt: str = "csv") -> Path:
    """Download (with caching) one city's data; returns the data file path."""
    s = get_settings()
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{city.slug}.{fmt}"
    meta_path = out_dir / f"{city.slug}.meta.json"
    if path.exists() and meta_path.exists() and not force:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if meta.get("start") <= start.isoformat() and meta.get("end") >= end.isoformat() and meta.get("latitude") == city.latitude:
            print(f"  {city.slug}: cached data covers {start}..{end}, skipping (use --force to refresh)")
            return path
    frames = []
    with httpx.Client(timeout=httpx.Timeout(60.0, connect=10.0), headers={"User-Agent": "SkyCastAI-data-collector/1.0"}) as client:
        for a, b in _chunks(start, end):
            print(f"  {city.slug}: downloading {a} .. {b}")
            frames.append(_fetch_chunk(client, s.open_meteo_archive_url, city.latitude, city.longitude, a, b))
            time.sleep(1.0)  # be polite to the free API
    raw = pd.concat(frames)
    # The newest days can be null-padded; trim trailing all-null rows before validating.
    last_valid = raw.dropna(how="all").index.max()
    raw = raw.loc[:last_valid]
    regular, reg_report = regularize_hourly(raw)
    val_report = validate_dataset(regular, city.slug)
    out = add_calendar_columns(regular, city.latitude, city.longitude)
    if fmt == "parquet":
        out.to_parquet(path)
    else:
        out.to_csv(path, float_format="%.3f")
    meta: dict[str, Any] = {
        "city": city.slug, "latitude": city.latitude, "longitude": city.longitude, "start": str(regular.index.min().date()),
        "end": str(regular.index.max().date()), "rows": int(len(regular)), "variables": RAW_COLUMNS,
        "units": {"temperature_2m": "°C", "relative_humidity_2m": "%", "dew_point_2m": "°C", "pressure_msl": "hPa",
                  "wind_speed_10m": "km/h", "wind_direction_10m": "°", "cloud_cover": "%", "precipitation": "mm",
                  "shortwave_radiation": "W/m²"},
        "timestamps": "UTC (tz-naive in the file)", "source": SOURCE_NOTE, "endpoint": s.open_meteo_archive_url,
        "retrieved_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "regularize_report": reg_report, "validation_report": val_report,
    }
    meta_path.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"  {city.slug}: saved {len(regular):,} hourly rows -> {path}")
    return path


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Download hourly historical weather (Open-Meteo, ERA5 reanalysis).")
    ap.add_argument("--cities", nargs="+", default=["all-ml"], help="city slugs, or 'all-ml' (cities with ml_enabled=true)")
    ap.add_argument("--years", type=float, default=2.0, help="how many years back from the latest available date")
    ap.add_argument("--start", type=date.fromisoformat, default=None)
    ap.add_argument("--end", type=date.fromisoformat, default=None)
    ap.add_argument("--out", type=Path, default=None, help="output directory (default: data/raw)")
    ap.add_argument("--format", choices=["csv", "parquet"], default="csv")
    ap.add_argument("--force", action="store_true", help="re-download even if cached")
    args = ap.parse_args(argv)

    cities = get_cities()
    slugs = [c.slug for c in cities.values() if c.ml_enabled] if args.cities == ["all-ml"] else args.cities
    unknown = [s for s in slugs if s not in cities]
    if unknown:
        print(f"Unknown city slug(s): {unknown}. Known: {sorted(cities)}", file=sys.stderr)
        return 2
    d_start, d_end = default_range(args.years)
    start, end = args.start or d_start, args.end or d_end
    out_dir = args.out or (get_settings().data_dir / "raw")
    print(f"Downloading {start} .. {end} for {slugs}")
    failures = 0
    for slug in slugs:
        try:
            download_city(cities[slug], start, end, out_dir, force=args.force, fmt=args.format)
        except Exception as exc:  # keep going so one failure doesn't waste the other downloads
            failures += 1
            print(f"  {slug}: FAILED - {exc}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
