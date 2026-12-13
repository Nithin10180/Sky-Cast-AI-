"""Deterministic synthetic hourly weather for tests (diurnal + seasonal cycles, weather noise).

NEVER used by the application: only by tests and the offline pipeline smoke run.
"""
from __future__ import annotations

import numpy as np
import pandas as pd

from app.ml.feature_engineering import RAW_COLUMNS


def make_city_frame(days: int = 400, seed: int = 0, start: str = "2024-01-01", base: float = 26.0) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    idx = pd.date_range(start, periods=days * 24, freq="h")
    hour = idx.hour.to_numpy() + 5.5  # local-ish solar time
    doy = idx.dayofyear.to_numpy()
    seasonal = 4.0 * np.sin(2 * np.pi * (doy - 100) / 365.25)
    diurnal = 5.0 * np.sin(2 * np.pi * (hour - 9) / 24)
    # slowly varying weather anomaly (AR(1)) so persistence has real skill but is imperfect
    anomaly = np.zeros(len(idx))
    for i in range(1, len(idx)):
        anomaly[i] = 0.97 * anomaly[i - 1] + rng.normal(0, 0.35)
    temp = base + seasonal + diurnal + anomaly
    cloud = np.clip(50 + 30 * np.sin(2 * np.pi * doy / 90) + rng.normal(0, 15, len(idx)), 0, 100)
    rh = np.clip(70 - 2.2 * (temp - base) + rng.normal(0, 4, len(idx)), 15, 100)
    df = pd.DataFrame({
        "temperature_2m": temp,
        "relative_humidity_2m": rh,
        "dew_point_2m": temp - (100 - rh) / 5.0,
        "pressure_msl": 1010 + 3 * np.sin(2 * np.pi * hour / 12) + rng.normal(0, 0.8, len(idx)),
        "wind_speed_10m": np.abs(8 + 3 * np.sin(2 * np.pi * hour / 24) + rng.normal(0, 2, len(idx))),
        "wind_direction_10m": (200 + 60 * np.sin(2 * np.pi * doy / 365.25) + rng.normal(0, 25, len(idx))) % 360,
        "cloud_cover": cloud,
        "precipitation": np.where(rng.random(len(idx)) < 0.04, rng.exponential(2.0, len(idx)), 0.0),
        "shortwave_radiation": np.clip(800 * np.sin(2 * np.pi * (hour - 6) / 24), 0, None) * (1 - cloud / 160),
    }, index=idx)
    df.index.name = "time_utc"
    return df[RAW_COLUMNS]
