"""The offline CLIs end to end (download -> train -> evaluate) against the local fake upstream.

Synthetic data: this proves the pipeline works and fails cleanly, NOT that any model forecasts well.
"""
import json
import os
import subprocess
import sys
from pathlib import Path

import pandas as pd
import pytest

ROOT = Path(__file__).resolve().parent.parent


def run(script: str, *args: str) -> subprocess.CompletedProcess:
    return subprocess.run([sys.executable, str(ROOT / "scripts" / script), *args], env=os.environ.copy(), cwd=ROOT,
                          capture_output=True, text=True, timeout=300)


@pytest.fixture(scope="module")
def pipeline(tmp_path_factory, upstream):
    work = tmp_path_factory.mktemp("cli")
    d = run("download_data.py", "--cities", "bengaluru", "--years", "1", "--out", str(work / "raw"))
    assert d.returncode == 0, d.stdout + d.stderr
    t = run("train_models.py", "--cities", "bengaluru", "--fast", "--models", "linear_regression", "decision_tree", "--horizons", "1", "6",
            "--cv-folds", "2", "--n-jobs", "1", "--data-dir", str(work / "raw"), "--artifacts-dir", str(work / "art"))
    assert t.returncode == 0, t.stdout + t.stderr
    return work, d, t


def test_download_writes_utc_hourly_csv_with_provenance(pipeline):
    work, d, _ = pipeline
    df = pd.read_csv(work / "raw" / "bengaluru.csv", parse_dates=["time_utc"], index_col="time_utc")
    assert 8700 <= len(df) <= 8800 and df.index.is_monotonic_increasing and (df.index.minute == 0).all()
    assert df.index.to_series().diff().dropna().eq(pd.Timedelta(hours=1)).all()
    meta = json.loads((work / "raw" / "bengaluru.meta.json").read_text())
    assert meta["city"] == "bengaluru" and meta["rows"] == len(df) and "temperature_2m" in meta["variables"]


def test_second_download_reuses_the_cache_instead_of_calling_the_api_again(pipeline):
    work, _, _ = pipeline
    r = run("download_data.py", "--cities", "bengaluru", "--years", "1", "--out", str(work / "raw"))
    assert r.returncode == 0 and "skipping" in r.stdout


def test_training_output_is_verified_loadable_and_honest(pipeline):
    from app.ml.inference import ModelRegistry
    work, _, t = pipeline
    assert "persistence" in t.stdout and "skill" in t.stdout
    reg = ModelRegistry(work / "art", known_slugs={"bengaluru"})
    info = reg.available_cities()["bengaluru"]
    assert info["horizons"] == [1, 6]
    meta = reg.metadata("bengaluru")
    assert set(meta["models"]) == {"linear_regression", "decision_tree"} and meta["fast_mode"] is True
    assert meta["splits"]["train"]["end"] < meta["splits"]["test"]["start"]


def test_evaluation_report_is_generated_from_the_artifacts(pipeline):
    pytest.importorskip("matplotlib"), pytest.importorskip("seaborn")
    work, _, _ = pipeline
    repo_results = ROOT / "docs" / "RESULTS.md"
    before = repo_results.read_bytes() if repo_results.exists() else None
    r = run("evaluate_models.py", "--artifacts-dir", str(work / "art"), "--data-dir", str(work / "raw"), "--out", str(work / "out" / "figures"))
    assert r.returncode == 0, r.stdout + r.stderr
    assert len(list((work / "out" / "figures").glob("bengaluru_*.png"))) >= 5
    md = (work / "out" / "RESULTS.md").read_text()
    assert "reanalysis" in md and "Persistence baseline" in md and "test split" in md
    after = repo_results.read_bytes() if repo_results.exists() else None
    assert after == before, "the test run must never modify or create docs/RESULTS.md in the repo"


def test_clis_fail_cleanly_on_bad_input(tmp_path):
    bad = run("download_data.py", "--cities", "atlantis", "--out", str(tmp_path))
    assert bad.returncode != 0 and "Unknown city" in (bad.stdout + bad.stderr) and "Traceback" not in bad.stderr
    nodata = run("train_models.py", "--cities", "hyderabad", "--fast", "--data-dir", str(tmp_path), "--artifacts-dir", str(tmp_path / "a"))
    assert nodata.returncode != 0 and "download_data.py" in (nodata.stdout + nodata.stderr)
    empty = run("evaluate_models.py", "--artifacts-dir", str(tmp_path / "none"), "--data-dir", str(tmp_path), "--out", str(tmp_path / "o"))
    try:
        import matplotlib, seaborn  # noqa: F401
        expected = "train_models.py"       # extras present: the artifacts are what is missing
    except ImportError:
        expected = "requirements-ml.txt"   # extras absent: a clear install hint, never a traceback
    assert empty.returncode != 0 and expected in empty.stdout and "Traceback" not in empty.stderr
    help_env = os.environ.copy()
    help_db = tmp_path / "help_check.db"
    help_env["DATABASE_URL"] = f"sqlite:///{help_db}"
    help_res = subprocess.run([sys.executable, str(ROOT / "scripts" / "reconcile_predictions.py"), "--help"],
                              env=help_env, cwd=ROOT, capture_output=True, text=True, timeout=60)
    assert help_res.returncode == 0
    assert not help_db.exists(), "--help must not touch the database"
