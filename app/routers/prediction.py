"""ML endpoints: supported cities, model catalogue + metrics, live prediction, comparison, tracking history."""
from __future__ import annotations

import asyncio
import hmac
import logging

from fastapi import APIRouter, Depends, Header, Query

from ..cities import get_cities
from ..config import get_settings
from ..errors import AppError, BadRequestError, MLUnavailableError, NotFoundError
from ..ml.model_info import MODEL_INFO
from ..ml.models import MODEL_LABELS, MODEL_NAMES, xgboost_available
from ..ratelimit import limit_general, limit_predict
from ..schemas import CompareRequest, ErrorResponse, PredictRequest
from ..services import air_quality_service as aq
from ..services import prediction_service as ps
from ..services import weather_service as ws

log = logging.getLogger("skycast.api.ml")
router = APIRouter(prefix="/api", tags=["machine learning"], dependencies=[Depends(limit_general)],
                   responses={409: {"model": ErrorResponse}, 422: {"model": ErrorResponse}, 502: {"model": ErrorResponse}})


@router.get("/cities/supported", summary="Configured cities and whether trained ML models exist for them")
async def supported_cities() -> dict:
    s = get_settings()
    trained = ps.registry().available_cities() if s.enable_ml else {}
    out = []
    for c in get_cities().values():
        t = trained.get(c.slug)
        out.append({**c.to_dict(), "ml_trained": t is not None, "ml_models": t["models"] if t else [],
                    "ml_horizons": t["horizons"] if t else [], "model_version": t["model_version"] if t else None})
    return {"ml_enabled": s.enable_ml, "match_radius_km": s.ml_match_radius_km, "cities": out,
            "note": "ML forecasts are only offered for trained cities (and locations within the match radius). "
                    "Live weather works for any location."}


@router.get("/predict/support", summary="Is ML forecasting available for these coordinates?")
async def predict_support(lat: float = Query(..., ge=-90, le=90, allow_inf_nan=False),
                          lon: float = Query(..., ge=-180, le=180, allow_inf_nan=False)) -> dict:
    return ps.support_status(lat, lon)


@router.get("/models", summary="Model catalogue with plain-language explanations")
async def models() -> dict:
    s = get_settings()
    trained = ps.registry().available_cities() if s.enable_ml else {}
    items = []
    for name in ["persistence", *MODEL_NAMES]:
        info = MODEL_INFO[name]
        enabled = name != "xgboost" or (s.enable_xgboost and xgboost_available())
        items.append({"id": name, **info, "optional": name == "xgboost",
                      "trained_in_cities": [slug for slug, t in trained.items() if name in t["models"]],
                      "available": name == "persistence" or enabled})
    return {"models": items, "feature_flags": {"xgboost": s.enable_xgboost}}


@router.get("/models/metrics", summary="Measured evaluation metrics from the offline training run",
            responses={404: {"model": ErrorResponse}})
async def metrics(city: str | None = Query(None, max_length=41), include_samples: bool = False) -> dict:
    reg = ps.registry()
    if not get_settings().enable_ml:
        raise MLUnavailableError("ML forecasting is switched off on this server.", code="ml_disabled")
    available = reg.available_cities()
    if city is None:
        rows = []
        city_rows_total = 0
        horizons_seen: set[int] = set()
        for slug in available:
            meta = reg.metadata(slug)
            if not meta:
                continue
            city_rows_total += int((meta.get("data") or {}).get("rows") or 0)
            for model, mm in meta["models"].items():
                for h, hm in mm["horizons"].items():
                    h_int = int(h)
                    horizons_seen.add(h_int)
                    t = hm["metrics"]["test"]
                    v = hm["metrics"].get("validation") or {}
                    rows.append({"city": slug, "model": model, "model_label": MODEL_LABELS[model], "horizon_h": h_int,
                                 "val_mae": v.get("mae"), "mae": t["mae"], "rmse": t["rmse"], "mse": t["mse"], "r2": t["r2"],
                                 "n_test": t["n"], "n_val": v.get("n"),
                                 "persistence_mae": meta["baselines"][h]["persistence"]["mae"],
                                 "skill_vs_persistence_pct": hm["skill_vs_persistence_mae_pct"]})
        return {"trained": bool(rows), "rows": rows, "model_versions": {k: v["model_version"] for k, v in available.items()},
                "summary": {"trained_models_count": len(rows), "supported_cities_count": len(available) if rows else 0,
                            "historical_training_records": city_rows_total, "horizons": sorted(horizons_seen)},
                "message": None if rows else "ML model not trained. Run scripts/train_models.py locally and ship artifacts/."}
    cities = get_cities()
    if city not in cities:
        raise NotFoundError("Unknown city.", code="unknown_city")
    meta = reg.metadata(city)
    if meta is None:
        raise MLUnavailableError("ML model not trained for this city.", code="model_not_trained")
    out = {"trained": True, "city": meta["city"], "model_version": meta["model_version"], "trained_at": meta["trained_at"],
           "features": meta["features"], "horizons": meta["horizons"], "target": meta["target"], "data": meta["data"],
           "splits": meta["splits"], "baselines": meta["baselines"], "models": meta["models"],
           "metric_definitions": meta["metric_definitions"], "known_limitations": meta["known_limitations"]}
    if include_samples:
        out["samples"] = reg.samples(city)
    return out


@router.post("/predict", summary="Generate ML temperature forecasts for a supported city",
             dependencies=[Depends(limit_predict)])
async def predict(req: PredictRequest) -> dict:
    return await ps.predict(req.latitude, req.longitude, req.models, req.horizons, track=req.track)


@router.post("/compare", summary="Compare up to four cities (live weather, AQI and ML where available)",
             dependencies=[Depends(limit_predict)])
async def compare(req: CompareRequest) -> dict:
    coords = [(c.latitude, c.longitude) for c in req.cities]
    snaps, wmeta = await ws.get_snapshots(coords)
    try:
        airs, _ = await aq.get_air_quality_multi(coords)
    except AppError:
        airs = [None] * len(coords)  # AQI is optional here; show as unavailable

    async def ml_for(c) -> dict:
        sup = ps.support_status(c.latitude, c.longitude)
        if not sup["supported"]:
            return {"available": False, "reason": sup["reason"]}
        try:
            res = await ps.predict(c.latitude, c.longitude, [req.ml_model], [req.ml_horizon], track=False)
            p = res["predictions"][0]
            return {"available": True, "model": p["model_label"], "horizon_h": p["horizon_h"], "predicted_temp_c": p["predicted_temp_c"],
                    "target_time_local": p["target_time_local"], "interval": p["interval"], "mae_c": p["evaluation"]["mae_c"]}
        except AppError as exc:
            return {"available": False, "reason": exc.message}

    mls = await asyncio.gather(*(ml_for(c) for c in req.cities)) if req.include_ml else [{"available": False, "reason": "ML comparison not requested."}] * len(coords)
    cities = []
    for c, snap, air, ml in zip(req.cities, snaps, airs, mls):
        cities.append({"name": c.name, "latitude": c.latitude, "longitude": c.longitude, **snap,
                       "aqi": None if air is None else {"us_aqi": air["us_aqi"], "category": air["category"], "color": air["color"],
                                                          "pm2_5": next((p["value"] for p in air["pollutants"] if p["key"] == "pm2_5"), None)},
                       "ml": ml})
    is_fb = bool(wmeta.stale_reason and "MET Norway" in wmeta.stale_reason)
    meta_bundle = {
        "_fallback": is_fb,
        "_source": "MET Norway Locationforecast 2.0 (free fallback; Open-Meteo quota paused)" if is_fb else "Open-Meteo forecast API",
        "_attribution": "Weather forecast data by MET Norway (CC BY 4.0)" if is_fb else "Weather data by Open-Meteo.com (CC BY 4.0)",
    }
    note_prefix = "Weather snapshots via MET Norway (CC BY 4.0 fallback while Open-Meteo quota is paused). " if is_fb else ""
    return {"cities": cities, "meta": ws._meta(wmeta, None, meta_bundle),
            "note": f"{note_prefix}Local times are each city's own timezone. AQI values are CAMS model estimates (US AQI)."}


@router.get("/predictions/history", summary="Stored ML predictions with verification status")
async def history(city: str | None = Query(None, max_length=41), model: str | None = Query(None, max_length=32),
                  horizon: int | None = Query(None, ge=1, le=168), status: str | None = Query(None, pattern="^(pending|verified)$"),
                  limit: int = Query(100, ge=1, le=500)) -> dict:
    if model is not None and model not in MODEL_NAMES:
        raise BadRequestError("Unknown model.", code="unknown_model")
    if city is not None and city not in get_cities():
        raise NotFoundError("Unknown city.", code="unknown_city")
    return ps.history(city, model, horizon, status, limit)


@router.post("/predictions/reconcile", summary="Verify pending predictions against ERA5 reference data (on demand)",
             dependencies=[Depends(limit_predict)])
async def reconcile(x_reconcile_token: str | None = Header(None)) -> dict:
    token = get_settings().reconcile_token
    if token and not hmac.compare_digest(token, x_reconcile_token or ""):
        raise AppError("Invalid or missing reconcile token.", status_code=403, code="forbidden")
    return await ps.reconcile()
