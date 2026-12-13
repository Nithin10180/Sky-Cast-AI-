"""Feature engineering: no leakage from the future, correct target alignment, schema safety."""
import numpy as np
import pandas as pd
import pytest

from app.ml.feature_engineering import (FEATURE_COLUMNS, MIN_HISTORY_HOURS, RAW_COLUMNS, assert_regular_hourly, build_features,
                                        diurnal_persistence, make_targets)
from tests.synth import make_city_frame

RAW = make_city_frame(days=40, seed=3)


def test_feature_columns_are_unique_and_complete():
    assert len(FEATURE_COLUMNS) == len(set(FEATURE_COLUMNS))
    feats = build_features(RAW)
    assert list(feats.columns) == FEATURE_COLUMNS and len(feats) == len(RAW)


def test_no_future_leakage_perturbing_everything_after_t_leaves_row_t_unchanged():
    base = build_features(RAW)
    t = RAW.index[600]
    changed = RAW.copy()
    after = changed.index > t
    changed.loc[after, :] = changed.loc[after, :] * 7.3 + 123.0  # wreck every future value
    again = build_features(changed)
    pd.testing.assert_frame_equal(base.loc[:t], again.loc[:t])  # rows up to and including t identical
    assert not base.loc[t + pd.Timedelta(hours=1)].equals(again.loc[t + pd.Timedelta(hours=1)])  # sanity: later rows do react


def test_features_react_to_the_past():
    t = RAW.index[600]
    changed = RAW.copy()
    changed.loc[t - pd.Timedelta(hours=24), "temperature_2m"] += 10
    assert build_features(changed).loc[t, "temp_lag_24h"] == pytest.approx(build_features(RAW).loc[t, "temp_lag_24h"] + 10)


def test_lag_and_rolling_values_are_exact():
    f = build_features(RAW)
    t = RAW.index[500]
    temp = RAW["temperature_2m"]
    assert f.loc[t, "temp_lag_1h"] == temp.loc[t - pd.Timedelta(hours=1)]
    assert f.loc[t, "temp_lag_168h"] == temp.loc[t - pd.Timedelta(hours=168)]
    assert f.loc[t, "temp_roll_mean_3h"] == pytest.approx(temp.loc[t - pd.Timedelta(hours=2):t].mean())
    assert f.loc[t, "temp_diff_6h"] == pytest.approx(temp.loc[t] - temp.loc[t - pd.Timedelta(hours=6)])


def test_first_complete_row_needs_a_full_week_of_history():
    f = build_features(RAW)
    first_complete = f.dropna().index[0]
    assert RAW.index.get_loc(first_complete) == MIN_HISTORY_HOURS - 1


def test_cyclical_encodings():
    f = build_features(RAW).dropna()
    assert np.allclose(f["hour_sin"] ** 2 + f["hour_cos"] ** 2, 1.0)
    assert np.allclose(f["wind_dir_sin"] ** 2 + f["wind_dir_cos"] ** 2, 1.0)
    midnight = f[f.index.hour == 0].iloc[0]
    assert midnight["hour_sin"] == pytest.approx(0, abs=1e-12) and midnight["hour_cos"] == pytest.approx(1)


@pytest.mark.parametrize("h", [1, 3, 6, 12, 24])
def test_forecast_target_alignment(h):
    tg = make_targets(RAW, h)
    temp = RAW["temperature_2m"]
    for i in (0, 100, 777):
        t = RAW.index[i]
        assert tg.loc[t, "target_temp"] == temp.iloc[i + h]
        assert tg.loc[t, "target_delta"] == pytest.approx(temp.iloc[i + h] - temp.iloc[i])
        assert tg.loc[t, "target_time"] == t + pd.Timedelta(hours=h)
    assert tg["target_temp"].iloc[-h:].isna().all() and tg["target_temp"].iloc[:-h].notna().all()  # no wrap-around / invented targets


def test_make_targets_rejects_bad_horizon():
    with pytest.raises(ValueError):
        make_targets(RAW, 0)


def test_diurnal_persistence_uses_only_the_past():
    t = RAW.index[400]
    temp = RAW["temperature_2m"]
    assert diurnal_persistence(RAW, 6).loc[t] == temp.loc[t + pd.Timedelta(hours=6 - 24)]  # = value 18 h before t
    assert diurnal_persistence(RAW, 24).loc[t] == temp.loc[t]  # h = 24 degenerates to plain persistence
    assert (diurnal_persistence(RAW, 6).dropna().index.min() - RAW.index.min()) == pd.Timedelta(hours=18)


def test_irregular_series_are_rejected():
    gap = RAW.drop(RAW.index[50])
    dup = pd.concat([RAW, RAW.iloc[[10]]]).sort_index()
    shuffled = RAW.sample(frac=1.0, random_state=0)
    for bad in (gap, dup, shuffled):
        with pytest.raises(ValueError):
            build_features(bad)
    with pytest.raises(ValueError):
        assert_regular_hourly(pd.Index([1, 2, 3]))


def test_missing_columns_are_rejected():
    with pytest.raises(ValueError, match="Missing raw columns"):
        build_features(RAW.drop(columns=[RAW_COLUMNS[0]]))
