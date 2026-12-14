"""Application settings, read from environment variables (and an optional .env file).

Every value has a safe zero-cost default. Nothing here is a secret: the default
deployment uses only free, keyless APIs. Optional features sit behind ENABLE_* flags.
"""
from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore", case_sensitive=False)

    # ---- general ---------------------------------------------------------
    app_name: str = "SkyCast AI"
    environment: str = "development"  # "production" on Render
    github_url: str = ""  # set GITHUB_URL after you publish the repository; the link is hidden while empty
    log_level: str = "INFO"
    enable_docs: bool = True  # Swagger UI at /docs

    # ---- paths -----------------------------------------------------------
    artifacts_dir: Path = BASE_DIR / "artifacts"
    data_dir: Path = BASE_DIR / "data"
    cities_file: Path = BASE_DIR / "app" / "cities.json"

    # ---- database (tracking) --------------------------------------------
    # SQLite locally. On Render's free tier the filesystem is temporary, so use a
    # Supabase (free) PostgreSQL URL for persistent tracking.
    database_url: str = f"sqlite:///{BASE_DIR / 'data' / 'skycast.db'}"

    # ---- upstream APIs (all free / keyless) ------------------------------
    open_meteo_forecast_url: str = "https://api.open-meteo.com/v1/forecast"
    open_meteo_archive_url: str = "https://archive-api.open-meteo.com/v1/archive"
    open_meteo_geocoding_url: str = "https://geocoding-api.open-meteo.com/v1/search"
    open_meteo_air_quality_url: str = "https://air-quality-api.open-meteo.com/v1/air-quality"
    photon_url: str = "https://photon.komoot.io/api/"
    nominatim_url: str = "https://nominatim.openstreetmap.org/reverse"
    met_no_forecast_url: str = "https://api.met.no/weatherapi/locationforecast/2.0/complete"
    # Nominatim policy requires an identifying contact. Reverse geocoding stays off
    # until you set this (e.g. "you@example.com" or your GitHub URL).
    nominatim_contact: str = ""
    http_timeout_s: float = 10.0
    http_retries: int = 2
    http_backoff_s: float = 0.4
    upstream_cooldown_max_s: int = 300  # cap repeated 429 probes while honoring shorter Retry-After

    # ---- caching (memory-bounded) ---------------------------------------
    cache_max_entries: int = 48
    cache_stale_ttl_s: int = 6 * 3600  # serve stale data this long if upstream fails
    cache_ttl_weather_s: int = 600
    cache_ttl_ml_history_s: int = 1800  # hourly UTC inputs advance once/hr; 3h staleness guard protects predictions
    cache_ttl_air_quality_s: int = 1800
    cache_ttl_geocode_s: int = 24 * 3600
    cache_ttl_reverse_s: int = 7 * 24 * 3600
    cache_ttl_historical_s: int = 6 * 3600

    # ---- limits ----------------------------------------------------------
    rate_limit_per_min: int = 300
    rate_limit_predict_per_min: int = 20
    analytics_max_days: int = 366  # Open-Meteo weights big hourly requests; keep modest
    analytics_earliest_date: str = "1990-01-01"
    archive_delay_days: int = 6  # ERA5 is published with ~5 days delay

    # ---- ML --------------------------------------------------------------
    enable_ml: bool = True
    enable_xgboost: bool = False  # optional model; needs requirements-ml.txt
    model_cache_size: int = 2  # bundles kept in RAM (each ~5-15 MB)
    ml_match_radius_km: float = 25.0  # selected place must be this close to a trained city
    ml_max_input_age_hours: int = 3  # refuse to predict from stale inputs

    # Optional shared secret for POST /api/predictions/reconcile (leave empty to allow it, rate-limited).
    reconcile_token: str = ""

    # ---- feature flags ---------------------------------------------------
    enable_tracking: bool = True
    enable_photon: bool = True
    enable_nominatim: bool = True
    enable_met_no_fallback: bool = True

    # ---- web -------------------------------------------------------------
    cors_origins: str = ""  # comma-separated; empty = same-origin only
    # Optional genuine weather tile overlay (needs a provider URL; off by default).
    overlay_tile_url: str = ""
    overlay_tile_attribution: str = ""
    overlay_tile_name: str = "Weather overlay"

    @field_validator("database_url")
    @classmethod
    def _normalise_db_url(cls, v: str) -> str:
        # Render/Supabase sometimes hand out "postgres://"; SQLAlchemy wants a driver.
        if v.startswith("postgres://"):
            v = "postgresql+psycopg2://" + v[len("postgres://"):]
        elif v.startswith("postgresql://"):
            v = "postgresql+psycopg2://" + v[len("postgresql://"):]
        return v

    @property
    def is_production(self) -> bool:
        return self.environment.lower() == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def nominatim_enabled(self) -> bool:
        return self.enable_nominatim and bool(self.nominatim_contact.strip())

    @property
    def db_is_persistent(self) -> bool:
        return not self.database_url.startswith("sqlite")


@lru_cache
def get_settings() -> Settings:
    return Settings()
