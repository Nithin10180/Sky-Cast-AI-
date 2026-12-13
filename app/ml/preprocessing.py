"""Dataset cleaning and validation (training side). Never imputes: gaps stay NaN and are dropped later."""
from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from .feature_engineering import RAW_COLUMNS

# Physically plausible ranges (hourly, surface). Values outside are flagged as validation errors.
PLAUSIBLE_RANGES: dict[str, tuple[float, float]] = {
    "temperature_2m": (-60.0, 60.0), "relative_humidity_2m": (0.0, 100.0), "dew_point_2m": (-80.0, 40.0),
    "pressure_msl": (850.0, 1090.0), "wind_speed_10m": (0.0, 250.0), "wind_direction_10m": (0.0, 360.0),
    "cloud_cover": (0.0, 100.0), "precipitation": (0.0, 300.0), "shortwave_radiation": (0.0, 1500.0),
}
MAX_MISSING_FRACTION = 0.02


class DatasetValidationError(ValueError):
    pass


def regularize_hourly(df: pd.DataFrame) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Sort chronologically, drop duplicate timestamps, and reindex to a complete hourly grid (gaps -> NaN)."""
    report: dict[str, Any] = {"rows_in": int(len(df))}
    if df.empty:
        raise DatasetValidationError("Dataset is empty.")
    out = df.copy()
    out.index = pd.to_datetime(out.index)
    if out.index.tz is not None:  # store everything as tz-naive UTC
        out.index = out.index.tz_convert("UTC").tz_localize(None)
    out = out.sort_index()
    dups = int(out.index.duplicated().sum())
    out = out[~out.index.duplicated(keep="last")]
    full = pd.date_range(out.index.min().floor("h"), out.index.max().floor("h"), freq="h")
    out = out.reindex(full)
    out.index.name = "time_utc"
    report.update(duplicates_removed=dups, rows_out=int(len(out)), gap_rows_added=int(len(out) - (report["rows_in"] - dups)))
    return out, report


def validate_dataset(df: pd.DataFrame, name: str = "dataset") -> dict[str, Any]:
    """Return a validation report; raise DatasetValidationError on hard failures."""
    missing_cols = [c for c in RAW_COLUMNS if c not in df.columns]
    if missing_cols:
        raise DatasetValidationError(f"{name}: missing columns {missing_cols}")
    report: dict[str, Any] = {"name": name, "rows": int(len(df)), "start": str(df.index.min()), "end": str(df.index.max()),
                              "missing_fraction": {}, "out_of_range": {}}
    problems: list[str] = []
    for c in RAW_COLUMNS:
        frac = float(df[c].isna().mean())
        report["missing_fraction"][c] = round(frac, 5)
        if frac > MAX_MISSING_FRACTION:
            problems.append(f"{c}: {frac:.1%} missing (limit {MAX_MISSING_FRACTION:.0%})")
        lo, hi = PLAUSIBLE_RANGES[c]
        bad = int(((df[c] < lo) | (df[c] > hi)).sum())
        report["out_of_range"][c] = bad
        if bad:
            problems.append(f"{c}: {bad} values outside [{lo}, {hi}]")
    if not df.index.is_monotonic_increasing or df.index.has_duplicates:
        problems.append("index is not sorted/unique")
    report["problems"] = problems
    if problems:
        raise DatasetValidationError(f"{name} failed validation: " + "; ".join(problems))
    return report


def season_of(month: int) -> str:
    """Meteorological season (northern-hemisphere convention); stored as an annotation only."""
    return {12: "winter", 1: "winter", 2: "winter", 3: "spring", 4: "spring", 5: "spring",
            6: "summer", 7: "summer", 8: "summer"}.get(month, "autumn")


def add_calendar_columns(df: pd.DataFrame, latitude: float, longitude: float) -> pd.DataFrame:
    """Annotate a dataset with location and calendar columns (for EDA / the saved CSV).

    The models use cyclical hour/month encodings built in feature_engineering; day-of-week is kept for EDA only
    because weather has no weekly cycle.
    """
    out = df.copy()
    out["latitude"], out["longitude"] = latitude, longitude
    out["hour"] = out.index.hour
    out["day_of_week"] = out.index.dayofweek
    out["month"] = out.index.month
    out["season"] = [season_of(m) for m in out.index.month]
    return out


def load_city_csv(path: Path) -> pd.DataFrame:
    df = pd.read_csv(path, parse_dates=["time_utc"], index_col="time_utc")
    df.index = pd.DatetimeIndex(df.index)
    return df[RAW_COLUMNS + [c for c in df.columns if c not in RAW_COLUMNS]]


def correlation_matrix(df: pd.DataFrame) -> pd.DataFrame:
    """Pearson correlation of the nine raw weather variables (the 'nine features' of the original project)."""
    return df[RAW_COLUMNS].replace([np.inf, -np.inf], np.nan).corr()
