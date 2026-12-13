"""Download hourly historical weather for the ML cities (Open-Meteo archive, ERA5 reanalysis).

Examples:
  python scripts/download_data.py --cities all-ml --years 2
  python scripts/download_data.py --cities bengaluru kurnool --years 3 --force
"""
import _bootstrap  # noqa: F401
from app.ml.data_collection import main

if __name__ == "__main__":
    raise SystemExit(main())
