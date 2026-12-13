"""WMO weather interpretation codes (as used by Open-Meteo) -> description, Lucide icon and UI scene."""
from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

# code: (description, day icon, night icon, scene)
# scene is one of: clear, partly, cloudy, fog, rain, snow, thunder
_WMO: dict[int, tuple[str, str, str, str]] = {
    0: ("Clear sky", "sun", "moon", "clear"),
    1: ("Mainly clear", "sun", "moon", "clear"),
    2: ("Partly cloudy", "cloud-sun", "cloud-moon", "partly"),
    3: ("Overcast", "cloud", "cloud", "cloudy"),
    45: ("Fog", "cloud-fog", "cloud-fog", "fog"),
    48: ("Depositing rime fog", "cloud-fog", "cloud-fog", "fog"),
    51: ("Light drizzle", "cloud-drizzle", "cloud-drizzle", "rain"),
    53: ("Moderate drizzle", "cloud-drizzle", "cloud-drizzle", "rain"),
    55: ("Dense drizzle", "cloud-drizzle", "cloud-drizzle", "rain"),
    56: ("Light freezing drizzle", "cloud-drizzle", "cloud-drizzle", "rain"),
    57: ("Dense freezing drizzle", "cloud-drizzle", "cloud-drizzle", "rain"),
    61: ("Slight rain", "cloud-rain", "cloud-rain", "rain"),
    63: ("Moderate rain", "cloud-rain", "cloud-rain", "rain"),
    65: ("Heavy rain", "cloud-rain", "cloud-rain", "rain"),
    66: ("Light freezing rain", "cloud-rain", "cloud-rain", "rain"),
    67: ("Heavy freezing rain", "cloud-rain", "cloud-rain", "rain"),
    71: ("Slight snow fall", "cloud-snow", "cloud-snow", "snow"),
    73: ("Moderate snow fall", "cloud-snow", "cloud-snow", "snow"),
    75: ("Heavy snow fall", "cloud-snow", "cloud-snow", "snow"),
    77: ("Snow grains", "cloud-snow", "cloud-snow", "snow"),
    80: ("Slight rain showers", "cloud-rain", "cloud-rain", "rain"),
    81: ("Moderate rain showers", "cloud-rain", "cloud-rain", "rain"),
    82: ("Violent rain showers", "cloud-rain", "cloud-rain", "rain"),
    85: ("Slight snow showers", "cloud-snow", "cloud-snow", "snow"),
    86: ("Heavy snow showers", "cloud-snow", "cloud-snow", "snow"),
    95: ("Thunderstorm", "cloud-lightning", "cloud-lightning", "thunder"),
    96: ("Thunderstorm with slight hail", "cloud-lightning", "cloud-lightning", "thunder"),
    99: ("Thunderstorm with heavy hail", "cloud-lightning", "cloud-lightning", "thunder"),
}

SUNRISE_SUNSET_WINDOW = timedelta(minutes=45)


def describe(code: int | float | None, is_day: bool | int | None = True) -> dict[str, Any]:
    """Human-readable weather info for a WMO code. Unknown / missing codes are labelled honestly."""
    if code is None:
        return {"code": None, "description": "Unavailable", "icon": "cloud-off", "scene": "cloudy"}
    try:
        key = int(code)
    except (TypeError, ValueError):
        return {"code": None, "description": "Unavailable", "icon": "cloud-off", "scene": "cloudy"}
    entry = _WMO.get(key)
    if entry is None:
        return {"code": key, "description": f"Unknown condition (code {key})", "icon": "cloud", "scene": "cloudy"}
    desc, day_icon, night_icon, scene = entry
    day = True if is_day is None else bool(is_day)
    return {"code": key, "description": desc, "icon": day_icon if day else night_icon, "scene": scene}


def thunder_codes() -> set[int]:
    return {c for c, v in _WMO.items() if v[3] == "thunder"}


def ui_scene(scene: str, is_day: bool, now: datetime | None, sunrise: datetime | None,
             sunset: datetime | None) -> str:
    """Map (weather scene, daylight, time vs sunrise/sunset) to a UI background theme.

    Result is one of: sunny, partly-cloudy, partly-cloudy-night, clear-night, cloudy,
    rain, thunderstorm, snow, fog, sunrise, sunset.
    """
    if scene in ("rain", "snow", "fog", "cloudy"):
        return scene
    if scene == "thunder":
        return "thunderstorm"
    # clear / partly cloudy: honour the golden-hour windows (severe weather already exited above)
    if now is not None:
        if sunrise is not None and abs(now - sunrise) <= SUNRISE_SUNSET_WINDOW:
            return "sunrise"
        if sunset is not None and abs(now - sunset) <= SUNRISE_SUNSET_WINDOW:
            return "sunset"
    if scene == "partly":
        return "partly-cloudy" if is_day else "partly-cloudy-night"
    return "sunny" if is_day else "clear-night"
