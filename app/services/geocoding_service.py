"""City search (Open-Meteo geocoding) and reverse geocoding (Nominatim, server-side, cached, 1 req/s).

Nominatim's policy forbids building autocomplete on top of it, so search suggestions come from
Open-Meteo's geocoder and Nominatim is used ONLY for one-off reverse lookups of the user's location.
"""
from __future__ import annotations

import asyncio
import re
import time
from typing import Any

from ..cache import TTLCache
from ..config import get_settings
from ..errors import BadRequestError, UpstreamError
from ..http import get_json

_cache: TTLCache | None = None
_nominatim_lock = asyncio.Lock()
_last_nominatim_call = 0.0
_NAME_RE = re.compile(r"^[\w\s\-'.,()&/]+$", re.UNICODE)


def cache() -> TTLCache:
    global _cache
    if _cache is None:
        s = get_settings()
        _cache = TTLCache(max(64, s.cache_max_entries * 4), s.cache_stale_ttl_s)
    return _cache


def reset_state() -> None:
    global _cache, _nominatim_lock, _last_nominatim_call
    _cache = None
    _nominatim_lock = asyncio.Lock()
    _last_nominatim_call = 0.0


def sanitize_query(q: str) -> str:
    q = re.sub(r"\s+", " ", (q or "").strip())
    if len(q) < 2:
        raise BadRequestError("Search text must have at least 2 characters.", code="query_too_short")
    if len(q) > 80:
        raise BadRequestError("Search text is too long (max 80 characters).", code="query_too_long")
    if not _NAME_RE.match(q):
        raise BadRequestError("Search text contains unsupported characters.", code="invalid_query")
    return q


def _label(r: dict[str, Any], with_admin2: bool = False) -> str:
    parts = [r.get("name")]
    a2, a1, nm = r.get("admin2"), r.get("admin1"), r.get("name")
    if with_admin2 and a2 and a2 != nm and a2 != a1:
        parts.append(a2)
    if a1 and a1 != nm:
        parts.append(a1)
    if r.get("country"):
        parts.append(r["country"])
    return ", ".join(p for p in parts if p)


_POPULATED_CODES = {"PPLC": 4, "PPLA": 3, "PPLA2": 2, "PPL": 1}


def _rank_key(r: dict[str, Any], query_l: str) -> tuple:
    name_l = (r.get("name") or "").lower()
    admin1_l = (r.get("admin1") or "").lower()
    exact = 1 if name_l == query_l else 0
    prefix = 1 if name_l.startswith(query_l) else 0
    region_hit = 1 if query_l in admin1_l else 0
    fcode = _POPULATED_CODES.get(r.get("feature_code") or "", 0)
    pop = int(r.get("population") or 0)
    return (exact, prefix, fcode, region_hit, pop)


async def search(q: str, count: int = 8, language: str = "en", country_code: str | None = None) -> dict:
    q = sanitize_query(q)
    count = max(1, min(int(count), 15))
    language = language if re.fullmatch(r"[a-z]{2}", language or "") else "en"
    cc = country_code.upper() if country_code and re.fullmatch(r"[A-Za-z]{2}", country_code) else None
    s = get_settings()
    fetch_count = min(20, max(count * 2, 12))

    async def factory() -> list[dict]:
        params: dict[str, Any] = {"name": q, "count": fetch_count, "language": language, "format": "json"}
        if cc:
            params["countryCode"] = cc
        raw = await get_json(s.open_meteo_geocoding_url, params, provider="Open-Meteo geocoding")
        if not isinstance(raw, dict):
            raise UpstreamError("Geocoding returned an unexpected response.")
        results = raw.get("results") or []  # key is omitted when nothing matches
        q_head = q.split(",")[0].strip().lower()
        results = sorted(results, key=lambda r: _rank_key(r, q_head), reverse=True)[:count]
        return _normalise(results)

    items, meta = await cache().fetch(("search", q.lower(), count, language, cc or ""), s.cache_ttl_geocode_s, factory)
    return {"query": q, "results": items, "cached": meta.cached}


def _normalise(results: list[dict]) -> list[dict]:
    """Normalise results; disambiguate cities that share name/admin1/country by adding admin2."""
    base = [_label(r) for r in results]
    out = []
    for r, label in zip(results, base):
        if base.count(label) > 1:
            label = _label(r, with_admin2=True)
        out.append({
            "id": r.get("id"), "name": r.get("name"), "admin1": r.get("admin1"), "admin2": r.get("admin2"),
            "country": r.get("country"), "country_code": r.get("country_code"),
            "latitude": r.get("latitude"), "longitude": r.get("longitude"),
            "timezone": r.get("timezone"), "population": r.get("population"), "label": label,
        })
    return out


async def reverse(lat: float, lon: float, *, approximate: bool = False) -> dict:
    s = get_settings()
    if not s.nominatim_enabled:
        return {"available": False, "reason": "Reverse geocoding is disabled (set NOMINATIM_CONTACT to enable it).",
                "label": None, "city": None, "parent_city": None, "suburb": None, "admin_context": None,
                "state": None, "country": None, "country_code": None, "approximate": bool(approximate)}
    # 3 decimal places (~110 m) locates suburbs/villages cleanly while avoiding street/house precision;
    # coarse positions (>10 km device accuracy) stay at city-level precision and zoom.
    la, lo = (round(lat, 2), round(lon, 2)) if approximate else (round(lat, 3), round(lon, 3))
    zoom = 10 if approximate else 15

    async def factory() -> dict:
        global _last_nominatim_call
        async with _nominatim_lock:  # global politeness: max 1 request per second
            wait = 1.05 - (time.monotonic() - _last_nominatim_call)
            if wait > 0:
                await asyncio.sleep(wait)
            try:
                raw = await get_json(
                    s.nominatim_url,
                    {"format": "jsonv2", "lat": la, "lon": lo, "zoom": zoom, "addressdetails": 1, "accept-language": "en"},
                    headers={"User-Agent": f"SkyCastAI/1.0 (student portfolio; contact: {s.nominatim_contact.strip()})"},
                    provider="Nominatim", retries=1)
            finally:
                _last_nominatim_call = time.monotonic()
        return _parse_reverse(raw, approximate=approximate)

    result, _ = await cache().fetch(("rev", la, lo, zoom), s.cache_ttl_reverse_s, factory)
    return result


def _clean_part(v: Any) -> str | None:
    s = str(v).strip() if v is not None else ""
    return s or None


def _is_noisy_suburb(name: str, address: dict[str, Any]) -> bool:
    low = name.lower()
    if "corporation" in low or "municipal" in low:
        return True
    if low == (_clean_part(address.get("city_district")) or "").lower() and ("zone" in low or "circle" in low):
        return True
    return bool(re.match(r"^(ward\s+\d+|\d+\s*-)", low))


def _dedupe_parts(*parts: str | None) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for p in parts:
        clean = _clean_part(p)
        if not clean:
            continue
        low = clean.lower()
        if low in seen:
            continue
        seen.add(low)
        out.append(clean)
    return out


def _parse_reverse(raw: Any, *, approximate: bool = False) -> dict:
    if not isinstance(raw, dict) or raw.get("error"):
        return {"available": True, "label": None, "city": None, "parent_city": None, "suburb": None,
                "admin_context": None, "state": None, "country": None, "country_code": None,
                "approximate": bool(approximate), "reason": "No place found for these coordinates."}
    a = raw.get("address") or {}
    state = _clean_part(a.get("state"))
    country = _clean_part(a.get("country"))

    # Recognized parent city / regional hub (never reads house_number, road, residential, or postcode).
    broader_city = next(
        (_clean_part(a[k]) for k in ("city", "town", "municipality", "village") if _clean_part(a.get(k))
         and not _is_noisy_suburb(str(a[k]), a)),
        None,
    )
    if broader_city is None:
        broader_city = _clean_part(a.get("state_district")) or _clean_part(a.get("county"))

    main_locality: str | None = None
    if not approximate:
        # Prefer recognizable major suburb / town / village / municipality over small neighbourhoods or quarters.
        for k in ("suburb", "town", "village", "municipality", "borough", "city_district"):
            val = _clean_part(a.get(k))
            if val and not _is_noisy_suburb(val, a):
                main_locality = val
                break
        if main_locality is None:
            for k in ("quarter", "neighbourhood", "hamlet", "locality"):
                val = _clean_part(a.get(k))
                if val and not _is_noisy_suburb(val, a):
                    main_locality = val
                    break

    primary_name = main_locality or broader_city or _clean_part(a.get("county")) or state
    # Only attach a broader parent city/district when primary_name is a sub-city locality (e.g. Bommanahalli -> Bengaluru; Shaktinagar -> Raichur).
    parent_city: str | None = None
    if main_locality:
        for k in ("city", "town", "municipality", "state_district"):
            val = _clean_part(a.get(k))
            if not val or _is_noisy_suburb(val, a):
                continue
            if primary_name and val.lower() == primary_name.lower():
                continue
            parent_city = val
            break
        if parent_city is None and broader_city and broader_city.lower() != main_locality.lower():
            parent_city = broader_city

    admin_parts = _dedupe_parts(parent_city, state)
    # Prevent state duplicating primary_name (e.g. New York, New York).
    if primary_name:
        admin_parts = [p for p in admin_parts if p.lower() != primary_name.lower()]
    admin_context = ", ".join(admin_parts) or None
    label_parts = _dedupe_parts(primary_name, parent_city, state, country)
    label = ", ".join(label_parts) or _clean_part(raw.get("display_name"))

    return {
        "available": True,
        "label": label,
        "city": primary_name,
        "parent_city": parent_city,
        "suburb": main_locality,
        "admin_context": admin_context,
        "state": state,
        "country": country,
        "country_code": (_clean_part(a.get("country_code")) or "").upper() or None,
        "approximate": bool(approximate),
        "attribution": "© OpenStreetMap contributors (Nominatim)",
    }
