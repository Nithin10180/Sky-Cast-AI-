"""Air quality endpoint (Open-Meteo / CAMS model estimates, US AQI)."""
from __future__ import annotations

from fastapi import APIRouter, Depends

from ..deps import coords, rate_limited
from ..schemas import ErrorResponse
from ..services import air_quality_service as aq

router = APIRouter(prefix="/api", tags=["air quality"], dependencies=rate_limited,
                   responses={502: {"model": ErrorResponse}, 503: {"model": ErrorResponse}})


@router.get("/air-quality", summary="Current air quality and short trend (US AQI, CAMS model estimates)")
async def air_quality(c: tuple[float, float] = Depends(coords), refresh: bool = False) -> dict:
    payload, _ = await aq.get_air_quality(*c, refresh=refresh)
    return payload
