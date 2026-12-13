"""Live ML prediction orchestration + prediction tracking / verification.

Flow for /api/predict:
  selected place -> supported & trained? -> ONE forecast-API call (past 8 days + now) -> latest complete hour
  -> feature row (training code path) -> load model (SHA-verified, memory-bounded) -> delta per horizon
  -> forecast = T(issue) + delta, with validated interval offsets and the model's measured test error.
"""
from __future__ import annotations

import logging
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from typing import Any

import numpy as np
import pandas as pd
from sqlalchemy import func, select

from .. import database as db
from ..cities import City, get_cities, match_city
from ..config import get_settings
from ..errors import BadRequestError, InsufficientDataError, MLUnavailableError, UpstreamError
from ..ml.feature_engineering import RAW_COLUMNS
from ..ml.inference import ModelRegistry, build_live_row
from ..ml.models import MODEL_LABELS, MODEL_NAMES
from . import weather_service as ws

log = logging.getLogger("skycast.predict")
_registry: ModelRegistry | None = None


def registry() -> ModelRegistry:
    global _registry
    if _registry is None:
        s = get_settings()
        _registry = ModelRegistry(s.artifacts_dir, s.model_cache_size, known_slugs=set(get_cities()))
    return _registry


def reset_registry() -> None:
    global _registry
    _registry = None


def _iso_utc(dt: datetime) -> str:
    return dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def utc_offset_s(tz_name: str, at_utc: datetime) -> int:
    """UTC offset (seconds) of an IANA zone at a UTC instant; DST-aware. 0 if the zone database lacks the name."""
    try:
        local = at_utc.replace(tzinfo=timezone.utc).astimezone(ZoneInfo(tz_name))
    except (ZoneInfoNotFoundError, ValueError):
        return 0
    return int(local.utcoffset().total_seconds())


def _local_iso(dt_utc: datetime, offset_s: int) -> str:
    return (dt_utc + timedelta(seconds=int(offset_s))).strftime("%Y-%m-%dT%H:%M")


def support_status(lat: float, lon: float) -> dict[str, Any]:
    """Is ML forecasting offered for this coordinate? Never extrapolates beyond a trained city's neighbourhood."""
    s = get_settings()
    base = {"ml_enabled": s.enable_ml}
    if not s.enable_ml:
        return {**base, "supported": False, "reason": "ML forecasting is switched off on this server (ENABLE_ML=false).", "code": "ml_disabled"}
    cities = get_cities()
    city = match_city(lat, lon, cities, s.ml_match_radius_km, ml_only=False)
    if city is None:
        return {**base, "supported": False, "city": None,
                "reason": "ML forecasting is only available for the trained cities. This location is outside their coverage; "
                          "live weather and the provider forecast still work."}
    if not city.ml_enabled:
        return {**base, "supported": False, "city": city.to_dict(),
                "reason": f"{city.name} is configured but not enabled for ML forecasting."}
    meta = registry().metadata(city.slug)
    if meta is None:
        return {**base, "supported": False, "city": city.to_dict(), "reason": "ML model not trained.", "code": "model_not_trained"}
    return {**base, "supported": True, "city": city.to_dict(), "models": list(meta["models"]), "horizons": meta["horizons"],
            "model_version": meta["model_version"]}


async def predict(lat: float, lon: float, models: list[str], horizons: list[int] | None, *, track: bool = True) -> dict[str, Any]:
    s = get_settings()
    sup = support_status(lat, lon)
    if not sup["supported"]:
        raise MLUnavailableError(sup["reason"], code=sup.get("code", "ml_unsupported_location"),
                                 details={"city": sup.get("city")})
    city = City(**sup["city"])
    meta = registry().metadata(city.slug)
    assert meta is not None
    for m in models:
        if m not in MODEL_NAMES:
            raise BadRequestError(f"Unknown model '{m}'.", code="unknown_model", details={"models": MODEL_NAMES})
        if m not in meta["models"]:
            raise MLUnavailableError(f"{MODEL_LABELS.get(m, m)} is not trained for {city.name}.", code="model_not_trained")
    horizons = sorted(set(horizons or meta["horizons"]))
    bad = [h for h in horizons if h not in meta["horizons"]]
    if bad:
        raise BadRequestError(f"Unsupported horizon(s) {bad}.", code="invalid_horizon", details={"supported": meta["horizons"]})

    # Inputs come from a dedicated UTC-hourly history request (timezone=GMT): exactly the grid the models were
    # trained on (ERA5 downloaded with timezone=GMT). Reusing the local-time dashboard bundle would put hours on
    # :30 UTC for India and shift the cyclical hour features. City canonical coordinates match the training point.
    hist, wmeta = await ws.get_ml_history(city.latitude, city.longitude)
    now_utc = pd.Timestamp(datetime.now(timezone.utc).replace(tzinfo=None)).floor("h")
    row, issue_time = build_live_row(hist, now_utc, max_age_hours=s.ml_max_input_age_hours)
    t_issue = float(row.iloc[0]["temperature_2m"])
    generated = datetime.now(timezone.utc).replace(tzinfo=None, microsecond=0)
    offset = utc_offset_s(city.timezone, issue_time.to_pydatetime())
    provider_temp = hist["temperature_2m"]
    results: list[dict[str, Any]] = []
    for model in models:
        deltas = registry().predict_deltas(city.slug, model, row, horizons)
        for h in horizons:
            hm = meta["models"][model]["horizons"][str(h)]
            interval = hm["interval"]
            pred = t_issue + deltas[h]
            target_utc = issue_time.to_pydatetime() + timedelta(hours=h)
            target_local = _local_iso(target_utc, utc_offset_s(city.timezone, target_utc))
            pv = provider_temp.get(pd.Timestamp(target_utc))
            provider = None if pv is None or pd.isna(pv) else float(pv)
            results.append({
                "model": model, "model_label": MODEL_LABELS[model], "horizon_h": h,
                "predicted_temp_c": round(pred, 2),
                "interval": {"level": interval["level"], "lower_c": round(pred + interval["lower_offset"], 2),
                             "upper_c": round(pred + interval["upper_offset"], 2),
                             "method": interval["method"], "empirical_test_coverage": interval["empirical_test_coverage"]},
                "target_time_utc": _iso_utc(target_utc), "target_time_local": target_local,
                "provider_forecast_temp_c": provider,
                "model_version": meta["model_version"],
                "evaluation": {"split": "chronological test set", "mae_c": hm["metrics"]["test"]["mae"],
                               "rmse_c": hm["metrics"]["test"]["rmse"], "r2": hm["metrics"]["test"]["r2"],
                               "persistence_mae_c": meta["baselines"][str(h)]["persistence"]["mae"],
                               "skill_vs_persistence_mae_pct": hm["skill_vs_persistence_mae_pct"]},
            })

    tracking = {"state": "disabled"}
    if track and s.enable_tracking:
        tracking = _store(city, results, issue_time.to_pydatetime(), generated)
    return {
        "city": city.to_dict(), "issued_from": {"input_time_utc": _iso_utc(issue_time.to_pydatetime()),
                                                  "input_time_local": _local_iso(issue_time.to_pydatetime(), offset),
                                                  "temperature_c": round(t_issue, 2)},
        "generated_at": _iso_utc(generated), "utc_offset_seconds": offset, "predictions": results, "tracking": tracking,
        "notes": ["Predictions come from the SkyCast ML models trained offline on ERA5 reanalysis for this city.",
                  "The interval is an empirical validation-residual range, not a guarantee.",
                  "Provider forecast values are shown for comparison only and are not ML output."],
        "meta": ws._meta(wmeta, _local_iso(issue_time.to_pydatetime(), offset)),
    }


# ---------------------------------------------------------------------------
# Tracking and verification
# ---------------------------------------------------------------------------
def _store(city: City, results: list[dict], issue_time: datetime, generated: datetime) -> dict:
    if db.status["state"] != "ok":
        return {"state": "unavailable", "storage": db.storage_info()}
    stored = 0
    try:
        with db.session() as sess:
            for r in results:
                exists = sess.scalar(select(db.Prediction.id).where(
                    db.Prediction.city == city.slug, db.Prediction.model == r["model"],
                    db.Prediction.horizon_h == r["horizon_h"], db.Prediction.input_time == issue_time))
                if exists:
                    continue  # same issue hour already stored: no duplicates from repeated clicks
                sess.add(db.Prediction(
                    city=city.slug, model=r["model"], model_version=r["model_version"], horizon_h=r["horizon_h"],
                    generated_at=generated, input_time=issue_time,
                    target_time=datetime.strptime(r["target_time_utc"], "%Y-%m-%dT%H:%M:%SZ"),
                    predicted_temp_c=r["predicted_temp_c"], provider_temp_c=r["provider_forecast_temp_c"]))
                stored += 1
            sess.commit()
        return {"state": "ok", "stored_new": stored, "storage": db.storage_info()}
    except Exception as exc:  # noqa: BLE001
        log.warning("could not store predictions (%s)", type(exc).__name__)
        return {"state": "error", "storage": db.storage_info()}


async def reconcile(max_cities: int = 10) -> dict[str, Any]:
    """Verify pending predictions whose target time now has ERA5 reference data (on-demand; no background worker).

    Reference = ERA5 reanalysis temperature at the target hour, fetched from the archive API. ERA5 lags real time by
    ~5 days, so predictions become 'verified' roughly 5-6 days after their target time. Labelled accordingly everywhere.
    """
    s = get_settings()
    if db.status["state"] != "ok":
        return {"state": "unavailable", "verified": 0, "pending": 0, "storage": db.storage_info()}
    cutoff = datetime.now(timezone.utc).replace(tzinfo=None) - timedelta(days=s.archive_delay_days)
    verified = skipped = 0
    errors: list[str] = []
    with db.session() as sess:
        pending = sess.scalars(select(db.Prediction).where(db.Prediction.status == "pending",
                                                            db.Prediction.target_time <= cutoff)).all()
        by_city: dict[str, list[db.Prediction]] = {}
        for p in pending:
            by_city.setdefault(p.city, []).append(p)
        cities = get_cities()
        for slug, rows in list(by_city.items())[:max_cities]:
            city = cities.get(slug)
            if city is None:
                continue
            start, end = min(r.target_time for r in rows).date(), max(r.target_time for r in rows).date()
            try:
                df, _ = await ws.get_historical(city.latitude, city.longitude, start, min(end, cutoff.date()))
            except (UpstreamError, BadRequestError) as exc:
                errors.append(f"{slug}: {exc.message}")
                continue
            temp = df["temperature_2m"]
            for r in rows:
                ref = temp.get(pd.Timestamp(r.target_time).floor("h"))
                if ref is None or pd.isna(ref):
                    skipped += 1
                    continue
                r.reference_temp_c = float(ref)
                r.reference_source = "ERA5 reanalysis via Open-Meteo archive (not a station observation)"
                r.abs_error_c = abs(r.predicted_temp_c - r.reference_temp_c)
                if r.provider_temp_c is not None:
                    r.provider_abs_error_c = abs(r.provider_temp_c - r.reference_temp_c)
                r.status, r.verified_at = "verified", datetime.now(timezone.utc).replace(tzinfo=None)
                verified += 1
        sess.commit()
        remaining = sess.scalar(select(func.count()).select_from(db.Prediction).where(db.Prediction.status == "pending"))
    return {"state": "ok", "verified": verified, "skipped_no_reference": skipped, "pending": int(remaining or 0),
            "errors": errors, "reference_note": "Reference values are ERA5 reanalysis, available ~5 days after the target time."}


def _iso(dt: datetime | None) -> str | None:
    return None if dt is None else dt.strftime("%Y-%m-%dT%H:%M:%SZ")


def history(city: str | None = None, model: str | None = None, horizon: int | None = None,
            status_filter: str | None = None, limit: int = 100) -> dict[str, Any]:
    if db.status["state"] != "ok":
        return {"available": False, "storage": db.storage_info(), "items": [], "summary": None}
    limit = max(1, min(limit, 500))
    with db.session() as sess:
        q = select(db.Prediction)
        conds = []
        if city:
            conds.append(db.Prediction.city == city)
        if model:
            conds.append(db.Prediction.model == model)
        if horizon:
            conds.append(db.Prediction.horizon_h == horizon)
        if status_filter in ("pending", "verified"):
            conds.append(db.Prediction.status == status_filter)
        if conds:
            q = q.where(*conds)
        rows = sess.scalars(q.order_by(db.Prediction.generated_at.desc(), db.Prediction.id.desc()).limit(limit)).all()
        all_verified = sess.scalars(select(db.Prediction).where(db.Prediction.status == "verified", *conds)).all()
        pending_n = sess.scalar(select(func.count()).select_from(db.Prediction).where(db.Prediction.status == "pending", *conds))
    items = [{
        "id": r.id, "city": r.city, "model": r.model, "model_label": MODEL_LABELS.get(r.model, r.model),
        "model_version": r.model_version, "horizon_h": r.horizon_h, "generated_at": _iso(r.generated_at),
        "target_time": _iso(r.target_time), "predicted_temp_c": r.predicted_temp_c, "provider_temp_c": r.provider_temp_c,
        "reference_temp_c": r.reference_temp_c, "reference_source": r.reference_source, "abs_error_c": r.abs_error_c,
        "provider_abs_error_c": r.provider_abs_error_c, "status": r.status,
    } for r in rows]
    return {"available": True, "storage": db.storage_info(), "items": items, "summary": _summarise(all_verified, pending_n or 0)}


def _summarise(verified: list, pending: int) -> dict[str, Any]:
    out: dict[str, Any] = {"verified": len(verified), "pending": int(pending), "mae_c": None, "rmse_c": None,
                           "provider_mae_c": None, "best_model": None, "by_city": [], "by_horizon": [], "by_model": [],
                           "reference_note": "Verified against ERA5 reanalysis, not station observations."}
    if not verified:
        return out
    err = np.array([r.abs_error_c for r in verified], dtype=float)
    out["mae_c"], out["rmse_c"] = round(float(err.mean()), 3), round(float(np.sqrt((err ** 2).mean())), 3)
    perr = [r.provider_abs_error_c for r in verified if r.provider_abs_error_c is not None]
    out["provider_mae_c"] = round(float(np.mean(perr)), 3) if perr else None

    def group(keyfn) -> list[dict]:
        buckets: dict[Any, list[float]] = {}
        for r in verified:
            buckets.setdefault(keyfn(r), []).append(r.abs_error_c)
        return [{"key": k, "n": len(v), "mae_c": round(float(np.mean(v)), 3),
                 "rmse_c": round(float(np.sqrt(np.mean(np.square(v)))), 3)} for k, v in sorted(buckets.items(), key=lambda kv: str(kv[0]))]

    out["by_city"], out["by_horizon"], out["by_model"] = group(lambda r: r.city), group(lambda r: r.horizon_h), group(lambda r: r.model)
    ranked = [m for m in out["by_model"] if m["n"] >= 1]
    out["best_model"] = min(ranked, key=lambda m: m["mae_c"])["key"] if ranked else None
    return out
