"""Worldwide location search (Photon OSM + Open-Meteo Geocoding) and compliant reverse geocoding (Nominatim).

Nominatim's policy forbids autocomplete on top of its public API, so search suggestions combine:
- Photon (`photon.komoot.io/api/`, free OpenStreetMap ODbL index of cities, suburbs, neighbourhoods,
  villages, mandals/taluks, railway/metro stations, airports, junctions, parks, and landmarks)
- Open-Meteo Geocoding (`geocoding-api.open-meteo.com`, strong population weights + IANA timezones)

Nominatim (`/reverse`) is used ONLY for one-off server-side reverse geocoding of GPS / map points,
strictly throttled to <= 1 req/s globally and cached for 7 days.
"""
from __future__ import annotations

import asyncio
import difflib
import logging
import math
import re
import time
from typing import Any

from ..cache import TTLCache
from ..cities import get_cities
from ..config import get_settings
from ..errors import BadRequestError, UpstreamError
from ..http import get_json

log = logging.getLogger("skycast.geocode")

_cache: TTLCache | None = None
_nominatim_lock = asyncio.Lock()
_last_nominatim_call = 0.0
_BAD_QUERY_RE = re.compile(r"[<>\"`{};\\|$\x00-\x1f\x7f]")

_NOISE_OSM_KEYS = {"shop", "craft", "office", "healthcare", "club"}
_NOISE_AMENITIES = {
    "restaurant", "cafe", "fast_food", "bar", "pub", "bank", "atm", "pharmacy",
    "fuel", "parking", "place_of_worship", "clinic", "dentist", "doctors",
    "beauty_salon", "toilets", "vending_machine", "waste_basket",
}
_GOOD_HIGHWAY = {"bus_stop", "motorway_junction", "services", "bus_guideway"}
_GOOD_AMENITY = {"bus_station", "ferry_terminal", "university", "college", "townhall", "library"}
_GOOD_LEISURE = {"park", "nature_reserve", "garden", "stadium", "marina"}
_GOOD_TOURISM = {"attraction", "museum", "theme_park", "zoo", "viewpoint", "aquarium"}
_GOOD_PLACE = {
    "continent", "country", "state", "province", "region", "county", "district", "municipality",
    "city", "borough", "suburb", "quarter", "neighbourhood", "town", "village", "hamlet",
    "locality", "isolated_dwelling", "allotments",
}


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
    if _BAD_QUERY_RE.search(q) or not any(ch.isalnum() for ch in q):
        raise BadRequestError("Search text contains unsupported characters.", code="invalid_query")
    return q


def _clean_part(v: Any) -> str | None:
    s = str(v).strip() if v is not None else ""
    if not s:
        return None
    # Clean "Ward 95 Jubilee Hills" -> "Jubilee Hills" while preserving civic place names.
    m = re.match(r"^(?:ward|division)\s+\d+\s+(.+)$", s, flags=re.IGNORECASE)
    if m and len(m.group(1).strip()) >= 3:
        return m.group(1).strip()
    return s


def _is_noisy_suburb(name: str, address: dict[str, Any] | None = None) -> bool:
    low = name.lower()
    if "corporation" in low or "municipal" in low or "ward" in low.split():
        return True
    if address:
        cd = str(address.get("city_district") or "").strip().lower()
        if low == cd and ("zone" in low or "circle" in low):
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


def _norm_token(text: str | None) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", (text or "").lower(), flags=re.UNICODE)).strip()


def _haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6371.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = math.radians(lat2 - lat1), math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2.0 * r * math.asin(math.sqrt(min(1.0, a)))


def _label(r: dict[str, Any], with_admin2: bool = False) -> str:
    parts = [r.get("name")]
    a2, a1, nm = r.get("admin2"), r.get("admin1"), r.get("name")
    if with_admin2 and a2 and str(a2).lower() != str(nm or "").lower() and str(a2).lower() != str(a1 or "").lower():
        parts.append(a2)
    if a1 and str(a1).lower() != str(nm or "").lower():
        parts.append(a1)
    if r.get("country"):
        parts.append(r["country"])
    return ", ".join(_dedupe_parts(*parts))


def _accept_photon_feature(p: dict[str, Any]) -> bool:
    key = (p.get("osm_key") or "").lower()
    val = (p.get("osm_value") or "").lower()
    ptype = (p.get("type") or "").lower()
    if not p.get("name"):
        return False
    if key in _NOISE_OSM_KEYS:
        return False
    if key == "building":
        return False
    if key == "amenity":
        return val in _GOOD_AMENITY or (val not in _NOISE_AMENITIES and ptype in ("locality", "district", "city"))
    if key == "highway":
        return val in _GOOD_HIGHWAY
    if key == "railway" or key == "public_transport" or key == "aeroway":
        return True
    if key == "place":
        return val in _GOOD_PLACE
    if key == "boundary":
        return val == "administrative"
    if key == "leisure":
        return val in _GOOD_LEISURE
    if key == "tourism":
        return val in _GOOD_TOURISM
    if key == "landuse":
        return val in ("commercial", "residential", "industrial") and ptype == "locality"
    return False


def _category_info(osm_key: str | None, osm_value: str | None, fcode: str | None = None,
                   ptype: str | None = None) -> tuple[str, int]:
    """Return (display_category, base_prominence_tier 1..5)."""
    k = (osm_key or "").lower()
    v = (osm_value or "").lower()
    f = (fcode or "").upper()
    if f == "PPLC" or v in ("country", "continent"):
        return ("Country / Capital" if f == "PPLC" else v.title()), 5
    if k == "place":
        if v == "city":
            return "City", 5
        if v in ("town", "municipality", "borough"):
            return v.title(), 4
        if v in ("suburb", "quarter", "neighbourhood", "locality"):
            return "Suburb / Locality", 4
        if v in ("village", "hamlet", "isolated_dwelling"):
            return ("Village" if v == "village" else "Settlement"), 3
        if v in ("state", "province", "region"):
            return "State / Region", 4
        if v in ("district", "county"):
            return "District / County", 3
    if k == "boundary" and v == "administrative":
        return ("State / Region" if ptype == "state" else "District / Area"), 3
    if k == "aeroway":
        return "Airport", 4
    if k in ("railway", "public_transport"):
        if v in ("station", "subway", "halt"):
            return "Metro / Railway Station", 3
        return "Transit Stop", 2
    if k == "highway":
        return ("Junction" if v == "motorway_junction" else "Bus Stop"), 2
    if k == "amenity":
        if v == "bus_station":
            return "Bus Station", 3
        if v in ("university", "college"):
            return "University / College", 3
        return "Public Place", 2
    if k == "leisure":
        return "Park / Recreation", 2
    if k == "tourism":
        return "Landmark", 2
    if k == "landuse":
        return "Area / Hub", 3
    if f == "PPLA":
        return "Major City", 5
    if f in ("PPLA2", "PPLA3"):
        return "City / Town", 4
    if f == "PPLX":
        return "Suburb / Locality", 4
    if f.startswith("PPL"):
        return "City / Town", 4
    return "Place", 2


def _parse_photon_feature(feat: dict[str, Any]) -> dict[str, Any] | None:
    p = feat.get("properties") or {}
    coords = (feat.get("geometry") or {}).get("coordinates") or []
    if len(coords) < 2 or not _accept_photon_feature(p):
        return None
    lon, lat = float(coords[0]), float(coords[1])
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None
    name = _clean_part(p.get("name"))
    if not name:
        return None

    loc = _clean_part(p.get("locality"))
    dist = _clean_part(p.get("district"))
    if dist and _is_noisy_suburb(dist, p):
        dist = None
    city = _clean_part(p.get("city"))
    county = _clean_part(p.get("county"))
    state = _clean_part(p.get("state"))
    country = _clean_part(p.get("country"))
    cc = (_clean_part(p.get("countrycode")) or "").upper() or None

    # Build cleanest parent hierarchy for display & search matching:
    parent_city = next((x for x in (city, county, dist, loc) if x and x.lower() != name.lower()), None)
    sub_ctx = next((x for x in (loc, dist, county) if x and x.lower() != name.lower() and (not parent_city or x.lower() != parent_city.lower())), None)
    admin1 = state or parent_city or ""
    admin2_parts = _dedupe_parts(parent_city if (parent_city and parent_city.lower() != admin1.lower()) else None, sub_ctx)
    admin2 = ", ".join(admin2_parts) or None
    cat_label, cat_tier = _category_info(p.get("osm_key"), p.get("osm_value"), ptype=p.get("type"))
    tokens = _norm_token(" ".join(x for x in (name, loc, dist, city, county, state, country) if x))

    return {
        "id": f"osm-{p.get('osm_type', 'N')}{p.get('osm_id', '')}",
        "name": name,
        "admin1": admin1,
        "admin2": admin2,
        "country": country,
        "country_code": cc,
        "latitude": round(lat, 5),
        "longitude": round(lon, 5),
        "timezone": None,
        "population": 0,
        "category": cat_label,
        "_tier": cat_tier,
        "_tokens": tokens,
        "_provider": "photon",
    }


def _parse_open_meteo_item(r: dict[str, Any]) -> dict[str, Any] | None:
    lat, lon = r.get("latitude"), r.get("longitude")
    name = _clean_part(r.get("name"))
    if name is None or lat is None or lon is None:
        return None
    fcode = r.get("feature_code") or ""
    cat_label, cat_tier = _category_info(None, None, fcode=fcode)
    a1, a2, ctry = _clean_part(r.get("admin1")), _clean_part(r.get("admin2")), _clean_part(r.get("country"))
    tokens = _norm_token(" ".join(x for x in (name, a2, a1, ctry) if x))
    return {
        "id": r.get("id"),
        "name": name,
        "admin1": a1,
        "admin2": a2,
        "country": ctry,
        "country_code": (_clean_part(r.get("country_code")) or "").upper() or None,
        "latitude": round(float(lat), 5),
        "longitude": round(float(lon), 5),
        "timezone": r.get("timezone"),
        "population": int(r.get("population") or 0),
        "category": cat_label,
        "_tier": cat_tier,
        "_tokens": tokens,
        "_provider": "open_meteo",
    }


def _merge_results(items: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Deduplicate spatially overlapping or identically named nearby candidates while enriching metadata."""
    merged: list[dict[str, Any]] = []
    for cand in items:
        cname = _norm_token(cand.get("name"))
        base_name = re.sub(r"\b(metro|railway|train|bus)?\s*(station|stop|city)\b", "", cname).strip() or cname
        match = None
        for cur in merged:
            dist = _haversine_km(cand["latitude"], cand["longitude"], cur["latitude"], cur["longitude"])
            cur_name = _norm_token(cur.get("name"))
            cur_base = re.sub(r"\b(metro|railway|train|bus)?\s*(station|stop|city)\b", "", cur_name).strip() or cur_name
            same_text = cname == cur_name or (base_name == cur_base and cand.get("category") == cur.get("category"))
            if dist <= 2.5 and same_text:
                match = cur
                break
        if match is None:
            merged.append(cand)
        else:
            if not match.get("timezone") and cand.get("timezone"):
                match["timezone"] = cand["timezone"]
            if (cand.get("population") or 0) > (match.get("population") or 0):
                match["population"] = cand["population"]
            if not match.get("admin2") and cand.get("admin2"):
                match["admin2"] = cand["admin2"]
            if not match.get("admin1") and cand.get("admin1"):
                match["admin1"] = cand["admin1"]
            if cand.get("_tier", 0) > match.get("_tier", 0):
                match["_tier"] = cand["_tier"]
                match["category"] = cand["category"]
    return merged


def _rank_key(r: dict[str, Any], query_l: str, bias_lat: float | None = None, bias_lon: float | None = None) -> tuple:
    name_l = _norm_token(r.get("name"))
    q_full = _norm_token(query_l)
    q_head = _norm_token(query_l.split(",")[0])
    q_words = [w for w in q_full.split() if len(w) >= 2]
    hay = r.get("_tokens") or _norm_token(f"{r.get('name')} {r.get('admin2')} {r.get('admin1')} {r.get('country')}")

    exact_head = 1 if (name_l == q_head or name_l == q_full) else 0
    prefix = 1 if (q_head and name_l.startswith(q_head)) else 0
    contains_head = 1 if (q_head and q_head in name_l) else 0
    words_matched = sum(1 for w in q_words if w in hay) if q_words else 0
    all_words = 1 if (q_words and words_matched == len(q_words)) else 0
    tier = int(r.get("_tier") or 2)
    pop = int(r.get("population") or 0)

    prox = 0.0
    if bias_lat is not None and bias_lon is not None and r.get("latitude") is not None and r.get("longitude") is not None:
        d_km = _haversine_km(bias_lat, bias_lon, float(r["latitude"]), float(r["longitude"]))
        if d_km <= 80:
            prox = round(max(0.0, 1.0 - d_km / 80.0), 2)
        elif d_km <= 500:
            prox = round(0.15 * max(0.0, 1.0 - d_km / 500.0), 2)

    # Disambiguate cleanly: multi-word relevance -> exact name -> prominence vs proximity -> population
    return (all_words, words_matched, exact_head, prefix, contains_head, tier, prox, pop)


async def _fetch_open_meteo(q: str, fetch_count: int, language: str, cc: str | None) -> list[dict[str, Any]]:
    s = get_settings()
    params: dict[str, Any] = {"name": q, "count": fetch_count, "language": language, "format": "json"}
    if cc:
        params["countryCode"] = cc
    raw = await get_json(s.open_meteo_geocoding_url, params, provider="Open-Meteo geocoding")
    if not isinstance(raw, dict):
        raise UpstreamError("Open-Meteo geocoding returned an unexpected response.")
    out = [_parse_open_meteo_item(r) for r in (raw.get("results") or [])]
    return [x for x in out if x is not None]


async def _fetch_photon(q: str, limit: int, language: str, cc: str | None,
                        bias_lat: float | None, bias_lon: float | None) -> list[dict[str, Any]]:
    s = get_settings()
    if not s.enable_photon or not s.photon_url:
        return []
    params: dict[str, Any] = {"q": q, "limit": limit}
    if q.isascii() and language in ("en", "de", "fr", "it"):
        params["lang"] = language
    if bias_lat is not None and bias_lon is not None:
        params["lat"] = round(bias_lat, 1)
        params["lon"] = round(bias_lon, 1)
        params["location_bias_scale"] = 0.18
    raw = await get_json(s.photon_url, params, provider="Photon", retries=1)
    if not isinstance(raw, dict):
        raise UpstreamError("Photon geocoding returned an unexpected response.")
    out = []
    for feat in raw.get("features") or []:
        parsed = _parse_photon_feature(feat)
        if parsed is None:
            continue
        if cc and parsed.get("country_code") and parsed["country_code"] != cc:
            continue
        out.append(parsed)
    return out


async def _query_providers(q: str, count: int, language: str, cc: str | None,
                           bias_lat: float | None, bias_lon: float | None) -> list[dict[str, Any]]:
    fetch_count = min(20, max(count * 2, 12))
    om_task = _fetch_open_meteo(q, fetch_count, language, cc)
    ph_task = _fetch_photon(q, 14, language, cc, bias_lat, bias_lon)
    om_res, ph_res = await asyncio.gather(om_task, ph_task, return_exceptions=True)

    combined: list[dict[str, Any]] = []
    errors: list[UpstreamError] = []
    for res in (om_res, ph_res):
        if isinstance(res, list):
            combined.extend(res)
        elif isinstance(res, UpstreamError):
            errors.append(res)
        elif isinstance(res, Exception):
            log.warning("geocoder provider failed cleanly: %s", res)

    if not combined and errors and len(errors) == 2:
        raise errors[0]
    return combined


async def search(q: str, count: int = 8, language: str = "en", country_code: str | None = None,
                 lat: float | None = None, lon: float | None = None) -> dict:
    q = sanitize_query(q)
    count = max(1, min(int(count), 15))
    language = language if re.fullmatch(r"[a-z]{2}", language or "") else "en"
    cc = country_code.upper() if country_code and re.fullmatch(r"[A-Za-z]{2}", country_code) else None
    b_lat = round(lat, 1) if lat is not None and lon is not None else None
    b_lon = round(lon, 1) if lat is not None and lon is not None else None
    s = get_settings()

    async def factory() -> list[dict]:
        combined = await _query_providers(q, count, language, cc, b_lat, b_lon)
        # Spelling-variation / prefix recovery only if primary lookup returned nothing.
        if not combined and len(q) >= 4:
            city_names = [c.name for c in get_cities().values()]
            close = difflib.get_close_matches(q.split(",")[0].strip(), city_names, n=1, cutoff=0.7)
            alt_q = close[0] if close else (q[:-2].strip() if len(q) >= 6 else None)
            if alt_q and alt_q.lower() != q.lower():
                combined = await _query_providers(alt_q, count, language, cc, b_lat, b_lon)

        deduped = _merge_results(combined)
        ranked = sorted(deduped, key=lambda r: _rank_key(r, q, b_lat, b_lon), reverse=True)[:count]
        return _normalise(ranked)

    key = ("search", q.lower(), count, language, cc or "", b_lat, b_lon)
    items, meta = await cache().fetch(key, s.cache_ttl_geocode_s, factory)
    return {"query": q, "results": items, "cached": meta.cached}


def _normalise(results: list[dict]) -> list[dict]:
    """Normalise results; disambiguate identical names by including admin2/district and attaching category."""
    base = [_label(r) for r in results]
    out = []
    for r, label in zip(results, base):
        if base.count(label) > 1 or (r.get("admin2") and r.get("_provider") == "photon"):
            label = _label(r, with_admin2=True)
        out.append({
            "id": r.get("id"),
            "name": r.get("name"),
            "admin1": r.get("admin1"),
            "admin2": r.get("admin2"),
            "country": r.get("country"),
            "country_code": r.get("country_code"),
            "latitude": r.get("latitude"),
            "longitude": r.get("longitude"),
            "timezone": r.get("timezone"),
            "population": r.get("population"),
            "category": r.get("category") or "Place",
            "label": label,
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
        "category": _clean_part(raw.get("addresstype") or raw.get("category")),
        "approximate": bool(approximate),
        "attribution": "© OpenStreetMap contributors (Nominatim)",
    }
