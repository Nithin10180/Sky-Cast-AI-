"""Live inference: trusted-artifact loading (SHA-256 verified), a memory-bounded model cache, and the live feature row.

SECURITY: joblib/pickle can execute code on load. We therefore (1) only ever load files from our own artifacts
directory, built from a whitelisted city slug and model name (never from user input paths), and (2) refuse any file
whose SHA-256 does not match artifacts/manifest.json, which is produced by the training script and shipped with the
code. There is deliberately NO upload endpoint.
"""
from __future__ import annotations

import gc
import hashlib
import json
import logging
import threading
from collections import OrderedDict
from pathlib import Path
from typing import Any

import joblib
import pandas as pd

from ..errors import InsufficientDataError, MLUnavailableError
from .feature_engineering import FEATURE_COLUMNS, MIN_HISTORY_HOURS, RAW_COLUMNS, build_features
from .models import MODEL_NAMES

log = logging.getLogger("skycast.ml")
SCHEMA_VERSION = 1


def _sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


class ModelRegistry:
    """Reads artifacts/ (manifest, metadata) and keeps at most `cache_size` model bundles in RAM."""

    def __init__(self, artifacts_dir: Path, cache_size: int = 2, known_slugs: set[str] | None = None):
        self.dir = Path(artifacts_dir).resolve()
        self.cache_size = max(1, cache_size)
        self.known_slugs = known_slugs
        self._bundles: OrderedDict[tuple[str, str], dict] = OrderedDict()
        self._json_cache: dict[Path, tuple[float, Any]] = {}
        self._lock = threading.Lock()

    # ---- json helpers ---------------------------------------------------
    def _read_json(self, path: Path) -> Any | None:
        try:
            mtime = path.stat().st_mtime
        except OSError:
            return None
        cached = self._json_cache.get(path)
        if cached and cached[0] == mtime:
            return cached[1]
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            log.warning("could not read %s", path.name)
            return None
        self._json_cache[path] = (mtime, data)
        return data

    def manifest(self) -> dict | None:
        m = self._read_json(self.dir / "manifest.json")
        return m if isinstance(m, dict) and m.get("schema_version") == SCHEMA_VERSION else None

    # ---- discovery ------------------------------------------------------
    def _slug_ok(self, slug: str) -> None:
        if self.known_slugs is not None and slug not in self.known_slugs:
            raise MLUnavailableError("Unknown city.", code="unknown_city")

    def metadata(self, slug: str) -> dict | None:
        self._slug_ok(slug)
        man = self.manifest()
        if not man or slug not in man.get("cities", {}):
            return None
        meta = self._read_json(self.dir / slug / "metadata.json")
        if not isinstance(meta, dict) or meta.get("schema_version") != SCHEMA_VERSION:
            return None
        if meta.get("features") != FEATURE_COLUMNS:
            return None  # feature schema drifted since training; refuse rather than mis-predict
        return meta

    def samples(self, slug: str) -> dict | None:
        if self.metadata(slug) is None:
            return None
        return self._read_json(self.dir / slug / "samples.json")

    def available_cities(self) -> dict[str, dict]:
        out: dict[str, dict] = {}
        man = self.manifest()
        if not man:
            return out
        for slug in man.get("cities", {}):
            try:
                meta = self.metadata(slug)
            except MLUnavailableError:
                continue
            if meta:
                out[slug] = {"models": list(meta["models"]), "horizons": meta["horizons"],
                             "model_version": meta["model_version"], "trained_at": meta["trained_at"]}
        return out

    # ---- loading ----------------------------------------------------------
    def load_bundle(self, slug: str, model: str) -> dict:
        self._slug_ok(slug)
        if model not in MODEL_NAMES:
            raise MLUnavailableError("Unknown model.", code="unknown_model")
        key = (slug, model)
        with self._lock:
            if key in self._bundles:
                self._bundles.move_to_end(key)
                return self._bundles[key]
            man, meta = self.manifest(), self.metadata(slug)
            if not man or not meta:
                raise MLUnavailableError("ML model not trained for this city.", code="model_not_trained")
            fname = f"{model}.joblib"
            expected = man["cities"][slug]["files"].get(fname)
            path = (self.dir / slug / fname).resolve()
            if expected is None or not path.is_file() or self.dir not in path.parents:
                raise MLUnavailableError("ML model not trained for this city.", code="model_not_trained")
            if _sha256(path) != expected:
                log.error("artifact integrity check failed for %s/%s", slug, fname)
                raise MLUnavailableError("Model artifact failed its integrity check and was not loaded.",
                                         code="artifact_integrity_failed")
            bundle = joblib.load(path)  # trusted: hash matched the manifest
            if (bundle.get("schema_version") != SCHEMA_VERSION or bundle.get("features") != FEATURE_COLUMNS
                    or bundle.get("city") != slug or bundle.get("model") != model):
                raise MLUnavailableError("Model artifact does not match the current feature schema; retrain.",
                                         code="schema_mismatch")
            self._bundles[key] = bundle
            while len(self._bundles) > self.cache_size:
                self._bundles.popitem(last=False)
                gc.collect()
            return bundle

    def cached_bundles(self) -> list[str]:
        return [f"{s}/{m}" for s, m in self._bundles]

    def predict_deltas(self, slug: str, model: str, row: pd.DataFrame, horizons: list[int]) -> dict[int, float]:
        """Predicted temperature CHANGE (deg C) for each horizon from one validated feature row."""
        bundle = self.load_bundle(slug, model)
        out: dict[int, float] = {}
        for h in horizons:
            est = bundle["estimators"].get(h)
            if est is None:
                raise MLUnavailableError(f"No {h}-hour model is available.", code="horizon_unavailable")
            out[h] = float(est.predict(row[FEATURE_COLUMNS])[0])
        return out


def build_live_row(history: pd.DataFrame, now_utc_hour: pd.Timestamp, *, max_age_hours: int) -> tuple[pd.DataFrame, pd.Timestamp]:
    """Create the single feature row for live inference from recent hourly data (UTC, tz-naive index).

    Never invents values: rows after `now` are discarded (provider forecasts are not observations), the issue time is the
    latest hour where every raw column is present, and any feature that still comes out NaN aborts the request.
    """
    missing_cols = [c for c in RAW_COLUMNS if c not in history.columns]
    if missing_cols:
        raise InsufficientDataError("Required input variables are missing.", details={"missing": missing_cols})
    h = history[RAW_COLUMNS].copy()
    h = h[~h.index.duplicated(keep="last")].sort_index()
    h = h[h.index <= now_utc_hour]  # no future information, ever
    if h.empty:
        raise InsufficientDataError("No recent observations are available.")
    h = h.reindex(pd.date_range(h.index.min(), h.index.max(), freq="h"))
    complete = h.notna().all(axis=1)
    if not complete.any():
        raise InsufficientDataError("No hour has a complete set of input variables.")
    issue_time = complete[complete].index.max()
    age = (now_utc_hour - issue_time) / pd.Timedelta(hours=1)
    if age > max_age_hours:
        raise InsufficientDataError(
            f"Input data is stale: the latest complete hour is {age:.0f} h old (limit {max_age_hours} h).",
            details={"latest_complete_hour_utc": str(issue_time), "age_hours": float(age)})
    h = h.loc[:issue_time]
    if len(h) < MIN_HISTORY_HOURS:
        raise InsufficientDataError(f"Need at least {MIN_HISTORY_HOURS} hours of history, got {len(h)}.")
    row = build_features(h).iloc[[-1]]
    bad = [c for c in FEATURE_COLUMNS if pd.isna(row.iloc[0][c])]
    if bad:
        raise InsufficientDataError("Some input values needed for the features are missing (gaps in recent data).",
                                    details={"missing_features": bad[:10]})
    return row, issue_time
