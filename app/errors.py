"""Application errors and the consistent JSON error envelope.

Every error response looks like:
    {"error": {"code": "...", "message": "...", "details": {...}}}
"""
from __future__ import annotations

from typing import Any


class AppError(Exception):
    status_code = 500
    code = "internal_error"

    def __init__(self, message: str, *, details: dict[str, Any] | None = None, status_code: int | None = None,
                 code: str | None = None, headers: dict[str, str] | None = None):
        super().__init__(message)
        self.message = message
        self.details = details or {}
        if status_code is not None:
            self.status_code = status_code
        if code is not None:
            self.code = code
        self.headers = headers or {}


class BadRequestError(AppError):
    status_code = 400
    code = "bad_request"


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class UpstreamError(AppError):
    """An upstream provider failed (network, 5xx, malformed response)."""

    status_code = 502
    code = "upstream_error"


class UpstreamQuotaError(UpstreamError):
    """The free-tier quota of an upstream provider is exhausted (HTTP 429 or a 'limit exceeded' reason)."""

    status_code = 503
    code = "upstream_quota_exceeded"

    def __init__(self, message: str, *, retry_after_s: int | None = None, provider: str = "upstream"):
        headers = {"Retry-After": str(retry_after_s)} if retry_after_s else {}
        super().__init__(message, details={"provider": provider, "retry_after_s": retry_after_s}, headers=headers)


class MLUnavailableError(AppError):
    """No trained model for this request (not trained, unsupported city, flag off, integrity failure)."""

    status_code = 409
    code = "ml_unavailable"


class InsufficientDataError(AppError):
    """Not enough fresh, complete input data to build features without inventing values."""

    status_code = 422
    code = "insufficient_input_data"


def error_body(code: str, message: str, details: dict[str, Any] | None = None) -> dict[str, Any]:
    return {"error": {"code": code, "message": message, "details": details or {}}}
