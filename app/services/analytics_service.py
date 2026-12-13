"""Historical analytics: every number is computed from the retrieved hourly ERA5 reanalysis data."""
from __future__ import annotations

import numpy as np
import pandas as pd

PARAMS = {
    "temperature_2m": {"label": "Temperature", "unit": "°C"},
    "relative_humidity_2m": {"label": "Relative humidity", "unit": "%"},
    "precipitation": {"label": "Precipitation", "unit": "mm"},
    "wind_speed_10m": {"label": "Wind speed", "unit": "km/h"},
    "pressure_msl": {"label": "Sea-level pressure", "unit": "hPa"},
    "cloud_cover": {"label": "Cloud cover", "unit": "%"},
}
DATA_NOTE = ("Values are ERA5 reanalysis (via Open-Meteo): gridded model-assimilated estimates at ~25 km resolution, "
             "not direct station measurements.")


def _clean(v: float | None, nd: int = 2) -> float | None:
    return None if v is None or (isinstance(v, float) and not np.isfinite(v)) else round(float(v), nd)


def daily_frame(df: pd.DataFrame) -> pd.DataFrame:
    """Daily aggregates (UTC days): mean for state variables, sum for precipitation, plus temperature min/max."""
    g = df.resample("D")
    out = pd.DataFrame({
        "temperature_2m": g["temperature_2m"].mean(),
        "temperature_min": g["temperature_2m"].min(),
        "temperature_max": g["temperature_2m"].max(),
        "relative_humidity_2m": g["relative_humidity_2m"].mean(),
        "precipitation": g["precipitation"].sum(min_count=1),
        "wind_speed_10m": g["wind_speed_10m"].mean(),
        "pressure_msl": g["pressure_msl"].mean(),
        "cloud_cover": g["cloud_cover"].mean(),
    })
    return out.dropna(how="all")


def analyse(df: pd.DataFrame) -> dict:
    if df.empty:
        return {"available": False, "note": "No data was returned for this range."}
    daily = daily_frame(df)
    temp = df["temperature_2m"]

    monthly = daily.resample("MS").agg({
        "temperature_2m": "mean", "temperature_min": "min", "temperature_max": "max", "relative_humidity_2m": "mean",
        "precipitation": "sum", "wind_speed_10m": "mean", "pressure_msl": "mean", "cloud_cover": "mean"})

    # Seasonal pattern: climatology by calendar month (only meaningful if the range spans >1 month)
    by_month = daily.groupby(daily.index.month).agg({
        "temperature_2m": "mean", "precipitation": "mean", "relative_humidity_2m": "mean", "wind_speed_10m": "mean"})
    n_years_per_month = daily.groupby(daily.index.month).apply(lambda x: x.index.year.nunique())
    seasonal = [{"month": int(m), "temperature_c": _clean(r.temperature_2m), "precipitation_mm_per_day": _clean(r.precipitation),
                 "humidity_pct": _clean(r.relative_humidity_2m), "wind_kmh": _clean(r.wind_speed_10m)}
                for m, r in by_month.iterrows()]

    hist_counts, hist_edges = np.histogram(temp.dropna(), bins=20)

    corr_cols = ["temperature_2m", "relative_humidity_2m", "precipitation", "wind_speed_10m", "pressure_msl", "cloud_cover"]
    corr = daily[corr_cols].corr()  # Pearson on daily values
    corr_out = {"columns": corr_cols,
                "matrix": [[_clean(corr.loc[a, b]) for b in corr_cols] for a in corr_cols]}

    # Unusual temperature days: |z| of daily-mean temperature vs the same calendar month's mean/std.
    anomalies: list[dict] = []
    dm = daily["temperature_2m"].dropna()
    if len(dm) >= 30:
        month = dm.index.month
        mean_m, std_m = dm.groupby(month).transform("mean"), dm.groupby(month).transform("std")
        z = ((dm - mean_m) / std_m.replace(0, np.nan)).dropna()
        for ts in z.abs().sort_values(ascending=False).head(8).index:
            if abs(z[ts]) >= 2.0:
                anomalies.append({"date": ts.strftime("%Y-%m-%d"), "temperature_c": _clean(dm[ts]),
                                  "month_mean_c": _clean(mean_m[ts]), "z_score": _clean(z[ts])})

    hottest, coldest = temp.idxmax(), temp.idxmin()
    wettest = daily["precipitation"].idxmax() if daily["precipitation"].notna().any() else None
    summary = {
        "hours": int(temp.notna().sum()), "days": int(len(daily)),
        "mean_temperature_c": _clean(temp.mean()), "max_temperature_c": _clean(temp.max()),
        "max_temperature_time_utc": hottest.strftime("%Y-%m-%dT%H:%MZ"), "min_temperature_c": _clean(temp.min()),
        "min_temperature_time_utc": coldest.strftime("%Y-%m-%dT%H:%MZ"),
        "total_precipitation_mm": _clean(df["precipitation"].sum()),
        "rainy_days": int((daily["precipitation"] >= 1.0).sum()),
        "wettest_day": None if wettest is None else {"date": wettest.strftime("%Y-%m-%d"), "precipitation_mm": _clean(daily.loc[wettest, "precipitation"])},
        "mean_humidity_pct": _clean(df["relative_humidity_2m"].mean()),
        "mean_wind_kmh": _clean(df["wind_speed_10m"].mean()),
    }

    def rows(frame: pd.DataFrame, fmt: str) -> list[dict]:
        return [{"date": ts.strftime(fmt), **{c: _clean(v) for c, v in r.items()}} for ts, r in frame.iterrows()]

    return {
        "available": True, "note": DATA_NOTE, "params": PARAMS, "summary": summary,
        "daily": rows(daily, "%Y-%m-%d"), "monthly": rows(monthly, "%Y-%m"),
        "seasonal": seasonal, "seasonal_years_per_month": {int(k): int(v) for k, v in n_years_per_month.items()},
        "distribution": {"parameter": "temperature_2m", "bin_edges": [_clean(e) for e in hist_edges],
                         "counts": [int(c) for c in hist_counts]},
        "correlation": corr_out, "anomalies": anomalies,
        "anomaly_method": "z-score of daily mean temperature against the same calendar month's mean and standard deviation (|z| >= 2)",
    }
