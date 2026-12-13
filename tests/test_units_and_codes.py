"""Unit conversions, compass labels, WMO weather-code interpretation and UI scene mapping."""
from datetime import datetime, timedelta

import pytest

from app import units
from app.services import weather_codes as wc


def test_celsius_fahrenheit_known_points():
    assert units.c_to_f(0) == 32 and units.c_to_f(100) == 212 and units.c_to_f(-40) == -40
    assert units.f_to_c(32) == 0 and units.f_to_c(212) == 100


@pytest.mark.parametrize("c", [-60.0, -12.5, 0.0, 21.7, 38.9, 55.0])
def test_celsius_fahrenheit_round_trip(c):
    assert units.f_to_c(units.c_to_f(c)) == pytest.approx(c)


def test_other_unit_conversions():
    assert units.kmh_to_mph(100) == pytest.approx(62.1371, abs=1e-3)
    assert units.mph_to_kmh(units.kmh_to_mph(37.5)) == pytest.approx(37.5)
    assert units.mm_to_inches(25.4) == pytest.approx(1.0)
    assert units.hpa_to_inhg(1013.25) == pytest.approx(29.92, abs=0.01)


def test_conversions_pass_none_through():
    for fn in (units.c_to_f, units.f_to_c, units.kmh_to_mph, units.mm_to_inches, units.hpa_to_inhg, units.degrees_to_compass):
        assert fn(None) is None


@pytest.mark.parametrize("deg,label", [(0, "N"), (90, "E"), (180, "S"), (225, "SW"), (247, "WSW"), (350, "N"), (360, "N"), (-90, "W")])
def test_compass(deg, label):
    assert units.degrees_to_compass(deg) == label


def test_wmo_descriptions_and_day_night_icons():
    assert wc.describe(0, True)["description"] == "Clear sky"
    assert wc.describe(0, True)["icon"] != wc.describe(0, False)["icon"]
    assert wc.describe(95)["scene"] == "thunder" and wc.describe(61)["scene"] == "rain" and wc.describe(73)["scene"] == "snow"
    assert 95 in wc.thunder_codes() and 61 not in wc.thunder_codes()


def test_missing_and_unknown_codes_are_labelled_honestly():
    assert wc.describe(None)["description"] == "Unavailable"
    assert wc.describe("not a code")["code"] is None
    unknown = wc.describe(12345)
    assert "Unknown" in unknown["description"] and unknown["code"] == 12345


def test_ui_scene_mapping():
    noon = datetime(2026, 6, 1, 12, 0)
    rise, sset = noon.replace(hour=6), noon.replace(hour=18)
    assert wc.ui_scene("thunder", True, noon, rise, sset) == "thunderstorm"
    assert wc.ui_scene("rain", True, noon, rise, sset) == "rain"
    assert wc.ui_scene("clear", True, noon, rise, sset) == "sunny"
    assert wc.ui_scene("partly", True, noon, rise, sset) == "partly-cloudy"
    assert wc.ui_scene("partly", False, noon.replace(hour=23), rise, sset) == "partly-cloudy-night"
    assert wc.ui_scene("clear", False, noon.replace(hour=23), rise, sset) == "clear-night"
    assert wc.ui_scene("clear", True, rise + timedelta(minutes=10), rise, sset) == "sunrise"
    assert wc.ui_scene("clear", True, sset - timedelta(minutes=10), rise, sset) == "sunset"
    assert wc.ui_scene("rain", True, rise + timedelta(minutes=10), rise, sset) == "rain"
    assert wc.ui_scene("thunder", True, sset - timedelta(minutes=10), rise, sset) == "thunderstorm"
    assert wc.ui_scene("clear", True, None, None, None) in {"sunny", "clear-night"}
