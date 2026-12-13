"""Health, readiness and client configuration endpoints."""
from __future__ import annotations

import ctypes
from ctypes import wintypes
import os
import time
from pathlib import Path

from fastapi import APIRouter

from .. import __version__, database as db
from ..cities import get_cities
from ..config import get_settings
from ..schemas import HealthResponse, ReadyResponse
from ..services import prediction_service as ps

router = APIRouter(prefix="/api", tags=["system"])
STARTED = time.time()


def rss_mb() -> float | None:
    """Resident memory of this process in MB (Linux /proc or Windows WorkingSetSize)."""
    try:
        for line in Path("/proc/self/status").read_text().splitlines():
            if line.startswith("VmRSS:"):
                return round(int(line.split()[1]) / 1024.0, 1)
    except OSError:
        pass
    if os.name == "nt":
        try:
            class _ProcessMemoryCounters(ctypes.Structure):
                _fields_ = [
                    ("cb", wintypes.DWORD),
                    ("PageFaultCount", wintypes.DWORD),
                    ("PeakWorkingSetSize", ctypes.c_size_t),
                    ("WorkingSetSize", ctypes.c_size_t),
                    ("QuotaPeakPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                    ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                    ("PagefileUsage", ctypes.c_size_t),
                    ("PeakPagefileUsage", ctypes.c_size_t),
                ]

            pmc = _ProcessMemoryCounters()
            pmc.cb = ctypes.sizeof(pmc)
            kernel32 = ctypes.windll.kernel32
            psapi = ctypes.windll.psapi
            kernel32.GetCurrentProcess.restype = wintypes.HANDLE
            psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(_ProcessMemoryCounters), wintypes.DWORD]
            psapi.GetProcessMemoryInfo.restype = wintypes.BOOL
            if psapi.GetProcessMemoryInfo(kernel32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
                return round(pmc.WorkingSetSize / (1024.0 * 1024.0), 1)
        except Exception:  # noqa: BLE001
            pass
    return None


@router.get("/health", response_model=HealthResponse, summary="Liveness probe (used by Render's health check)")
async def health() -> HealthResponse:
    s = get_settings()
    return HealthResponse(status="ok", version=__version__, environment=s.environment, uptime_s=round(time.time() - STARTED, 1))


@router.get("/ready", response_model=ReadyResponse, summary="Readiness: feature availability and resource use")
async def ready() -> ReadyResponse:
    s = get_settings()
    reg = ps.registry()
    trained = reg.available_cities() if s.enable_ml else {}
    checks = {
        "cities_configured": len(get_cities()),
        "ml_enabled": s.enable_ml,
        "ml_trained_cities": sorted(trained),
        "ml_models_cached_in_ram": reg.cached_bundles(),
        "tracking": {"enabled": s.enable_tracking, **db.storage_info()},
        "reverse_geocoding": s.nominatim_enabled,
        "memory_rss_mb": rss_mb(),
    }
    degraded = (s.enable_ml and not trained) or (s.enable_tracking and db.status["state"] == "error")
    return ReadyResponse(status="degraded" if degraded else "ready", checks=checks)


@router.get("/config", summary="Public client configuration and feature flags")
async def client_config() -> dict:
    s = get_settings()
    return {
        "version": __version__, "github_url": s.github_url,
        "features": {"ml": s.enable_ml, "tracking": s.enable_tracking, "reverse_geocoding": s.nominatim_enabled,
                     "xgboost": s.enable_xgboost, "weather_overlay": bool(s.overlay_tile_url)},
        "tracking_storage": db.storage_info() if s.enable_tracking else None,
        "overlay": ({"url": s.overlay_tile_url, "attribution": s.overlay_tile_attribution, "name": s.overlay_tile_name}
                    if s.overlay_tile_url else None),
        "refresh_interval_s": 600,
        "limits": {"analytics_max_days": s.analytics_max_days, "analytics_earliest_date": s.analytics_earliest_date,
                   "archive_delay_days": s.archive_delay_days},
    }
