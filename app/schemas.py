"""Pydantic request/response schemas. Requests are strictly validated; responses document the public contract."""
from __future__ import annotations

from datetime import date
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from .ml.models import MODEL_NAMES

Lat = Field(..., ge=-90, le=90, allow_inf_nan=False, description="Latitude in decimal degrees")
Lon = Field(..., ge=-180, le=180, allow_inf_nan=False, description="Longitude in decimal degrees")


class ErrorDetail(BaseModel):
    code: str
    message: str
    details: dict[str, Any] = {}


class ErrorResponse(BaseModel):
    error: ErrorDetail


class PredictRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    latitude: float = Lat
    longitude: float = Lon
    models: list[str] = Field(default_factory=lambda: ["random_forest"], min_length=1, max_length=5)
    horizons: list[int] | None = Field(default=None, description="Subset of the trained horizons (hours); default = all")
    track: bool = Field(default=True, description="Store the predictions for later verification")

    @field_validator("models")
    @classmethod
    def _known_models(cls, v: list[str]) -> list[str]:
        bad = [m for m in v if m not in MODEL_NAMES]
        if bad:
            raise ValueError(f"unknown model(s): {bad}; choose from {MODEL_NAMES}")
        return list(dict.fromkeys(v))

    @field_validator("horizons")
    @classmethod
    def _horizon_range(cls, v: list[int] | None) -> list[int] | None:
        if v is not None and (not v or any(h < 1 or h > 168 for h in v)):
            raise ValueError("horizons must be integers between 1 and 168")
        return v


class CompareCity(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(..., min_length=1, max_length=80)
    latitude: float = Lat
    longitude: float = Lon


class CompareRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cities: list[CompareCity] = Field(..., min_length=2, max_length=4)
    include_ml: bool = True
    ml_model: str = "random_forest"
    ml_horizon: int = Field(default=6, ge=1, le=168)

    @field_validator("ml_model")
    @classmethod
    def _known(cls, v: str) -> str:
        if v not in MODEL_NAMES:
            raise ValueError(f"unknown model; choose from {MODEL_NAMES}")
        return v


class MarkersRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    include_extra: list[CompareCity] = Field(default_factory=list, max_length=3)


class HistoricalQuery(BaseModel):
    latitude: float = Lat
    longitude: float = Lon
    start: date
    end: date
    format: Literal["json", "csv"] = "json"


class HealthResponse(BaseModel):
    status: str
    version: str
    environment: str
    uptime_s: float


class ReadyResponse(BaseModel):
    status: str
    checks: dict[str, Any]
