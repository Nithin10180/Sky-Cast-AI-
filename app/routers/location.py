"""Location endpoints: hybrid worldwide search (Photon OSM + Open-Meteo) and reverse geocoding (Nominatim)."""
from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from ..deps import coords, rate_limited
from ..schemas import ErrorResponse
from ..services import geocoding_service as gs

router = APIRouter(prefix="/api/location", tags=["location"], dependencies=rate_limited,
                   responses={400: {"model": ErrorResponse}, 502: {"model": ErrorResponse}})


@router.get("/search", summary="Search places, suburbs, villages, stations, and landmarks worldwide")
async def search(q: str = Query(..., min_length=1, max_length=80), count: int = Query(8, ge=1, le=15),
                 language: str = Query("en", pattern="^[a-z]{2}$"),
                 country_code: str | None = Query(None, pattern="^[A-Za-z]{2}$"),
                 lat: float | None = Query(None, ge=-90, le=90, allow_inf_nan=False),
                 lon: float | None = Query(None, ge=-180, le=180, allow_inf_nan=False)) -> dict:
    return await gs.search(q, count, language, country_code, lat=lat, lon=lon)


@router.get("/reverse", summary="Coordinates to place name (Nominatim, cached, 1 req/s globally)")
async def reverse(c: tuple[float, float] = Depends(coords),
                  approx: bool = Query(False, description="True when device accuracy is coarse; resolves to city level only")) -> dict:
    return await gs.reverse(*c, approximate=approx)
