"""Shared async HTTP client with timeouts, retries and quota-aware error mapping."""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any
from urllib.parse import urlparse

import httpx

from .config import get_settings
from .errors import UpstreamError, UpstreamQuotaError

log = logging.getLogger("skycast.http")
_client: httpx.AsyncClient | None = None
_client_loop: asyncio.AbstractEventLoop | None = None
# (host, provider) -> (cooldown_until_monotonic, reported_retry_after_s)
_cooldowns: dict[tuple[str, str], tuple[float, int]] = {}
_MAX_COOLDOWNS = 32


def user_agent() -> str:
    """Descriptive identifying User-Agent obeying Nominatim & MET Norway policies."""
    s = get_settings()
    contact = s.github_url.strip() or s.nominatim_contact.strip() or "https://github.com/Nithin10180/Sky-Cast-AI-"
    return f"SkyCastAI/1.0 (+{contact})"


def client() -> httpx.AsyncClient:
    """Lazily create one pooled client per running event loop (small pool: free hosts have little RAM/CPU)."""
    global _client, _client_loop
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        loop = None
    if _client is not None and (_client_loop is not loop or (_client_loop is not None and _client_loop.is_closed())):
        _client = None
        _client_loop = None
    if _client is None:
        s = get_settings()
        _client = httpx.AsyncClient(
            timeout=httpx.Timeout(s.http_timeout_s, connect=min(5.0, s.http_timeout_s)),
            limits=httpx.Limits(max_connections=10, max_keepalive_connections=4),
            headers={"User-Agent": user_agent()},
            follow_redirects=False,
        )
        _client_loop = loop
    return _client


async def close_client() -> None:
    global _client, _client_loop
    if _client is not None:
        try:
            await _client.aclose()
        finally:
            _client = None
            _client_loop = None


def reset_client() -> None:
    """Forget the client and quota cooldowns without awaiting close."""
    global _client, _client_loop
    _client = None
    _client_loop = None
    _cooldowns.clear()


def reset_cooldowns() -> None:
    _cooldowns.clear()


def _cooldown_key(url: str, provider: str) -> tuple[str, str]:
    parsed = urlparse(url)
    return (parsed.netloc or url, provider)


def cooldown_remaining(url: str, provider: str) -> int | None:
    """Seconds left in an upstream quota cooldown, or None if clear."""
    key = _cooldown_key(url, provider)
    entry = _cooldowns.get(key)
    if entry is None:
        return None
    until, reported = entry
    rem = int(until - time.monotonic())
    if rem <= 0:
        _cooldowns.pop(key, None)
        return None
    return max(1, min(reported, rem))


def _record_cooldown(url: str, provider: str, retry_after_s: int) -> None:
    s = get_settings()
    if s.upstream_cooldown_max_s <= 0:
        return
    if len(_cooldowns) >= _MAX_COOLDOWNS:
        now = time.monotonic()
        for k in [k for k, (until, _) in _cooldowns.items() if until <= now]:
            _cooldowns.pop(k, None)
        while len(_cooldowns) >= _MAX_COOLDOWNS:
            _cooldowns.pop(next(iter(_cooldowns)))
    capped = max(1, min(int(retry_after_s), s.upstream_cooldown_max_s))
    _cooldowns[_cooldown_key(url, provider)] = (time.monotonic() + capped, int(retry_after_s))


def _retry_after(resp: httpx.Response) -> int | None:
    value = resp.headers.get("Retry-After")
    if value and value.isdigit():
        return min(int(value), 3600)
    return None


async def get_json(url: str, params: dict[str, Any] | None = None, *, headers: dict[str, str] | None = None,
                   provider: str = "upstream", retries: int | None = None) -> Any:
    rem = cooldown_remaining(url, provider)
    if rem is not None:
        raise UpstreamQuotaError(
            f"The free {provider} quota is temporarily exhausted. Please try again shortly.",
            retry_after_s=rem, provider=provider)
    s = get_settings()
    attempts = (s.http_retries if retries is None else retries) + 1
    last_error: str = "unknown error"
    for attempt in range(attempts):
        try:
            resp = await client().get(url, params=params, headers=headers)
        except httpx.TimeoutException:
            last_error = "timeout"
        except httpx.TransportError as exc:
            last_error = f"network error ({type(exc).__name__})"
        else:
            if resp.status_code == 429:
                ra = _retry_after(resp) or 60
                _record_cooldown(url, provider, ra)
                raise UpstreamQuotaError(
                    f"The free {provider} quota is temporarily exhausted. Please try again shortly.",
                    retry_after_s=ra, provider=provider)
            if resp.status_code >= 500:
                last_error = f"HTTP {resp.status_code}"
            elif resp.status_code >= 400:
                reason = _reason(resp)
                if "limit" in reason.lower() and ("exceed" in reason.lower() or "request" in reason.lower()):
                    ra = _retry_after(resp) or 60
                    _record_cooldown(url, provider, ra)
                    raise UpstreamQuotaError(
                        f"The free {provider} quota is temporarily exhausted. Please try again shortly.",
                        retry_after_s=ra, provider=provider)
                raise UpstreamError(f"{provider} rejected the request.", details={"reason": reason[:200]})
            else:
                try:
                    return resp.json()
                except ValueError as exc:
                    raise UpstreamError(f"{provider} returned an unreadable response.") from exc
        if attempt < attempts - 1:
            await asyncio.sleep(s.http_backoff_s * (2 ** attempt))
    log.warning("upstream %s failed after %d attempts: %s", provider, attempts, last_error)
    raise UpstreamError(f"{provider} is not reachable right now ({last_error}).", details={"provider": provider})


def _reason(resp: httpx.Response) -> str:
    try:
        body = resp.json()
        if isinstance(body, dict):
            return str(body.get("reason") or body.get("error") or resp.text)
    except ValueError:
        pass
    return resp.text[:200]
