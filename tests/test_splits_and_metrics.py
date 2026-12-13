"""Chronological, purged splits; metric maths; empirical intervals; skill vs baseline."""
import numpy as np
import pandas as pd
import pytest

from app.ml import evaluate as ev

IDX = pd.date_range("2024-01-01", periods=24 * 400, freq="h")


@pytest.mark.parametrize("h", [1, 6, 24])
def test_splits_are_chronological_disjoint_and_not_random(h):
    m = ev.chronological_split(IDX, h)
    tr, va, te = (np.flatnonzero(m[k]) for k in ("train", "validation", "test"))
    assert not (m["train"] & m["validation"]).any() and not (m["train"] & m["test"]).any() and not (m["validation"] & m["test"]).any()
    assert tr.max() < va.min() and va.max() < te.min()  # strictly ordered in time
    for block in (tr, va, te):  # each split is one contiguous block: a random split would be scattered
        assert (np.diff(block) == 1).all()


@pytest.mark.parametrize("h,embargo", [(1, 24), (6, 24), (24, 24), (24, 48)])
def test_purging_no_target_crosses_a_boundary(h, embargo):
    m = ev.chronological_split(IDX, h, embargo_hours=embargo)
    val_start, test_start = ev.split_boundaries(IDX)
    target = IDX + pd.Timedelta(hours=h)
    emb = pd.Timedelta(hours=embargo)
    assert (target[m["train"]] < val_start - emb).all()
    assert (target[m["validation"]] < test_start - emb).all()
    assert (IDX[m["test"]] >= test_start).all()
    # the gap really exists: last train issue time + horizon is at least `embargo` before the first validation row
    assert val_start - IDX[m["train"]].max() >= pd.Timedelta(hours=h) + emb


def test_invalid_split_arguments():
    with pytest.raises(ValueError):
        ev.split_boundaries(IDX, val_frac=0.5, test_frac=0.4)
    with pytest.raises(ValueError):
        ev.split_boundaries(IDX[:50])


def test_regression_metrics_known_values():
    m = ev.regression_metrics([1.0, 2.0, 3.0], [1.0, 2.0, 5.0])
    assert m["n"] == 3 and m["mae"] == pytest.approx(2 / 3) and m["mse"] == pytest.approx(4 / 3)
    assert m["rmse"] == pytest.approx(np.sqrt(4 / 3)) and m["r2"] == pytest.approx(1 - 4 / 2)


def test_perfect_prediction_and_constant_target():
    assert ev.regression_metrics([1, 2, 3], [1, 2, 3])["r2"] == pytest.approx(1.0)
    assert ev.regression_metrics([2, 2, 2], [1, 2, 3])["r2"] is None  # R² undefined: reported as missing, not faked


def test_metrics_ignore_non_finite_pairs():
    m = ev.regression_metrics([1.0, np.nan, 3.0], [1.0, 5.0, np.inf])
    assert m["n"] == 1 and m["mae"] == 0.0


def test_residual_interval_covers_about_its_nominal_level_on_fresh_data():
    rng = np.random.default_rng(0)
    calib, fresh = rng.normal(0, 1.3, 5000), rng.normal(0, 1.3, 5000)
    iv = ev.residual_interval(calib, 0.8)
    assert iv["lower_offset"] < 0 < iv["upper_offset"] and iv["n_calibration"] == 5000
    cov = ev.interval_coverage(fresh, np.zeros_like(fresh), iv["lower_offset"], iv["upper_offset"])
    assert cov == pytest.approx(0.8, abs=0.03)


def test_interval_coverage_exact_and_empty():
    assert ev.interval_coverage([0, 1, 2, 3], [0, 0, 0, 0], -0.5, 1.5) == 0.5
    assert ev.interval_coverage([np.nan], [1.0], -1, 1) is None


def test_skill_vs_baseline():
    assert ev.skill_vs_baseline(0.5, 1.0) == pytest.approx(50.0)
    assert ev.skill_vs_baseline(2.0, 1.0) == pytest.approx(-100.0)  # worse than persistence shows as negative
    assert ev.skill_vs_baseline(0.5, 0.0) is None and ev.skill_vs_baseline(None, 1.0) is None
