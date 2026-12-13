"""Unit conversion helpers. The API always returns metric; these are used for CSV export and tests,
and are mirrored in static/js/utils.js for the Fahrenheit / mph display toggle."""
from __future__ import annotations

COMPASS_16 = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"]


def c_to_f(c: float | None) -> float | None:
    return None if c is None else c * 9.0 / 5.0 + 32.0


def f_to_c(f: float | None) -> float | None:
    return None if f is None else (f - 32.0) * 5.0 / 9.0


def kmh_to_mph(v: float | None) -> float | None:
    return None if v is None else v * 0.621371192


def mph_to_kmh(v: float | None) -> float | None:
    return None if v is None else v / 0.621371192


def mm_to_inches(v: float | None) -> float | None:
    return None if v is None else v / 25.4


def hpa_to_inhg(v: float | None) -> float | None:
    return None if v is None else v * 0.0295299830714


def degrees_to_compass(deg: float | None) -> str | None:
    """Convert a wind direction in degrees (direction the wind comes FROM) to a 16-point compass label."""
    if deg is None:
        return None
    return COMPASS_16[int((float(deg) % 360) / 22.5 + 0.5) % 16]


def round_or_none(v: float | None, ndigits: int = 1) -> float | None:
    return None if v is None else round(float(v), ndigits)
