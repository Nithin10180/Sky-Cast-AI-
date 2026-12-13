"""Time-series feature engineering shared by training AND live inference (one code path = no skew).

Leakage rule: the feature row for issue time t may only use observations at times <= t.
 - lags use shift(k) with k >= 1; rolling windows END at t (window includes t, which is known at issue time);
 - targets are built separately (`make_targets`) by shifting the temperature series BACKWARDS in time.
tests/test_feature_engineering.py proves this by perturbing the data after t and checking the row at t is unchanged.

Models predict the CHANGE in temperature (target_delta = T(t+h) - T(t)); the forecast is T(t) + delta.
This "residual to persistence" formulation gives tree models a much easier target and keeps the persistence
baseline honest (persistence == predicting delta 0).
"""
from __future__ import annotations

import numpy as np
import pandas as pd

RAW_COLUMNS = [
    "temperature_2m", "relative_humidity_2m", "dew_point_2m", "pressure_msl", "wind_speed_10m",
    "wind_direction_10m", "cloud_cover", "precipitation", "shortwave_radiation",
]
LAGS = (1, 3, 6, 12, 24, 48, 168)
MIN_HISTORY_HOURS = max(LAGS) + 1  # 169 rows needed before the first complete feature row
HORIZONS = (1, 3, 6, 12, 24)


def _feature_columns() -> list[str]:
    cols = ["temperature_2m", "relative_humidity_2m", "dew_point_2m", "pressure_msl", "wind_speed_10m",
            "cloud_cover", "precipitation", "shortwave_radiation"]
    cols += [f"temp_lag_{k}h" for k in LAGS]
    cols += [f"temp_roll_mean_{w}h" for w in (3, 6, 24)]
    cols += [f"temp_roll_std_{w}h" for w in (6, 24)]
    cols += [f"temp_diff_{k}h" for k in (1, 3, 6, 24)]
    cols += [f"humidity_roll_mean_{w}h" for w in (6, 24)]
    cols += [f"pressure_change_{k}h" for k in (3, 6, 24)]
    cols += [f"precip_sum_{w}h" for w in (6, 24)]
    cols += ["hour_sin", "hour_cos", "month_sin", "month_cos", "wind_dir_sin", "wind_dir_cos"]
    return cols


FEATURE_COLUMNS: list[str] = _feature_columns()  # fixed order, stored in artifact metadata and re-checked at load


def assert_regular_hourly(index: pd.Index) -> None:
    """Features use row shifts, so the index must be a gap-free, strictly increasing hourly series."""
    if not isinstance(index, pd.DatetimeIndex):
        raise ValueError("Index must be a DatetimeIndex.")
    if len(index) < 2:
        return
    if not index.is_monotonic_increasing or index.has_duplicates:
        raise ValueError("Index must be sorted and unique.")
    if not (index.to_series().diff().dropna() == pd.Timedelta(hours=1)).all():
        raise ValueError("Index must be a regular hourly series without gaps (regularize it first).")


def build_features(raw: pd.DataFrame) -> pd.DataFrame:
    """Build FEATURE_COLUMNS for every row of `raw` (tz-naive UTC hourly index). Early rows are NaN."""
    missing = [c for c in RAW_COLUMNS if c not in raw.columns]
    if missing:
        raise ValueError(f"Missing raw columns: {missing}")
    assert_regular_hourly(raw.index)

    t = raw["temperature_2m"]
    rh, p, pr = raw["relative_humidity_2m"], raw["pressure_msl"], raw["precipitation"]
    f = pd.DataFrame(index=raw.index)
    for c in ("temperature_2m", "relative_humidity_2m", "dew_point_2m", "pressure_msl", "wind_speed_10m",
              "cloud_cover", "precipitation", "shortwave_radiation"):
        f[c] = raw[c]
    for k in LAGS:
        f[f"temp_lag_{k}h"] = t.shift(k)
    for w in (3, 6, 24):
        f[f"temp_roll_mean_{w}h"] = t.rolling(w, min_periods=w).mean()
    for w in (6, 24):
        f[f"temp_roll_std_{w}h"] = t.rolling(w, min_periods=w).std()
    for k in (1, 3, 6, 24):
        f[f"temp_diff_{k}h"] = t - t.shift(k)
    for w in (6, 24):
        f[f"humidity_roll_mean_{w}h"] = rh.rolling(w, min_periods=w).mean()
    for k in (3, 6, 24):
        f[f"pressure_change_{k}h"] = p - p.shift(k)
    for w in (6, 24):
        f[f"precip_sum_{w}h"] = pr.rolling(w, min_periods=w).sum()

    hour = raw.index.hour.to_numpy()  # UTC hour; consistent between training and inference
    month = raw.index.month.to_numpy()
    f["hour_sin"], f["hour_cos"] = np.sin(2 * np.pi * hour / 24), np.cos(2 * np.pi * hour / 24)
    f["month_sin"], f["month_cos"] = np.sin(2 * np.pi * (month - 1) / 12), np.cos(2 * np.pi * (month - 1) / 12)
    wd = np.deg2rad(raw["wind_direction_10m"].to_numpy(dtype=float))
    f["wind_dir_sin"], f["wind_dir_cos"] = np.sin(wd), np.cos(wd)
    return f[FEATURE_COLUMNS]


def make_targets(raw: pd.DataFrame, horizon: int) -> pd.DataFrame:
    """Future temperature for each issue time t: T(t+h). Built by shifting the series backwards in time."""
    if horizon < 1:
        raise ValueError("horizon must be >= 1")
    assert_regular_hourly(raw.index)
    t = raw["temperature_2m"]
    out = pd.DataFrame(index=raw.index)
    out["target_temp"] = t.shift(-horizon)
    out["target_delta"] = out["target_temp"] - t
    out["target_time"] = raw.index + pd.Timedelta(hours=horizon)
    return out


def diurnal_persistence(raw: pd.DataFrame, horizon: int) -> pd.Series:
    """Tougher baseline: the temperature at the same time of day, taken from the most recent past day.

    Prediction for t+h is T(t + h - 24k) with k = ceil(h/24), a value that is already known at time t.
    For h = 24 this equals plain persistence; for shorter horizons it uses yesterday's diurnal cycle.
    """
    k = -(-horizon // 24)
    return raw["temperature_2m"].shift(24 * k - horizon)
