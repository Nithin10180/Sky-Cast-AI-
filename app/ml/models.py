"""Model catalogue: estimator factories and (deliberately small) hyper-parameter grids.

Sizes are chosen so the whole artifact set stays small enough for a 512 MB free host:
Random Forest uses few, shallow trees with large leaves; only one model bundle is loaded at a time.
"""
from __future__ import annotations

import itertools
from typing import Any

from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
from sklearn.linear_model import LinearRegression
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from sklearn.tree import DecisionTreeRegressor

MODEL_NAMES = ["linear_regression", "decision_tree", "random_forest", "gradient_boosting", "xgboost"]
DEFAULT_MODELS = ["linear_regression", "decision_tree", "random_forest", "gradient_boosting"]
MODEL_LABELS = {
    "linear_regression": "Linear Regression", "decision_tree": "Decision Tree", "random_forest": "Random Forest",
    "gradient_boosting": "Gradient Boosting", "xgboost": "XGBoost (optional)", "persistence": "Persistence baseline",
}

PARAM_GRIDS: dict[str, dict[str, list]] = {
    "linear_regression": {},
    "decision_tree": {"max_depth": [6, 10], "min_samples_leaf": [20, 60]},
    "random_forest": {"max_depth": [10, 14], "min_samples_leaf": [20, 50]},
    "gradient_boosting": {"max_depth": [2, 3], "learning_rate": [0.05, 0.1]},
    "xgboost": {"max_depth": [3, 5]},
}


def param_candidates(name: str, fast: bool = False) -> list[dict[str, Any]]:
    grid = PARAM_GRIDS[name]
    if not grid:
        return [{}]
    keys = list(grid)
    combos = [dict(zip(keys, vals)) for vals in itertools.product(*(grid[k] for k in keys))]
    return combos[:1] if fast else combos


def xgboost_available() -> bool:
    try:
        import xgboost  # noqa: F401
        return True
    except Exception:
        return False


def make_estimator(name: str, params: dict[str, Any] | None = None, *, seed: int = 42, fast: bool = False,
                   n_jobs: int = 1):
    p = dict(params or {})
    if name == "linear_regression":
        # Scaling is not required by OLS, but it makes coefficients comparable for the importance chart.
        return Pipeline([("scale", StandardScaler()), ("model", LinearRegression())])
    if name == "decision_tree":
        return DecisionTreeRegressor(random_state=seed, **{"max_depth": 8, "min_samples_leaf": 30, **p})
    if name == "random_forest":
        return RandomForestRegressor(
            random_state=seed, n_jobs=n_jobs,
            **{"n_estimators": 20 if fast else 40, "max_depth": 12, "min_samples_leaf": 30, "max_features": 0.5, **p})
    if name == "gradient_boosting":
        return GradientBoostingRegressor(
            random_state=seed,
            **{"n_estimators": 40 if fast else 80, "learning_rate": 0.08, "max_depth": 3, "subsample": 0.8, **p})
    if name == "xgboost":
        from xgboost import XGBRegressor  # optional dependency (requirements-ml.txt)
        return XGBRegressor(random_state=seed, n_jobs=n_jobs, tree_method="hist",
                            **{"n_estimators": 60 if fast else 150, "learning_rate": 0.08, "max_depth": 4,
                               "subsample": 0.8, "colsample_bytree": 0.8, **p})
    raise ValueError(f"Unknown model: {name}")


def set_single_thread(est) -> None:
    """Single-row live inference gains nothing from parallelism and only costs memory/CPU on a small host."""
    try:
        params = est.get_params(deep=True)
    except Exception:
        return
    for key in params:
        if key == "n_jobs" or key.endswith("__n_jobs"):
            est.set_params(**{key: 1})
