"""Shared FastAPI dependencies."""
from __future__ import annotations

from fastapi import Depends, Query

from .ratelimit import limit_general


def coords(
    lat: float = Query(..., ge=-90, le=90, allow_inf_nan=False, description="Latitude (decimal degrees)"),
    lon: float = Query(..., ge=-180, le=180, allow_inf_nan=False, description="Longitude (decimal degrees)"),
) -> tuple[float, float]:
    return lat, lon


rate_limited = [Depends(limit_general)]
