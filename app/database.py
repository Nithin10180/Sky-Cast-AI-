"""SQLAlchemy setup for prediction tracking. SQLite locally; PostgreSQL (e.g. Supabase free) in production.

Tracking is optional: if the database is unreachable the app keeps working and reports tracking as unavailable.
"""
from __future__ import annotations

import logging
from datetime import datetime

from sqlalchemy import DateTime, Float, Index, Integer, String, UniqueConstraint, create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Mapped, Session, mapped_column, sessionmaker

from .config import get_settings

log = logging.getLogger("skycast.db")


class Base(DeclarativeBase):
    pass


class Prediction(Base):
    """One stored ML forecast and, once available, the reference value it is compared with."""

    __tablename__ = "predictions"
    __table_args__ = (
        UniqueConstraint("city", "model", "horizon_h", "input_time", name="uq_prediction_issue"),
        Index("ix_predictions_status_target", "status", "target_time"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    city: Mapped[str] = mapped_column(String(48), index=True)
    model: Mapped[str] = mapped_column(String(32))
    model_version: Mapped[str] = mapped_column(String(48))
    horizon_h: Mapped[int] = mapped_column(Integer)
    generated_at: Mapped[datetime] = mapped_column(DateTime)  # UTC, naive
    input_time: Mapped[datetime] = mapped_column(DateTime)  # UTC hour whose observations were the latest input
    target_time: Mapped[datetime] = mapped_column(DateTime)  # UTC
    predicted_temp_c: Mapped[float] = mapped_column(Float)
    provider_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    reference_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    reference_source: Mapped[str | None] = mapped_column(String(96), nullable=True)
    abs_error_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    provider_abs_error_c: Mapped[float | None] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="pending")  # pending | verified
    verified_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)


_engine: Engine | None = None
_session_factory: sessionmaker[Session] | None = None
status: dict = {"state": "uninitialised", "error": None}


def get_engine() -> Engine:
    global _engine, _session_factory
    if _engine is None:
        s = get_settings()
        kwargs: dict = {"pool_pre_ping": True}
        if s.database_url.startswith("sqlite"):
            kwargs["connect_args"] = {"check_same_thread": False}
        else:
            kwargs.update(pool_size=2, max_overflow=1, pool_recycle=300)  # tiny pool: free DB tiers allow few connections
        _engine = create_engine(s.database_url, **kwargs)
        _session_factory = sessionmaker(bind=_engine, expire_on_commit=False)
    return _engine


def session() -> Session:
    get_engine()
    assert _session_factory is not None
    return _session_factory()


def init_db() -> bool:
    """Create tables. Never raises: failure just disables tracking."""
    s = get_settings()
    if not s.enable_tracking:
        status.update(state="disabled", error=None)
        return False
    try:
        if s.database_url.startswith("sqlite"):
            s.data_dir.mkdir(parents=True, exist_ok=True)
        Base.metadata.create_all(get_engine())
        status.update(state="ok", error=None)
        return True
    except Exception as exc:  # noqa: BLE001 - optional feature must not take the app down
        log.warning("prediction tracking disabled: database unavailable (%s)", type(exc).__name__)
        status.update(state="error", error=type(exc).__name__)
        return False


def dispose() -> None:
    global _engine, _session_factory
    if _engine is not None:
        _engine.dispose()
    _engine, _session_factory = None, None
    status.update(state="uninitialised", error=None)


def storage_info() -> dict:
    s = get_settings()
    backend = "postgresql" if not s.database_url.startswith("sqlite") else "sqlite"
    persistent = s.db_is_persistent
    note = None
    if not persistent:
        note = ("Tracking uses a local SQLite file. On free hosting the filesystem is temporary, so stored predictions "
                "can disappear on restart or redeploy. Configure DATABASE_URL (e.g. Supabase free PostgreSQL) for persistence.")
    return {"backend": backend, "persistent": persistent, "state": status["state"], "note": note}
