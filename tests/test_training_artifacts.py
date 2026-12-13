"""Artifacts written by the offline training run: integrity, honest metadata, safe loading."""
import hashlib
import json
import shutil
from pathlib import Path

import pytest

from app.errors import MLUnavailableError
from app.ml.inference import ModelRegistry

SLUG = "bengaluru"


@pytest.fixture
def meta(synthetic_artifacts):
    return json.loads((synthetic_artifacts / SLUG / "metadata.json").read_text())


def test_manifest_hashes_match_files(synthetic_artifacts):
    man = json.loads((synthetic_artifacts / "manifest.json").read_text())
    files = man["cities"][SLUG]["files"]
    assert {"linear_regression.joblib", "decision_tree.joblib", "random_forest.joblib", "metadata.json", "samples.json"} <= set(files)
    for name, digest in files.items():
        assert hashlib.sha256((synthetic_artifacts / SLUG / name).read_bytes()).hexdigest() == digest


def test_metadata_is_honest(meta):
    s = meta["splits"]
    assert s["train"]["end"] < s["validation"]["start"] < s["validation"]["end"] < s["test"]["start"]  # chronological
    assert meta["horizons"] == [1, 6] and set(meta["models"]) == {"linear_regression", "decision_tree", "random_forest"}
    assert "reanalysis" in meta["data"]["source"].lower() and "station" in meta["data"]["source"].lower()  # ERA5 labelled correctly
    for h in ("1", "6"):
        base = meta["baselines"][h]["persistence"]
        assert base["mae"] > 0 and "diurnal_persistence" in meta["baselines"][h]
        for name, m in meta["models"].items():
            hm = m["horizons"][h]
            test = hm["metrics"]["test"]
            assert 0 < test["mae"] and test["r2"] < 0.9999, "a perfect or leaking score must never be reported"
            assert set(hm["metrics"]) == {"validation", "test"}  # selection on validation, final report on untouched test
            iv = hm["interval"]
            assert iv["lower_offset"] < 0 < iv["upper_offset"] and 0.5 < iv["empirical_test_coverage"] <= 1.0
            assert hm["skill_vs_persistence_mae_pct"] == pytest.approx(100 * (1 - test["mae"] / base["mae"]), abs=0.1)
            assert hm["walk_forward_cv"]["folds"] >= 2 and hm["walk_forward_cv"]["mae_mean"] > 0
    assert meta["known_limitations"], "limitations must ship with the results"


def test_registry_lists_loads_and_predicts(synthetic_artifacts):
    from app.ml.feature_engineering import FEATURE_COLUMNS, build_features
    from tests.synth import make_city_frame

    reg = ModelRegistry(synthetic_artifacts, cache_size=2, known_slugs={SLUG})
    assert SLUG in reg.available_cities() and reg.available_cities()[SLUG]["horizons"] == [1, 6]
    row = build_features(make_city_frame(days=30, seed=9)).dropna().iloc[[-1]]
    out = reg.predict_deltas(SLUG, "random_forest", row, [1, 6])
    assert set(out) == {1, 6} and all(abs(v) < 15 for v in out.values())
    assert list(row.columns) == FEATURE_COLUMNS


def test_registry_memory_cache_is_bounded(synthetic_artifacts):
    reg = ModelRegistry(synthetic_artifacts, cache_size=2, known_slugs={SLUG})
    for m in ("linear_regression", "decision_tree", "random_forest"):
        reg.load_bundle(SLUG, m)
    assert len(reg.cached_bundles()) == 2 and f"{SLUG}/linear_regression" not in reg.cached_bundles()  # LRU evicted


def test_tampered_artifact_is_refused(synthetic_artifacts, tmp_path):
    copy = tmp_path / "art"
    shutil.copytree(synthetic_artifacts, copy)
    with open(copy / SLUG / "random_forest.joblib", "ab") as fh:
        fh.write(b"tampered")
    reg = ModelRegistry(copy, known_slugs={SLUG})
    with pytest.raises(MLUnavailableError) as e:
        reg.load_bundle(SLUG, "random_forest")
    assert e.value.code == "artifact_integrity_failed"
    reg.load_bundle(SLUG, "decision_tree")  # untouched files still load


def test_missing_artifacts_mean_model_not_trained(tmp_path):
    reg = ModelRegistry(tmp_path / "nothing", known_slugs={SLUG})
    assert reg.available_cities() == {} and reg.metadata(SLUG) is None
    with pytest.raises(MLUnavailableError) as e:
        reg.load_bundle(SLUG, "random_forest")
    assert e.value.code == "model_not_trained"


def test_unknown_city_and_model_are_rejected(synthetic_artifacts):
    reg = ModelRegistry(synthetic_artifacts, known_slugs={SLUG})
    with pytest.raises(MLUnavailableError) as e1:
        reg.load_bundle("atlantis", "random_forest")
    assert e1.value.code == "unknown_city"
    with pytest.raises(MLUnavailableError) as e2:
        reg.load_bundle(SLUG, "../../etc/passwd")
    assert e2.value.code == "unknown_model"


def test_drifted_feature_schema_is_refused(synthetic_artifacts, tmp_path):
    copy = tmp_path / "art"
    shutil.copytree(synthetic_artifacts, copy)
    p = copy / SLUG / "metadata.json"
    m = json.loads(p.read_text()); m["features"] = m["features"][:-1]; p.write_text(json.dumps(m))
    man = json.loads((copy / "manifest.json").read_text())
    man["cities"][SLUG]["files"]["metadata.json"] = hashlib.sha256(p.read_bytes()).hexdigest()
    (copy / "manifest.json").write_text(json.dumps(man))
    assert ModelRegistry(copy, known_slugs={SLUG}).metadata(SLUG) is None  # refuses rather than mis-predicting


def test_app_has_no_upload_or_pickle_surface():
    root = Path(__file__).resolve().parent.parent / "app"
    text = "\n".join(p.read_text() for p in root.rglob("*.py"))
    assert "UploadFile" not in text and "File(" not in text and "pickle.loads" not in text
    assert text.count("joblib.load") == 1  # one audited load site, guarded by the SHA-256 manifest check
