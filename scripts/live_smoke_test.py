"""Optional live smoke test against the REAL free APIs (needs internet; uses ~10 requests).

  python scripts/live_smoke_test.py            # in-process app, real Open-Meteo
  python scripts/live_smoke_test.py --base http://localhost:8000   # against a running server
"""
import _bootstrap  # noqa: F401
import argparse
import sys

import httpx

CHECKS = [
    ("health", "/api/health", {}),
    ("search", "/api/location/search", {"q": "Kurnool"}),
    ("current", "/api/weather/current", {"lat": 15.83, "lon": 78.04}),
    ("forecast", "/api/weather/forecast", {"lat": 15.83, "lon": 78.04}),
    ("air quality", "/api/air-quality", {"lat": 15.83, "lon": 78.04}),
    ("map markers", "/api/weather/map-markers", {}),
]


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=None)
    a = ap.parse_args()
    if a.base:
        ctx = httpx.Client(base_url=a.base, timeout=30)
    else:
        from fastapi.testclient import TestClient
        from app.main import app
        ctx = TestClient(app)
    failed = 0
    with ctx as client:
        for name, path, params in CHECKS:
            r = client.get(path, params=params)
            ok = r.status_code == 200
            failed += not ok
            print(f"[{'PASS' if ok else 'FAIL'}] {name:<12} HTTP {r.status_code}")
            if not ok:
                print("        ", r.text[:200])
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
