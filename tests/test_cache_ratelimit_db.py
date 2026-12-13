"""Cache (TTL, stale-on-error, single flight, bounds), rate limiter, and database behaviour."""
import asyncio

import pytest
from fastapi import HTTPException

from app import database as db
from app import ratelimit
from app.cache import TTLCache
from app.errors import UpstreamError


async def test_cache_hit_miss_and_ttl_expiry():
    c, calls = TTLCache(max_entries=4), []

    async def f():
        calls.append(1)
        return len(calls)

    v1, m1 = await c.fetch("k", 0.05, f)
    v2, m2 = await c.fetch("k", 0.05, f)
    assert (v1, v2, m1.cached, m2.cached) == (1, 1, False, True)
    await asyncio.sleep(0.08)
    v3, m3 = await c.fetch("k", 0.05, f)
    assert v3 == 2 and not m3.cached


async def test_stale_value_served_when_upstream_fails():
    c = TTLCache(max_entries=4, stale_ttl_s=60)
    await c.fetch("k", 0.02, lambda: asyncio.sleep(0, "good"))
    await asyncio.sleep(0.04)

    async def boom():
        raise UpstreamError("down")

    v, meta = await c.fetch("k", 0.02, boom)
    assert v == "good" and meta.stale and meta.stale_reason
    with pytest.raises(UpstreamError):  # nothing cached for another key: the error propagates honestly
        await c.fetch("other", 1, boom)


async def test_stale_value_is_dropped_after_the_stale_window():
    c = TTLCache(max_entries=4, stale_ttl_s=0.03)
    await c.fetch("k", 0.01, lambda: asyncio.sleep(0, "old"))
    await asyncio.sleep(0.08)

    async def boom():
        raise UpstreamError("down")

    with pytest.raises(UpstreamError):
        await c.fetch("k", 0.01, boom)


async def test_single_flight_concurrent_callers_share_one_upstream_call():
    c, calls = TTLCache(), []

    async def slow():
        calls.append(1)
        await asyncio.sleep(0.05)
        return "x"

    results = await asyncio.gather(*[c.fetch("k", 10, slow) for _ in range(8)])
    assert len(calls) == 1 and all(v == "x" for v, _ in results)


async def test_refresh_after_protects_the_quota_but_allows_old_entries_to_refresh():
    c, n = TTLCache(), [0]

    async def f():
        n[0] += 1
        return n[0]

    await c.fetch("k", 100, f)
    v, _ = await c.fetch("k", 100, f, refresh_after_s=60)  # entry is younger than 60 s: reused
    assert v == 1
    await asyncio.sleep(0.05)
    v, _ = await c.fetch("k", 100, f, refresh_after_s=0.01)  # entry older than the threshold: refetched
    assert v == 2


def test_cache_is_bounded_lru():
    c = TTLCache(max_entries=3)
    for i in range(5):
        c.set(i, i, 100)
    assert len(c) == 3 and c.get_fresh(0) is None and c.get_fresh(4) is not None


def test_rate_limiter_blocks_then_reports_retry_after(monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "rate_limit_predict_per_min", 3)

    class Req:
        client = type("C", (), {"host": "1.2.3.4"})()

    for _ in range(3):
        ratelimit.limit_predict(Req())
    with pytest.raises(ratelimit.RateLimitedError) as e:
        ratelimit.limit_predict(Req())
    assert e.value.status_code == 429 and int(e.value.headers["Retry-After"]) >= 1

    class Other:
        client = type("C", (), {"host": "5.6.7.8"})()
    ratelimit.limit_predict(Other())  # a different client is unaffected


def test_database_insert_query_and_unique_constraint(client, clean_db):
    from datetime import datetime
    from sqlalchemy.exc import IntegrityError

    row = dict(city="bengaluru", model="random_forest", model_version="v", horizon_h=6, generated_at=datetime(2026, 1, 1, 9),
               input_time=datetime(2026, 1, 1, 9), target_time=datetime(2026, 1, 1, 15), predicted_temp_c=28.5)
    with clean_db.session() as s:
        s.add(clean_db.Prediction(**row)); s.commit()
        got = s.query(clean_db.Prediction).one()
        assert got.status == "pending" and got.reference_temp_c is None and got.abs_error_c is None
        s.add(clean_db.Prediction(**row))
        with pytest.raises(IntegrityError):
            s.commit()  # the same issue-time forecast can never be stored twice
        s.rollback()


def test_init_db_failure_disables_tracking_instead_of_crashing(monkeypatch):
    from app.config import get_settings
    saved = (db._engine, db._session_factory, dict(db.status))
    s = get_settings()
    monkeypatch.setattr(s, "database_url", "sqlite:////nonexistent_dir_for_tests/x/y.db")
    db._engine = db._session_factory = None
    try:
        assert db.init_db() is False and db.status["state"] == "error"
    finally:
        db._engine, db._session_factory = saved[0], saved[1]
        db.status.clear(); db.status.update(saved[2])


def test_storage_info_warns_about_temporary_sqlite(client):
    info = db.storage_info()
    assert info["backend"] == "sqlite" and info["persistent"] is False and "temporary" in info["note"].lower()


# ---- configuration -------------------------------------------------------------------------------------------------

def test_postgres_urls_are_normalised_for_sqlalchemy_and_reported_persistent():
    from app.config import Settings
    for raw in ("postgres://u:p@h:5432/db", "postgresql://u:p@h:5432/db"):
        s = Settings(database_url=raw)
        assert s.database_url == "postgresql+psycopg2://u:p@h:5432/db" and s.db_is_persistent
    assert not Settings(database_url="sqlite:///x.db").db_is_persistent


def test_env_example_is_valid_and_has_no_misspelled_keys(monkeypatch):
    """Every active key in .env.example must be a real setting, and the file must parse with its inline comments."""
    import re
    from pathlib import Path
    from app.config import Settings
    src = (Path(__file__).resolve().parent.parent / ".env.example").read_text()
    keys = re.findall(r"^([A-Z][A-Z0-9_]*)=", src, re.M)
    assert len(keys) >= 20
    fields = {k.upper() for k in Settings.model_fields}
    assert set(keys) <= fields, sorted(set(keys) - fields)
    for k in keys:  # real environment variables (set by conftest) outrank a dotenv file
        monkeypatch.delenv(k, raising=False)
    s = Settings(_env_file=Path(__file__).resolve().parent.parent / ".env.example")
    assert s.rate_limit_per_min == 300 and s.enable_ml is True and s.environment == "development" and s.github_url == ""
    assert s.nominatim_enabled is False, "reverse geocoding must stay off until a contact is configured"
