"""Offline training: direct multi-horizon temperature forecasting, one model per (city, model, horizon).

Run locally (never on the free host):   python scripts/train_models.py --cities all-ml

Method (all choices are enforced in code and covered by tests):
  * target      : delta = T(t+h) - T(t); forecast = T(t) + predicted delta        (residual to persistence)
  * features    : app/ml/feature_engineering.py (only information available at issue time t)
  * splits      : chronological 70 / 15 / 15 with purge + 24 h embargo (evaluate.chronological_split)
  * tuning      : small grid, selected on the VALIDATION split only
  * robustness  : walk-forward CV (TimeSeriesSplit with a purge gap) on train+validation, reported as MAE mean/std
  * intervals   : empirical 10-90 % residual quantiles from the validation split; coverage re-measured on test
  * final model : fitted on the train split only (so validation stays an honest calibration set);
                  --refit-full refits on train+validation for deployment (test metrics then describe the
                  train-only model and the metadata says so)
  * test split  : touched once, after all choices are made
  * baselines   : persistence and diurnal persistence, evaluated on the identical test rows
"""
from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.model_selection import TimeSeriesSplit

from ..cities import City, get_cities
from ..config import get_settings
from . import evaluate as ev
from .feature_engineering import (FEATURE_COLUMNS, HORIZONS, RAW_COLUMNS, build_features, diurnal_persistence,
                                  make_targets)
from .models import DEFAULT_MODELS, MODEL_NAMES, make_estimator, param_candidates, set_single_thread, xgboost_available
from .preprocessing import regularize_hourly, validate_dataset

SCHEMA_VERSION = 1
SAMPLE_POINTS = 168  # last week of the test period, kept for the interactive actual-vs-predicted chart


def load_dataset(path: Path) -> pd.DataFrame:
    if path.suffix == ".parquet":
        df = pd.read_parquet(path)
    else:
        df = pd.read_csv(path, parse_dates=["time_utc"], index_col="time_utc")
    df.index = pd.DatetimeIndex(df.index)
    return df


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def _round(d: dict[str, Any], nd: int = 4) -> dict[str, Any]:
    return {k: (round(v, nd) if isinstance(v, float) else v) for k, v in d.items()}


def _prepare_frame(raw: pd.DataFrame, horizon: int) -> pd.DataFrame:
    feats = build_features(raw)
    tg = make_targets(raw, horizon)
    frame = feats.join(tg[["target_temp", "target_delta"]])
    frame["diurnal_baseline"] = diurnal_persistence(raw, horizon)
    return frame.dropna(subset=FEATURE_COLUMNS + ["target_temp", "target_delta"])


def _walk_forward_cv(name: str, params: dict, X: pd.DataFrame, y: pd.Series, cur: pd.Series, target: pd.Series,
                     horizon: int, folds: int, embargo: int, seed: int, fast: bool, n_jobs: int) -> dict[str, Any] | None:
    if folds < 2 or len(X) < folds * 500:
        return None
    maes = []
    for tr, te in TimeSeriesSplit(n_splits=folds, gap=horizon + embargo).split(X):
        est = make_estimator(name, params, seed=seed, fast=fast, n_jobs=n_jobs)
        est.fit(X.iloc[tr], y.iloc[tr])
        pred = cur.iloc[te].to_numpy() + est.predict(X.iloc[te])
        maes.append(ev.regression_metrics(target.iloc[te], pred)["mae"])
    return {"folds": folds, "mae_mean": round(float(np.mean(maes)), 4), "mae_std": round(float(np.std(maes)), 4),
            "mae_per_fold": [round(float(m), 4) for m in maes]}


def train_city(raw: pd.DataFrame, city: City, *, models: list[str], horizons: list[int], seed: int = 42,
               fast: bool = False, cv_folds: int = 3, val_frac: float = 0.15, test_frac: float = 0.15,
               embargo_hours: int = 24, interval_level: float = 0.8, refit_full: bool = False, n_jobs: int = -1,
               log=print) -> dict[str, Any]:
    """Train and evaluate every requested model for one city. Returns metadata, fitted bundles and chart samples."""
    raw, reg_report = regularize_hourly(raw[RAW_COLUMNS])
    data_report = validate_dataset(raw, city.slug)
    trained_at = datetime.now(timezone.utc)
    bundles: dict[str, dict[int, Any]] = {m: {} for m in models}
    model_meta: dict[str, Any] = {m: {"horizons": {}, "params": {}} for m in models}
    baselines: dict[str, Any] = {}
    samples: dict[str, Any] = {}
    split_info: dict[str, Any] = {}

    for h in horizons:
        frame = _prepare_frame(raw, h)
        masks = ev.chronological_split(frame.index, h, val_frac=val_frac, test_frac=test_frac, embargo_hours=embargo_hours)
        tr, va, te = masks["train"], masks["validation"], masks["test"]
        if tr.sum() < 1000 or va.sum() < 200 or te.sum() < 200:
            raise ValueError(f"{city.slug} h={h}: too little data per split (train={tr.sum()}, val={va.sum()}, test={te.sum()}).")
        X, y = frame[FEATURE_COLUMNS], frame["target_delta"]
        cur, target = frame["temperature_2m"], frame["target_temp"]
        if h == horizons[0]:
            split_info = {
                "embargo_hours": embargo_hours, "val_frac": val_frac, "test_frac": test_frac,
                "validation_start": str(frame.index[va][0]), "test_start": str(frame.index[te][0]),
                "train": {"start": str(frame.index[tr][0]), "end": str(frame.index[tr][-1]), "n": int(tr.sum())},
                "validation": {"start": str(frame.index[va][0]), "end": str(frame.index[va][-1]), "n": int(va.sum())},
                "test": {"start": str(frame.index[te][0]), "end": str(frame.index[te][-1]), "n": int(te.sum())},
                "note": "n and end dates shown for the first horizon; later horizons lose a few more rows to purging.",
            }
        baselines[str(h)] = {
            "persistence": _round(ev.regression_metrics(target[te], cur[te])),
            "diurnal_persistence": _round(ev.regression_metrics(target[te], frame["diurnal_baseline"][te])),
        }
        base_mae = baselines[str(h)]["persistence"]["mae"]

        for name in models:
            t0 = time.time()
            best: tuple[float, dict, Any] | None = None
            for params in param_candidates(name, fast):
                est = make_estimator(name, params, seed=seed, fast=fast, n_jobs=n_jobs)
                est.fit(X[tr], y[tr])
                val_mae = ev.regression_metrics(target[va], cur[va].to_numpy() + est.predict(X[va]))["mae"]
                if best is None or val_mae < best[0]:
                    best = (val_mae, params, est)
            assert best is not None
            val_mae, params, est = best

            val_pred = cur[va].to_numpy() + est.predict(X[va])
            interval = ev.residual_interval(target[va].to_numpy() - val_pred, interval_level)
            test_pred = cur[te].to_numpy() + est.predict(X[te])  # test touched once, after all choices
            test_m = ev.regression_metrics(target[te], test_pred)
            coverage = ev.interval_coverage(target[te], test_pred, interval["lower_offset"], interval["upper_offset"])
            cv = _walk_forward_cv(name, params, X[tr | va], y[tr | va], cur[tr | va], target[tr | va], h, cv_folds,
                                  embargo_hours, seed, fast, n_jobs)
            importance = ev.feature_importance(est, FEATURE_COLUMNS)
            hist = ev.residual_histogram(target[te].to_numpy() - test_pred)

            final = est
            if refit_full:
                final = make_estimator(name, params, seed=seed, fast=fast, n_jobs=n_jobs)
                final.fit(X[tr | va], y[tr | va])
            set_single_thread(final)
            bundles[name][h] = final

            model_meta[name]["params"][str(h)] = params
            model_meta[name]["horizons"][str(h)] = {
                "metrics": {"validation": _round(ev.regression_metrics(target[va], val_pred)), "test": _round(test_m)},
                "skill_vs_persistence_mae_pct": ev.skill_vs_baseline(test_m["mae"], base_mae),
                "skill_vs_diurnal_persistence_mae_pct": ev.skill_vs_baseline(test_m["mae"], baselines[str(h)]["diurnal_persistence"]["mae"]),
                "walk_forward_cv": cv,
                "interval": {**_round(interval), "method": "empirical residual quantiles on the held-out validation split",
                             "empirical_test_coverage": None if coverage is None else round(coverage, 4)},
                "feature_importance": importance, "residual_histogram": hist, "deployed_model_fit": "train+validation" if refit_full else "train",
                "fit_seconds": round(time.time() - t0, 1),
            }
            tail = slice(-SAMPLE_POINTS, None)
            samples.setdefault(name, {})[str(h)] = {
                "time_utc": [t.strftime("%Y-%m-%dT%H:%M") for t in (frame.index[te] + pd.Timedelta(hours=h))[tail]],
                "actual": [round(float(v), 2) for v in target[te].to_numpy()[tail]],
                "predicted": [round(float(v), 2) for v in test_pred[tail]],
                "persistence": [round(float(v), 2) for v in cur[te].to_numpy()[tail]],
            }
            log(f"    {city.slug:<11} h={h:<2} {name:<18} test MAE {test_m['mae']:.3f} C  (persistence {base_mae:.3f})  "
                f"skill {model_meta[name]['horizons'][str(h)]['skill_vs_persistence_mae_pct']:+.1f}%  [{time.time() - t0:.0f}s]")

    version = f"v{SCHEMA_VERSION}-{trained_at.strftime('%Y%m%d-%H%M%S')}"
    metadata = {
        "schema_version": SCHEMA_VERSION, "model_version": version, "trained_at": trained_at.isoformat(timespec="seconds"),
        "city": city.to_dict(), "features": FEATURE_COLUMNS, "horizons": horizons, "seed": seed, "fast_mode": fast,
        "target": "T(t+h) - T(t); forecast = T(t) + predicted delta",
        "data": {"source": "Open-Meteo Historical Weather API: ERA5 reanalysis (not station observations)",
                 "start": str(raw.index.min()), "end": str(raw.index.max()), "rows": int(len(raw)),
                 "regularize_report": reg_report, "validation_report": data_report},
        "splits": split_info, "baselines": baselines, "models": model_meta,
        "metric_definitions": "MAE/MSE/RMSE/R2 on absolute temperature in deg C over the test split, forecasts issued every hour.",
        "known_limitations": [
            "Trained on ERA5 reanalysis; live inputs come from the Open-Meteo forecast API (best-match models), so a small distribution shift exists.",
            "With ~2 years of data each season is seen only once or twice; the test split covers only the most recent months.",
            "Single-city models; they must not be used for other locations.",
        ],
    }
    return {"metadata": metadata, "bundles": bundles, "samples": samples}


def save_city_artifacts(artifacts_dir: Path, slug: str, result: dict[str, Any]) -> None:
    """Write joblib bundles + metadata + samples and update artifacts/manifest.json (SHA-256 of every file)."""
    d = artifacts_dir / slug
    d.mkdir(parents=True, exist_ok=True)
    files: dict[str, str] = {}
    for name, per_h in result["bundles"].items():
        path = d / f"{name}.joblib"
        joblib.dump({"schema_version": SCHEMA_VERSION, "city": slug, "model": name, "features": FEATURE_COLUMNS,
                     "estimators": per_h}, path, compress=3)
        files[path.name] = _sha256(path)
        result["metadata"]["models"][name]["artifact"] = {"file": path.name, "size_bytes": path.stat().st_size}
    (d / "metadata.json").write_text(json.dumps(result["metadata"], indent=1), encoding="utf-8")
    (d / "samples.json").write_text(json.dumps(result["samples"]), encoding="utf-8")
    files["metadata.json"], files["samples.json"] = _sha256(d / "metadata.json"), _sha256(d / "samples.json")

    manifest_path = artifacts_dir / "manifest.json"
    manifest = json.loads(manifest_path.read_text()) if manifest_path.exists() else {"schema_version": SCHEMA_VERSION, "cities": {}}
    manifest["generated_at"] = datetime.now(timezone.utc).isoformat(timespec="seconds")
    manifest["cities"][slug] = {"model_version": result["metadata"]["model_version"], "files": files}
    manifest_path.write_text(json.dumps(manifest, indent=1), encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    s = get_settings()
    ap = argparse.ArgumentParser(description="Train offline temperature-forecast models (run on your own computer).")
    ap.add_argument("--cities", nargs="+", default=["all-ml"])
    ap.add_argument("--models", nargs="+", default=DEFAULT_MODELS, choices=MODEL_NAMES)
    ap.add_argument("--horizons", nargs="+", type=int, default=list(HORIZONS))
    ap.add_argument("--data-dir", type=Path, default=s.data_dir / "raw")
    ap.add_argument("--artifacts-dir", type=Path, default=s.artifacts_dir)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--cv-folds", type=int, default=3, help="walk-forward folds (0 or 1 to skip)")
    ap.add_argument("--fast", action="store_true", help="smaller grids/forests for a quick smoke run")
    ap.add_argument("--refit-full", action="store_true", help="refit the chosen params on train+validation for deployment")
    ap.add_argument("--n-jobs", type=int, default=-1, help="CPU cores for forest training (-1 = all)")
    args = ap.parse_args(argv)

    if "xgboost" in args.models and not xgboost_available():
        print("xgboost is not installed (pip install -r requirements-ml.txt); skipping it.", file=sys.stderr)
        args.models = [m for m in args.models if m != "xgboost"]
    cities = get_cities()
    slugs = [c.slug for c in cities.values() if c.ml_enabled] if args.cities == ["all-ml"] else args.cities
    unknown = [x for x in slugs if x not in cities]
    if unknown:
        print(f"Unknown city slug(s): {unknown}", file=sys.stderr)
        return 2
    failures = 0
    for slug in slugs:
        csv, pq = args.data_dir / f"{slug}.csv", args.data_dir / f"{slug}.parquet"
        path = csv if csv.exists() else pq if pq.exists() else None
        if path is None:
            print(f"[{slug}] no data file in {args.data_dir}. Run scripts/download_data.py first.", file=sys.stderr)
            failures += 1
            continue
        print(f"[{slug}] training from {path.name}")
        try:
            result = train_city(load_dataset(path), cities[slug], models=args.models, horizons=sorted(args.horizons),
                                seed=args.seed, fast=args.fast, cv_folds=args.cv_folds, refit_full=args.refit_full,
                                n_jobs=args.n_jobs)
            save_city_artifacts(args.artifacts_dir, slug, result)
            print(f"[{slug}] saved artifacts -> {args.artifacts_dir / slug}")
        except Exception as exc:
            failures += 1
            print(f"[{slug}] FAILED: {exc}", file=sys.stderr)
    return 1 if failures else 0


if __name__ == "__main__":
    raise SystemExit(main())
