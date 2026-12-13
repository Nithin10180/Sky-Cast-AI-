"""Verify stored predictions against ERA5 reference data (on demand; use a free cron if you want it scheduled).

ERA5 lags real time by ~5 days, so predictions become verifiable about 6 days after their target time.
"""
import _bootstrap  # noqa: F401
import argparse
import asyncio
import json

from app import database
from app.http import close_client
from app.services.prediction_service import reconcile


async def run() -> dict:
    database.init_db()
    try:
        return await reconcile()
    finally:
        await close_client()
        database.dispose()


if __name__ == "__main__":
    argparse.ArgumentParser(description=__doc__.strip().splitlines()[0]).parse_args()
    print(json.dumps(asyncio.run(run()), indent=2))
