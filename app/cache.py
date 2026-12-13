"""Small in-process TTL + LRU cache with stale-on-error and single-flight fetching.

Why not Redis? The zero-cost target forbids paid infrastructure, and one Uvicorn
worker means a process-local cache is exactly what we need. It is bounded
(`max_entries`) so memory stays predictable on a 512 MB host.
"""
from __future__ import annotations

import asyncio
import time
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Hashable

from .errors import UpstreamError


@dataclass(frozen=True)
class CacheMeta:
    cached: bool
    stale: bool
    fetched_at: float  # unix seconds (UTC)
    age_s: float
    stale_reason: str | None = None


class TTLCache:
    def __init__(self, max_entries: int = 48, stale_ttl_s: float = 6 * 3600):
        self.max_entries = max(1, max_entries)
        self.stale_ttl_s = stale_ttl_s
        # key -> (value, stored_monotonic, ttl, stored_wall)
        self._data: OrderedDict[Hashable, tuple[Any, float, float, float]] = OrderedDict()
        self._locks: dict[Hashable, asyncio.Lock] = {}

    def __len__(self) -> int:
        return len(self._data)

    def clear(self) -> None:
        self._data.clear()
        self._locks.clear()

    def set(self, key: Hashable, value: Any, ttl: float) -> None:
        self._data[key] = (value, time.monotonic(), ttl, time.time())
        self._data.move_to_end(key)
        while len(self._data) > self.max_entries:
            self._data.popitem(last=False)

    def _peek(self, key: Hashable, *, allow_stale: bool, max_age: float | None = None) -> tuple[Any, CacheMeta] | None:
        item = self._data.get(key)
        if item is None:
            return None
        value, stored, ttl, wall = item
        age = time.monotonic() - stored
        if age <= ttl and (max_age is None or age <= max_age):
            self._data.move_to_end(key)
            return value, CacheMeta(cached=True, stale=False, fetched_at=wall, age_s=age)
        if allow_stale and age <= ttl + self.stale_ttl_s:
            return value, CacheMeta(cached=True, stale=True, fetched_at=wall, age_s=age)
        if age > ttl + self.stale_ttl_s:
            self._data.pop(key, None)
        return None

    def get_fresh(self, key: Hashable) -> tuple[Any, CacheMeta] | None:
        return self._peek(key, allow_stale=False)

    async def fetch(self, key: Hashable, ttl: float, factory: Callable[[], Awaitable[Any]], *,
                    refresh_after_s: float | None = None) -> tuple[Any, CacheMeta]:
        """Return a fresh cached value, or call `factory` once (concurrent callers share the call).

        `refresh_after_s` implements a user-requested refresh that still protects the free upstream quota:
        a cached value younger than this many seconds is reused even though the caller asked to refresh.

        If the factory raises an UpstreamError and an old value exists, that stale value is
        returned with `meta.stale=True` instead of failing the request.
        """
        hit = self._peek(key, allow_stale=False, max_age=refresh_after_s)
        if hit:
            return hit
        lock = self._locks.setdefault(key, asyncio.Lock())
        async with lock:
            hit = self._peek(key, allow_stale=False, max_age=refresh_after_s)
            if hit:
                return hit
            try:
                value = await factory()
            except UpstreamError as exc:
                stale = self._peek(key, allow_stale=True)
                if stale:
                    value, meta = stale
                    return value, CacheMeta(True, True, meta.fetched_at, meta.age_s, stale_reason=exc.code)
                raise
            finally:
                # Drop the lock entry so the dict cannot grow without bound.
                self._locks.pop(key, None)
            self.set(key, value, ttl)
            return value, CacheMeta(cached=False, stale=False, fetched_at=time.time(), age_s=0.0)
