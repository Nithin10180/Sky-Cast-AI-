"""Configured city registry (cities.json) and small geo helpers."""
from __future__ import annotations

import json
import math
import re
from dataclasses import asdict, dataclass
from functools import lru_cache
from pathlib import Path

SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{0,40}$")


@dataclass(frozen=True)
class City:
    slug: str
    name: str
    state: str
    country: str
    latitude: float
    longitude: float
    timezone: str
    ml_enabled: bool

    def to_dict(self) -> dict:
        return asdict(self)


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in kilometres."""
    r = 6371.0088
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dphi = p2 - p1
    dlmb = math.radians(lon2 - lon1)
    a = math.sin(dphi / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlmb / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def load_cities(path: Path) -> dict[str, City]:
    raw = json.loads(Path(path).read_text(encoding="utf-8"))
    cities: dict[str, City] = {}
    for item in raw["cities"]:
        slug = item["slug"]
        if not SLUG_RE.match(slug):
            raise ValueError(f"Invalid city slug in cities.json: {slug!r}")
        if slug in cities:
            raise ValueError(f"Duplicate city slug in cities.json: {slug!r}")
        lat, lon = float(item["latitude"]), float(item["longitude"])
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            raise ValueError(f"Invalid coordinates for {slug}")
        cities[slug] = City(
            slug=slug, name=item["name"], state=item.get("state", ""), country=item["country"],
            latitude=lat, longitude=lon, timezone=item["timezone"], ml_enabled=bool(item.get("ml_enabled", False)),
        )
    return cities


@lru_cache
def get_cities(path: str | None = None) -> dict[str, City]:
    from .config import get_settings

    return load_cities(Path(path) if path else get_settings().cities_file)


def match_city(lat: float, lon: float, cities: dict[str, City], radius_km: float, ml_only: bool = True) -> City | None:
    """Return the nearest configured city within radius_km (or None)."""
    best: tuple[float, City] | None = None
    for c in cities.values():
        if ml_only and not c.ml_enabled:
            continue
        d = haversine_km(lat, lon, c.latitude, c.longitude)
        if d <= radius_km and (best is None or d < best[0]):
            best = (d, c)
    return best[1] if best else None
