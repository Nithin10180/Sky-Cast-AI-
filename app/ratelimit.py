"""Minimal in-memory sliding-window rate limiter (per client IP). Single process, no Redis (zero-cost target).

Behind Render's proxy the real client IP is in X-Forwarded-For; Uvicorn is started with --proxy-headers so
request.client reflects it. Old buckets are pruned so the dict cannot grow without bound.
"""
from __future__ import annotations

import time
from collections import deque

from fastapi import Request

from .errors import AppError

_WINDOW = 60.0
_buckets: dict[tuple[str, str], deque[float]] = {}
_MAX_BUCKETS = 5000


class RateLimitedError(AppError):
    status_code = 429
    code = "rate_limited"


def _check(key: tuple[str, str], limit: int) -> None:
    now = time.monotonic()
    q = _buckets.get(key)
    if q is None:
        if len(_buckets) >= _MAX_BUCKETS:
            _prune(now)
        q = _buckets.setdefault(key, deque())
    while q and now - q[0] > _WINDOW:
        q.popleft()
    if len(q) >= limit:
        retry = max(1, int(_WINDOW - (now - q[0])) + 1)
        raise RateLimitedError("Too many requests. Please slow down.", details={"retry_after_s": retry},
                               headers={"Retry-After": str(retry)})
    q.append(now)


def _prune(now: float) -> None:
    for k in [k for k, q in _buckets.items() if not q or now - q[-1] > _WINDOW]:
        _buckets.pop(k, None)


def reset() -> None:
    _buckets.clear()


def _client_ip(request: Request) -> str:
    return request.client.host if request.client else "unknown"


def limit_general(request: Request) -> None:
    from .config import get_settings
    _check((_client_ip(request), "general"), get_settings().rate_limit_per_min)


def limit_predict(request: Request) -> None:
    from .config import get_settings
    _check((_client_ip(request), "predict"), get_settings().rate_limit_predict_per_min)
