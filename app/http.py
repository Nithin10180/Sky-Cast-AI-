"""Shared async HTTP client with timeouts, retries and quota-aware error mapping."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

import httpx

from .config import get_settings
from .errors import UpstreamError, UpstreamQuotaError

log = logging.getLogger("skycast.http")
_client: httpx.AsyncClient | None = None
_client_loop: asyncio.AbstractEventLoop | None = None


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
            headers={"User-Agent": "SkyCastAI/1.0 (student portfolio project)"},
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
    """Forget the client without awaiting close (tests create a fresh one per event loop)."""
    global _client, _client_loop
    _client = None
    _client_loop = None


def _retry_after(resp: httpx.Response) -> int | None:
    value = resp.headers.get("Retry-After")
    if value and value.isdigit():
        return min(int(value), 3600)
    return None


async def get_json(url: str, params: dict[str, Any] | None = None, *, headers: dict[str, str] | None = None,
                   provider: str = "upstream", retries: int | None = None) -> Any:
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
                raise UpstreamQuotaError(
                    f"The free {provider} quota is temporarily exhausted. Please try again shortly.",
                    retry_after_s=_retry_after(resp) or 60, provider=provider)
            if resp.status_code >= 500:
                last_error = f"HTTP {resp.status_code}"
            elif resp.status_code >= 400:
                reason = _reason(resp)
                if "limit" in reason.lower() and ("exceed" in reason.lower() or "request" in reason.lower()):
                    raise UpstreamQuotaError(
                        f"The free {provider} quota is temporarily exhausted. Please try again shortly.",
                        retry_after_s=_retry_after(resp) or 60, provider=provider)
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
