"""Weather endpoints: current, forecast (external provider), historical, map markers, insights."""
from __future__ import annotations

import logging
from datetime import date

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response

from ..cities import get_cities
from ..deps import coords, rate_limited
from ..errors import AppError, BadRequestError
from ..schemas import ErrorResponse
from ..services import air_quality_service as aq
from ..services import analytics_service as an
from ..services import insights_service as ins
from ..services import prediction_service as ps
from ..services import weather_service as ws

log = logging.getLogger("skycast.api.weather")
router = APIRouter(prefix="/api", tags=["weather"], dependencies=rate_limited,
                   responses={502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}})


@router.get("/weather/current", summary="Current conditions (live, from Open-Meteo or MET Norway fallback)")
async def current(c: tuple[float, float] = Depends(coords), refresh: bool = Query(False, description="Bypass the cache (at most once per minute per place)"), tz: str | None = Query(None, max_length=64)) -> dict:
    bundle, meta = await ws.get_bundle(*c, refresh=refresh, tz_hint=tz)
    return ws.current_payload(bundle, meta)


@router.get("/weather/forecast", summary="External provider forecast: hourly and daily (NOT the ML model)")
async def forecast(c: tuple[float, float] = Depends(coords), hours: int = Query(48, ge=1, le=168), refresh: bool = False, tz: str | None = Query(None, max_length=64)) -> dict:
    bundle, meta = await ws.get_bundle(*c, refresh=refresh, tz_hint=tz)
    return ws.forecast_payload(bundle, meta, hours=hours)


@router.get("/weather/historical", summary="Historical ERA5 reanalysis analytics (JSON) or raw hourly CSV",
            responses={400: {"model": ErrorResponse}})
async def historical(c: tuple[float, float] = Depends(coords), start: date = Query(...), end: date = Query(...),
                     format: str = Query("json", pattern="^(json|csv)$"),
                     include_hourly: bool = Query(False, description="Include hourly ERA5 replay frames (<= 14-day ranges only)"),
                     tz: str | None = Query(None, max_length=64)):
    if include_hourly and (end - start).days + 1 > 14:
        raise BadRequestError("Hourly historical replay is limited to 14 days per request.", code="invalid_date_range")
    df, meta = await ws.get_historical(c[0], c[1], start, end)
    if format == "csv":
        body = ws.frame_to_csv(df)
        name = f"skycast_hourly_{c[0]:.2f}_{c[1]:.2f}_{start}_{end}.csv"
        return Response(body, media_type="text/csv; charset=utf-8", headers={
            "Content-Disposition": f'attachment; filename="{name}"',
            "X-Data-Note": "ERA5 reanalysis via Open-Meteo (not station observations); timestamps are UTC"})
    result = an.analyse(df)
    if include_hourly:
        result["hourly"] = ws.historical_hourly(df, c[1], lat=c[0], tz_hint=tz)
    result["range"] = {"start": start.isoformat(), "end": end.isoformat()}
    result["meta"] = {"source": "Open-Meteo Historical Weather API (ERA5 reanalysis)",
                      "attribution": "Weather data by Open-Meteo.com (CC BY 4.0)", "timestamps": "UTC",
                      "cached": meta.cached, "stale": meta.stale}
    return result


@router.get("/weather/map-markers", summary="Current temperature for every configured city (one upstream call)")
async def map_markers() -> dict:
    cities = list(get_cities().values())
    snaps, meta = await ws.get_snapshots([(c.latitude, c.longitude) for c in cities])
    markers = [{"slug": c.slug, "name": c.name, "state": c.state, "country": c.country, "latitude": c.latitude,
                "longitude": c.longitude, "ml_enabled": c.ml_enabled, **s} for c, s in zip(cities, snaps)]
    is_fallback = bool(meta.stale_reason and "MET Norway" in meta.stale_reason)
    return {"markers": markers, "meta": {
        "source": "MET Norway Locationforecast 2.0 (fallback)" if is_fallback else "Open-Meteo",
        "attribution": "Weather data by MET Norway (CC BY 4.0)" if is_fallback else "Weather data by Open-Meteo.com (CC BY 4.0)",
        "cached": meta.cached, "stale": meta.stale, "fallback": is_fallback}}


@router.get("/insights", summary="Rule-based, data-driven weather insights (informational, not official warnings)")
async def insights(c: tuple[float, float] = Depends(coords), include_ml: bool = True, refresh: bool = False, tz: str | None = Query(None, max_length=64)) -> dict:
    bundle, meta = await ws.get_bundle(*c, refresh=refresh, tz_hint=tz)
    cur = ws.current_payload(bundle, meta)
    fc = ws.forecast_payload(bundle, meta, hours=24)

    air = None
    try:  # air quality is a nice-to-have: never fail the insights because of it
        air, _ = await aq.get_air_quality(*c, refresh=refresh)
    except AppError as exc:
        log.info("insights without air quality: %s", exc.code)

    ml_preds: list[dict] = []
    if include_ml and ps.support_status(*c)["supported"]:
        try:
            res = await ps.predict(c[0], c[1], ["random_forest"], [6], track=False)
            ml_preds = res["predictions"]
        except AppError as exc:
            log.info("insights without ML: %s", exc.code)
        except Exception:  # noqa: BLE001 - optional enrichment only
            log.exception("unexpected ML error while building insights")

    items = ins.generate(cur["current"], fc["hourly"], fc["daily"], recent_humidity_24h=ws.recent_humidity_mean(bundle),
                         aqi=air, ml_predictions=ml_preds)
    return {"insights": items, "disclaimer": ins.DISCLAIMER, "inputs": {"air_quality": bool(air), "ml": bool(ml_preds)},
            "meta": cur["meta"]}
