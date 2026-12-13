"""Evaluation helpers: regression metrics, time-aware splits, baselines and calibrated intervals.

Metrics are computed on ABSOLUTE temperature (deg C) so they are comparable with persistence and with
the original project's R2.  R2 on absolute temperature is high for any sensible forecaster because it
includes the large diurnal and seasonal variance, so ALWAYS read it next to MAE vs the baselines.
"""
from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd


def regression_metrics(y_true, y_pred) -> dict[str, Any]:
    y_true, y_pred = np.asarray(y_true, dtype=float), np.asarray(y_pred, dtype=float)
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    y_true, y_pred = y_true[mask], y_pred[mask]
    n = int(len(y_true))
    if n == 0:
        return {"n": 0, "mae": None, "mse": None, "rmse": None, "r2": None}
    err = y_pred - y_true
    mse = float(np.mean(err ** 2))
    ss_tot = float(np.sum((y_true - y_true.mean()) ** 2))
    r2 = None if ss_tot == 0 else float(1.0 - np.sum(err ** 2) / ss_tot)
    return {"n": n, "mae": float(np.mean(np.abs(err))), "mse": mse, "rmse": float(np.sqrt(mse)), "r2": r2}


def split_boundaries(index: pd.DatetimeIndex, *, val_frac: float = 0.15, test_frac: float = 0.15) -> tuple[pd.Timestamp, pd.Timestamp]:
    """(validation_start, test_start) as quantiles of the timestamps (robust to gaps in the data)."""
    if not (0 < val_frac < 0.5 and 0 < test_frac < 0.5 and val_frac + test_frac < 0.8):
        raise ValueError("Invalid split fractions.")
    n = len(index)
    if n < 200:
        raise ValueError("Not enough rows to split.")
    return index[int(n * (1 - val_frac - test_frac))], index[int(n * (1 - test_frac))]


def chronological_split(index: pd.DatetimeIndex, horizon: int, *, val_frac: float = 0.15, test_frac: float = 0.15,
                        embargo_hours: int = 24) -> dict[str, np.ndarray]:
    """Boolean masks for train / validation / test, time-based and PURGED for future-shifted targets.

    A row at issue time t has its target at t+h. To stop target information crossing a split boundary:
      train      : t + h  <  validation_start - embargo
      validation : validation_start <= t  and  t + h  <  test_start - embargo
      test       : t >= test_start
    so no training target lies at or after any validation issue time, and likewise for validation vs test.
    """
    val_start, test_start = split_boundaries(index, val_frac=val_frac, test_frac=test_frac)
    target_time = index + pd.Timedelta(hours=horizon)
    emb = pd.Timedelta(hours=embargo_hours)
    return {
        "train": np.asarray(target_time < val_start - emb),
        "validation": np.asarray((index >= val_start) & (target_time < test_start - emb)),
        "test": np.asarray(index >= test_start),
    }


def residual_interval(residuals, level: float = 0.8) -> dict[str, float]:
    """Empirical (split-conformal-style) interval offsets from held-out residuals (actual - predicted)."""
    r = np.asarray(residuals, dtype=float)
    r = r[np.isfinite(r)]
    alpha = (1.0 - level) / 2.0
    return {"level": level, "lower_offset": float(np.quantile(r, alpha)), "upper_offset": float(np.quantile(r, 1 - alpha)),
            "n_calibration": int(len(r))}


def interval_coverage(y_true, y_pred, lower_offset: float, upper_offset: float) -> float | None:
    y_true, y_pred = np.asarray(y_true, dtype=float), np.asarray(y_pred, dtype=float)
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    if not mask.any():
        return None
    inside = (y_true[mask] >= y_pred[mask] + lower_offset) & (y_true[mask] <= y_pred[mask] + upper_offset)
    return float(inside.mean())


def residual_histogram(residuals, bins: int = 24) -> dict[str, list]:
    r = np.asarray(residuals, dtype=float)
    r = r[np.isfinite(r)]
    counts, edges = np.histogram(r, bins=bins)
    return {"bin_edges": [round(float(e), 3) for e in edges], "counts": [int(c) for c in counts]}


def feature_importance(estimator, feature_names: list[str], top: int = 15) -> dict[str, Any]:
    """Relative importance of features. Trees: impurity importance. Linear: |standardised coefficient|."""
    model = estimator
    kind = "impurity-based importance (sums to 1)"
    if hasattr(estimator, "named_steps"):
        model = estimator.named_steps.get("model", list(estimator.named_steps.values())[-1])
    if hasattr(model, "feature_importances_"):
        imp = np.asarray(model.feature_importances_, dtype=float)
    elif hasattr(model, "coef_"):
        imp = np.abs(np.ravel(model.coef_))
        s = imp.sum()
        imp = imp / s if s > 0 else imp
        kind = "relative |standardised coefficient| (sums to 1)"
    else:
        return {"kind": "unavailable", "items": []}
    order = np.argsort(imp)[::-1][:top]
    return {"kind": kind, "items": [{"feature": feature_names[i], "importance": round(float(imp[i]), 5)} for i in order]}


def skill_vs_baseline(model_mae: float | None, baseline_mae: float | None) -> float | None:
    """Percent MAE reduction vs a baseline (positive = better than baseline)."""
    if model_mae is None or not baseline_mae:
        return None
    return round(100.0 * (1.0 - model_mae / baseline_mae), 2)
