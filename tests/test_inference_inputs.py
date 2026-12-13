"""Live-inference inputs: staleness, gaps, no future data, and the UTC-grid train/serve consistency regression."""
import numpy as np
import pandas as pd
import pytest

from app.errors import InsufficientDataError
from app.ml.feature_engineering import FEATURE_COLUMNS, RAW_COLUMNS, build_features
from app.ml.inference import build_live_row
from tests.synth import make_city_frame

HIST = make_city_frame(days=20, seed=5)
NOW = HIST.index[-1]


def test_live_row_equals_training_features_for_the_same_hour():
    row, issue = build_live_row(HIST, NOW, max_age_hours=3)
    assert issue == NOW
    pd.testing.assert_frame_equal(row, build_features(HIST).iloc[[-1]], check_names=False)  # one code path: no train/serve skew


def test_future_hours_are_discarded_not_used():
    future = make_city_frame(days=20, seed=5, start=str(HIST.index[0]))
    extended = pd.concat([HIST, future.iloc[:48].set_axis(pd.date_range(NOW + pd.Timedelta(hours=1), periods=48, freq="h"))])
    row, issue = build_live_row(extended, NOW, max_age_hours=3)
    assert issue == NOW
    pd.testing.assert_frame_equal(row, build_features(HIST).iloc[[-1]], check_names=False)


def test_stale_inputs_are_refused_with_details():
    with pytest.raises(InsufficientDataError) as e:
        build_live_row(HIST, NOW + pd.Timedelta(hours=10), max_age_hours=3)
    assert "stale" in e.value.message.lower() and e.value.details["age_hours"] == pytest.approx(10)


def test_latest_incomplete_hour_is_skipped_but_never_invented():
    h = HIST.copy()
    h.loc[NOW, "pressure_msl"] = np.nan
    row, issue = build_live_row(h, NOW, max_age_hours=3)
    assert issue == NOW - pd.Timedelta(hours=1)  # falls back to the last complete hour
    assert not row.isna().any().any()


def test_internal_gaps_that_poison_features_abort():
    h = HIST.copy()
    h.loc[NOW - pd.Timedelta(hours=24), "temperature_2m"] = np.nan  # needed by temp_lag_24h
    with pytest.raises(InsufficientDataError) as e:
        build_live_row(h, NOW, max_age_hours=3)
    assert e.value.details["missing_features"]


def test_too_little_history_and_missing_columns():
    with pytest.raises(InsufficientDataError, match="at least"):
        build_live_row(HIST.iloc[-100:], NOW, max_age_hours=3)
    with pytest.raises(InsufficientDataError) as e:
        build_live_row(HIST.drop(columns=["cloud_cover"]), NOW, max_age_hours=3)
    assert e.value.details["missing"] == ["cloud_cover"]


def test_duplicate_and_unsorted_history_is_tolerated():
    messy = pd.concat([HIST.iloc[::-1], HIST.iloc[[5, 6]]])
    row, _ = build_live_row(messy, NOW, max_age_hours=3)
    pd.testing.assert_frame_equal(row, build_features(HIST).iloc[[-1]], check_names=False)


def test_utc_grid_regression_issue_time_and_hour_features_use_utc():
    """Regression: live inputs once sat on a local-hour grid (:30 UTC for India) while training used :00 UTC."""
    row, issue = build_live_row(HIST, NOW, max_age_hours=3)
    assert issue.minute == 0 and issue.tzinfo is None and issue.hour == NOW.hour
    assert row.iloc[0]["hour_sin"] == pytest.approx(np.sin(2 * np.pi * NOW.hour / 24))
    assert row.iloc[0]["hour_cos"] == pytest.approx(np.cos(2 * np.pi * NOW.hour / 24))


def test_raw_columns_cover_every_feature_input():
    assert set(RAW_COLUMNS) >= {"temperature_2m", "relative_humidity_2m", "pressure_msl", "wind_direction_10m"}
    assert len(FEATURE_COLUMNS) > len(RAW_COLUMNS)
