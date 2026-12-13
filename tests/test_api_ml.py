"""ML endpoints: support, prediction shapes, tracking, reconciliation, compare, metrics, failure modes.

Models here are trained on SYNTHETIC data (conftest) purely to exercise the code paths; no value below is a real accuracy claim.
"""
from datetime import datetime, timedelta, timezone

import httpx
import pandas as pd
import pytest

BLR = {"latitude": 12.97, "longitude": 77.59}
LONDON = {"latitude": 51.5, "longitude": -0.12}


def err(r, status, code):
    assert r.status_code == status, r.text
    assert r.json()["error"]["code"] == code, r.text
    return r.json()["error"]


def post_predict(client, **kw):
    return client.post("/api/predict", json={**BLR, **kw})


# ---- support -----------------------------------------------------------------------------------------------------

def test_support_for_trained_city_nearby_point_and_unsupported_locations(client):
    j = client.get("/api/predict/support", params={"lat": 12.97, "lon": 77.59}).json()
    assert j["supported"] and j["city"]["slug"] == "bengaluru" and j["horizons"] == [1, 6] and "random_forest" in j["models"]
    assert client.get("/api/predict/support", params={"lat": 13.0, "lon": 77.6}).json()["supported"]  # within the match radius
    far = client.get("/api/predict/support", params={"lat": 51.5, "lon": -0.12}).json()
    assert far["supported"] is False and "trained cities" in far["reason"] and far["city"] is None
    assert client.get("/api/predict/support", params={"lat": 14.5, "lon": 77.6}).json()["supported"] is False  # ~170 km away: never extrapolated


def test_configured_city_without_trained_artifacts_says_not_trained(client):
    j = client.get("/api/predict/support", params={"lat": 17.385, "lon": 78.4867}).json()  # Hyderabad: ML city, no artifacts in this test run
    assert j["supported"] is False and j["code"] == "model_not_trained" and "not trained" in j["reason"].lower()


def test_non_ml_configured_city_is_labelled_not_enabled(client):
    j = client.get("/api/predict/support", params={"lat": 13.0827, "lon": 80.2707}).json()  # Chennai
    assert j["supported"] is False and "not enabled" in j["reason"]


def test_cities_supported_and_model_catalogue(client):
    j = client.get("/api/cities/supported").json()
    by = {c["slug"]: c for c in j["cities"]}
    assert by["bengaluru"]["ml_trained"] and not by["hyderabad"]["ml_trained"] and not by["chennai"]["ml_enabled"]
    m = {x["id"]: x for x in client.get("/api/models").json()["models"]}
    assert {"persistence", "linear_regression", "decision_tree", "random_forest", "gradient_boosting", "xgboost"} <= set(m)
    assert m["xgboost"]["optional"] and not m["xgboost"]["available"]  # feature flag off by default
    assert m["random_forest"]["trained_in_cities"] == ["bengaluru"] and m["random_forest"]["how_it_works"]


# ---- predict -----------------------------------------------------------------------------------------------------

def test_predict_shapes_intervals_and_target_times(client, clean_db):
    j = post_predict(client, models=["random_forest", "linear_regression"], horizons=[1, 6]).json()
    assert len(j["predictions"]) == 4 and j["city"]["slug"] == "bengaluru"
    issue = datetime.strptime(j["issued_from"]["input_time_utc"], "%Y-%m-%dT%H:%M:%SZ")
    assert issue.minute == 0 and issue.second == 0, "issue hour must sit on the :00 UTC training grid"
    assert 0 <= (datetime.now(timezone.utc).replace(tzinfo=None) - issue).total_seconds() / 3600 <= 4
    for p in j["predictions"]:
        iv = p["interval"]
        assert iv["lower_c"] <= p["predicted_temp_c"] <= iv["upper_c"] and iv["level"] == 0.8 and "residual" in iv["method"]
        tgt = datetime.strptime(p["target_time_utc"], "%Y-%m-%dT%H:%M:%SZ")
        assert tgt - issue == timedelta(hours=p["horizon_h"]) and tgt.minute == 0
        assert p["target_time_local"].endswith(":30"), "India is UTC+05:30: local target hours land on :30"
        assert abs(p["predicted_temp_c"] - j["issued_from"]["temperature_c"]) < 15
        ev = p["evaluation"]
        assert ev["split"] == "chronological test set" and ev["mae_c"] > 0 and ev["r2"] < 1
    assert j["utc_offset_seconds"] == 19800 and any("not ML output" in n for n in j["notes"])


def test_predict_defaults_to_all_trained_horizons_and_random_forest(client, clean_db):
    j = post_predict(client).json()
    assert sorted({p["horizon_h"] for p in j["predictions"]}) == [1, 6] and {p["model"] for p in j["predictions"]} == {"random_forest"}


def test_predict_is_deterministic_for_the_same_input_hour(client, clean_db):
    a = post_predict(client, models=["random_forest"], horizons=[6]).json()["predictions"][0]["predicted_temp_c"]
    b = post_predict(client, models=["random_forest"], horizons=[6]).json()["predictions"][0]["predicted_temp_c"]
    assert a == b


@pytest.mark.parametrize("body,status,code", [
    ({"models": ["xgboost"]}, 409, "model_not_trained"),               # valid name, but not trained for this city
    ({"models": ["random_forest"], "horizons": [24]}, 400, "invalid_horizon"),
    ({"models": ["magic_forest"]}, 422, "validation_error"),
    ({"models": []}, 422, "validation_error"),
    ({"horizons": [0]}, 422, "validation_error"),
    ({"latitude": 99}, 422, "validation_error"),
    ({"unexpected": 1}, 422, "validation_error"),
])
def test_predict_rejects_bad_requests_cleanly(client, clean_db, body, status, code):
    err(post_predict(client, **body), status, code)


def test_predict_rejects_non_finite_json_coordinates(client, clean_db):
    r = client.post("/api/predict", content='{"latitude": NaN, "longitude": 77.59}', headers={"Content-Type": "application/json"})
    err(r, 422, "validation_error")


def test_predict_outside_trained_cities_is_a_409_not_a_guess(client, clean_db):
    e = err(client.post("/api/predict", json=LONDON), 409, "ml_unsupported_location")
    assert "trained cities" in e["message"]
    err(client.post("/api/predict", json={"latitude": 13.0827, "longitude": 80.2707}), 409, "ml_unsupported_location")  # Chennai: configured, not ML


def test_predict_with_ml_disabled_reports_it(client, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "enable_ml", False)
    assert client.get("/api/predict/support", params={"lat": 12.97, "lon": 77.59}).json()["supported"] is False
    err(post_predict(client), 409, "ml_disabled")
    err(client.get("/api/models/metrics", params={"city": "bengaluru"}), 409, "ml_disabled")


def test_stale_inputs_abort_the_prediction(client, clean_db, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "ml_max_input_age_hours", -1)  # nothing can be fresh enough
    e = err(post_predict(client), 422, "insufficient_input_data")
    assert "stale" in e["message"].lower()
    with clean_db.session() as s:
        assert s.query(clean_db.Prediction).count() == 0


def test_predict_when_upstream_fails_gives_clean_error_and_stores_nothing(client, clean_db, scene):
    scene(fail=True)
    r = post_predict(client)
    assert r.status_code in (502, 503) and "Traceback" not in r.text
    with clean_db.session() as s:
        assert s.query(clean_db.Prediction).count() == 0


# ---- tracking ------------------------------------------------------------------------------------------------------

def test_tracking_stores_once_per_issue_hour_and_respects_track_false(client, clean_db):
    j = post_predict(client, models=["random_forest"], horizons=[1, 6], track=False).json()
    assert j["tracking"]["state"] == "disabled"
    assert client.get("/api/predictions/history").json()["items"] == []
    first = post_predict(client, models=["random_forest"], horizons=[1, 6]).json()["tracking"]
    assert first["state"] == "ok" and first["stored_new"] == 2
    again = post_predict(client, models=["random_forest"], horizons=[1, 6]).json()["tracking"]
    assert again["stored_new"] == 0, "re-running within the same input hour must not create duplicates"
    h = client.get("/api/predictions/history").json()
    assert len(h["items"]) == 2 and {i["status"] for i in h["items"]} == {"pending"} and h["summary"]["pending"] == 2
    assert h["storage"]["persistent"] is False and "temporary" in h["storage"]["note"].lower()


def test_tracking_stores_only_what_it_needs_no_user_location(client, clean_db):
    post_predict(client, latitude=12.9716, longitude=77.5946)  # an exact user position
    cols = {c.name for c in clean_db.Prediction.__table__.columns}
    assert not ({"latitude", "longitude", "lat", "lon", "ip", "user_agent", "user_id"} & cols)
    item = client.get("/api/predictions/history").json()["items"][0]
    assert item["city"] == "bengaluru" and "latitude" not in item


def test_history_filters_and_validation(client, clean_db):
    post_predict(client, models=["random_forest", "linear_regression"], horizons=[1, 6])
    f = lambda **p: client.get("/api/predictions/history", params=p).json()["items"]
    assert len(f()) == 4 and len(f(model="linear_regression")) == 2 and len(f(horizon=6)) == 2 and len(f(status="verified")) == 0
    assert len(f(city="bengaluru", limit=1)) == 1
    err(client.get("/api/predictions/history", params={"model": "nope"}), 400, "unknown_model")
    err(client.get("/api/predictions/history", params={"city": "atlantis"}), 404, "unknown_city")
    assert client.get("/api/predictions/history", params={"status": "bogus"}).status_code == 422
    assert client.get("/api/predictions/history", params={"limit": 100000}).status_code == 422


# ---- reconcile (on-demand verification) -----------------------------------------------------------------------------

def _reference_from_fake(lat, lon, ts: pd.Timestamp) -> float:
    from app.config import get_settings
    d = ts.strftime("%Y-%m-%d")
    j = httpx.get(get_settings().open_meteo_archive_url, params={"latitude": lat, "longitude": lon, "start_date": d, "end_date": d,
                                                                 "hourly": "temperature_2m", "timezone": "GMT"}, timeout=5).json()["hourly"]
    return float(dict(zip(j["time"], j["temperature_2m"]))[ts.strftime("%Y-%m-%dT%H:00")])


def _insert(db, target: datetime, pred: float, horizon=6, provider=None, model="random_forest"):
    with db.session() as s:
        s.add(db.Prediction(city="bengaluru", model=model, model_version="synthetic", horizon_h=horizon, generated_at=target - timedelta(hours=horizon),
                            input_time=target - timedelta(hours=horizon), target_time=target, predicted_temp_c=pred, provider_temp_c=provider))
        s.commit()


def test_reconcile_verifies_old_rows_with_correct_errors_and_leaves_recent_ones_pending(client, clean_db):
    from app.cities import get_cities
    from app.config import get_settings
    now = pd.Timestamp(datetime.now(timezone.utc).replace(tzinfo=None)).floor("h")
    old = (now - pd.Timedelta(days=get_settings().archive_delay_days + 6)).to_pydatetime()
    _insert(clean_db, old, pred=30.0, provider=29.0)
    _insert(clean_db, (now + pd.Timedelta(hours=6)).to_pydatetime(), pred=28.0)  # future target: cannot be verified yet
    r = client.post("/api/predictions/reconcile")
    assert r.status_code == 200 and r.json()["verified"] == 1 and r.json()["pending"] == 1 and r.json()["state"] == "ok"
    c = get_cities()["bengaluru"]
    ref = _reference_from_fake(c.latitude, c.longitude, pd.Timestamp(old))
    items = {i["status"]: i for i in client.get("/api/predictions/history").json()["items"]}
    v = items["verified"]
    assert v["reference_temp_c"] == pytest.approx(ref, abs=0.01) and v["abs_error_c"] == pytest.approx(abs(30.0 - ref), abs=0.01)
    assert v["provider_abs_error_c"] == pytest.approx(abs(29.0 - ref), abs=0.01) and "ERA5" in v["reference_source"] and "not a station" in v["reference_source"]
    assert items["pending"]["abs_error_c"] is None and items["pending"]["reference_temp_c"] is None
    s = client.get("/api/predictions/history").json()["summary"]
    assert s["verified"] == 1 and s["mae_c"] == pytest.approx(abs(30.0 - ref), abs=0.01) and s["provider_mae_c"] == pytest.approx(abs(29.0 - ref), abs=0.01)
    assert client.post("/api/predictions/reconcile").json()["verified"] == 0  # idempotent


def test_reconcile_with_nothing_to_do_and_with_upstream_down(client, clean_db, scene):
    from app.config import get_settings
    assert client.post("/api/predictions/reconcile").json()["verified"] == 0
    old = (datetime.now(timezone.utc).replace(tzinfo=None, minute=0, second=0, microsecond=0) - timedelta(days=get_settings().archive_delay_days + 8))
    _insert(clean_db, old, pred=25.0)
    scene(fail=True)
    # Verify the fake archive endpoint itself returns clean 500 JSON (not a NameError crash) during outages.
    raw_archive = httpx.get(
        get_settings().open_meteo_archive_url,
        params={"latitude": 12.97, "longitude": 77.59, "start_date": old.date().isoformat(), "end_date": old.date().isoformat()},
        timeout=5,
    )
    assert raw_archive.status_code == 500 and raw_archive.json().get("error") is True
    j = client.post("/api/predictions/reconcile").json()
    assert j["verified"] == 0 and j["pending"] == 1 and j["errors"], "an upstream outage must leave rows pending and say why"
    assert "not reachable" in j["errors"][0].lower() and "traceback" not in j["errors"][0].lower()


def test_reconcile_token_protects_the_endpoint_when_configured(client, clean_db, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "reconcile_token", "s3cret-token")
    err(client.post("/api/predictions/reconcile"), 403, "forbidden")
    err(client.post("/api/predictions/reconcile", headers={"X-Reconcile-Token": "wrong"}), 403, "forbidden")
    assert client.post("/api/predictions/reconcile", headers={"X-Reconcile-Token": "s3cret-token"}).status_code == 200


# ---- compare ---------------------------------------------------------------------------------------------------------

def _cmp(client, cities, **kw):
    return client.post("/api/compare", json={"cities": [{"name": n, "latitude": a, "longitude": b} for n, a, b in cities], **kw})


def test_compare_mixes_trained_and_unsupported_cities_honestly(client):
    j = _cmp(client, [("Bengaluru", 12.97, 77.59), ("London", 51.5, -0.12), ("Dubai", 25.07, 55.17)]).json()
    blr, lon, dub = j["cities"]
    assert blr["ml"]["available"] and blr["ml"]["horizon_h"] == 6 and blr["ml"]["interval"]["lower_c"] <= blr["ml"]["predicted_temp_c"] <= blr["ml"]["interval"]["upper_c"]
    assert lon["ml"]["available"] is False and "trained cities" in lon["ml"]["reason"] and dub["ml"]["available"] is False
    assert all(c["aqi"] and 0 <= c["aqi"]["us_aqi"] <= 500 for c in j["cities"]) and all("temperature_c" in c for c in j["cities"])


def test_compare_without_ml_and_validation(client):
    j = _cmp(client, [("A", 12.97, 77.59), ("B", 19.07, 72.87)], include_ml=False).json()
    assert all(c["ml"]["available"] is False and "not requested" in c["ml"]["reason"] for c in j["cities"])
    assert _cmp(client, [("A", 12.97, 77.59)]).status_code == 422
    assert _cmp(client, [(f"C{i}", 10 + i, 70 + i) for i in range(5)]).status_code == 422
    assert _cmp(client, [("A", 12.97, 77.59), ("B", 95, 10)]).status_code == 422
    assert _cmp(client, [("A", 12.97, 77.59), ("B", 19.07, 72.87)], ml_model="nope").status_code == 422
    assert client.post("/api/compare", json={"cities": [{"name": "A", "latitude": 1, "longitude": 1, "extra": 1}, {"name": "B", "latitude": 2, "longitude": 2}]}).status_code == 422


# ---- metrics ---------------------------------------------------------------------------------------------------------

def test_metrics_summary_and_detail_expose_only_measured_values(client):
    summ = client.get("/api/models/metrics").json()
    assert summ["trained"] and {r["city"] for r in summ["rows"]} == {"bengaluru"} and len(summ["rows"]) == 6  # 3 models x 2 horizons
    assert all(r["r2"] < 1 and r["mae"] > 0 and "persistence_mae" in r and "val_mae" in r and "n_val" in r for r in summ["rows"])
    assert summ["summary"]["trained_models_count"] == 6 and summ["summary"]["supported_cities_count"] == 1
    assert summ["summary"]["historical_training_records"] > 0 and summ["summary"]["horizons"] == [1, 6]
    d = client.get("/api/models/metrics", params={"city": "bengaluru"}).json()
    assert d["trained"] and d["known_limitations"] and "reanalysis" in d["data"]["source"].lower()
    assert "accuracy" not in str(d).lower().replace("accuracy of", "")  # a single "accuracy %" figure is never reported
    s = client.get("/api/models/metrics", params={"city": "bengaluru", "include_samples": True}).json()["samples"]
    for model, hs in s.items():
        for h, series in hs.items():
            n = len(series["time_utc"])
            assert n > 0 and len(series["actual"]) == len(series["predicted"]) == len(series["persistence"]) == n


def test_metrics_errors_for_untrained_and_unknown_cities(client):
    err(client.get("/api/models/metrics", params={"city": "hyderabad"}), 409, "model_not_trained")
    err(client.get("/api/models/metrics", params={"city": "atlantis"}), 404, "unknown_city")


def test_metrics_say_model_not_trained_when_no_artifacts_exist(client, monkeypatch, tmp_path):
    from app.ml.inference import ModelRegistry
    from app.services import prediction_service as ps
    monkeypatch.setattr(ps, "_registry", ModelRegistry(tmp_path / "empty", known_slugs={"bengaluru"}))
    j = client.get("/api/models/metrics").json()
    assert j["trained"] is False and j["rows"] == [] and "not trained" in j["message"].lower()
    assert j["summary"]["trained_models_count"] == 0 and j["summary"]["supported_cities_count"] == 0
    assert client.get("/api/predict/support", params={"lat": 12.97, "lon": 77.59}).json()["code"] == "model_not_trained"
    err(post_predict(client), 409, "model_not_trained")
    assert client.get("/api/ready").json()["checks"]["ml_trained_cities"] == []
    assert client.get("/api/ready").json()["status"] == "degraded"


def test_insights_still_work_without_ml_artifacts(client, monkeypatch, tmp_path):
    from app.ml.inference import ModelRegistry
    from app.services import prediction_service as ps
    monkeypatch.setattr(ps, "_registry", ModelRegistry(tmp_path / "empty", known_slugs={"bengaluru"}))
    j = client.get("/api/insights", params={"lat": 12.97, "lon": 77.59}).json()
    assert j["insights"] and j["inputs"]["ml"] is False
    assert client.get("/api/weather/current", params={"lat": 12.97, "lon": 77.59}).status_code == 200  # live weather is independent of ML


def test_prediction_endpoint_is_rate_limited(client, clean_db, monkeypatch):
    from app.config import get_settings
    monkeypatch.setattr(get_settings(), "rate_limit_predict_per_min", 3)
    codes = [post_predict(client, track=False).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]
    r = post_predict(client, track=False)
    assert r.headers["retry-after"] and r.json()["error"]["code"] == "rate_limited"
