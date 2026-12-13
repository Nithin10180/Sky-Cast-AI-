# ML methodology and integrity rules

What the code does (`app/ml/`), why, and what it does **not** claim. Every number the app shows comes from
`artifacts/<city>/metadata.json`, written by `scripts/train_models.py`. Nothing is typed in by hand.

## Task
Predict the 2 m air temperature **h hours ahead** for one city, at h ∈ {1, 3, 6, 12, 24}, issued every hour.
One **direct** model per (city, algorithm, horizon), no recursive rollout, so errors do not compound across steps.
Target is the **change** `T(t+h) − T(t)`; the forecast is `T(t) + predicted change`.

## Data
- Source: Open-Meteo Historical Weather API, which serves **ERA5 reanalysis**: a model-based reconstruction of the
  atmosphere, **not station observations**. It is labelled that way in the UI, the metadata and the exports.
- Downloaded hourly with `timezone=GMT`, so every row sits on a :00 UTC grid. Live inference requests the same UTC grid
  (`get_ml_history`), so the hour-of-day features mean the same thing in training and serving (a regression test pins this).
- Variables: temperature, relative humidity, dew point, mean-sea-level pressure, wind speed/direction, cloud cover,
  precipitation, shortwave radiation.
- Validation before training (`preprocessing.py`): regular hourly index, duplicate/gap handling reported in metadata,
  physical range checks, minimum rows per split (training aborts rather than silently training on too little).

## Features (`feature_engineering.py`)
Built **only from information available at the issue time `t`** (37 features): the current weather variables;
temperature lags (1, 3, 6, 12, 24, 48, 168 h); rolling mean (3/6/24 h) and standard deviation (6/24 h) of temperature;
temperature differences (1/3/6/24 h); humidity rolling means; pressure change (3/6/24 h); rainfall sums (6/24 h); cyclical
hour-of-day and month (sin/cos); wind direction as sin/cos. `FEATURE_COLUMNS` has a fixed order that is stored in the
artifact and re-checked at load (a mismatch refuses to load rather than mis-predicting).
A perturbation test changes *future* values and asserts that no feature for time `t` moves, which is how leakage is guarded.

## Splits and validation (`evaluate.py`, `train.py`)
- **Chronological** 70 / 15 / 15 train / validation / test. No random splitting anywhere.
- **Purge + embargo**: a training row is kept only if its *target time* is at least 24 h before the validation start
  (likewise validation vs test), so no training target sits at or after a later split's issue times.
- Hyper-parameters are chosen on the **validation** split only. The **test** split is scored once, after every choice.
- **Walk-forward cross-validation** (expanding window, `TimeSeriesSplit` with the same embargo) over train+validation is
  reported as an extra stability check (`walk_forward_cv` in metadata).

## Models
Persistence and *diurnal persistence* (same time of day from the latest known day) are **baselines**, always reported.
Algorithms: Linear Regression, Decision Tree, Random Forest (deliberately small: 40 trees, depth ≤ 12, leaf ≥ 30, to fit
free-tier memory), Gradient Boosting. XGBoost is optional (`requirements-ml.txt`, `ENABLE_XGBOOST`) and **was not
exercised in this project's test run**.

## Metrics
MAE, MSE, RMSE and R² on absolute temperature (°C) over the test split, per city, per horizon, per model, next to the
persistence baseline and a **skill score** `1 − MAE_model / MAE_persistence`. There is **no single "accuracy %"**: it is
not meaningful for a continuous target, and the app never shows one. A score that looks too good to be true (for example
R² ≥ 0.9999) is treated as a red flag for leakage: the test suite asserts it cannot occur in its own synthetic run, and
you should apply the same suspicion to your real results.

## Uncertainty
80 % interval = empirical quantiles (10th/90th percentile) of the **validation residuals**, added to the point forecast.
Coverage is then **re-measured on the untouched test split** and stored (`empirical_test_coverage`). It is an
empirical range under the conditions of that period, **not a guarantee**.

## Artifacts and safety
`artifacts/manifest.json` stores a SHA-256 for every file. The loader verifies the hash **before** `joblib.load`
(joblib is pickle-based), refuses unknown city/model names (so a request cannot build a path), and exists in exactly one
place in the code. There is no upload endpoint; only files produced by the training script are loaded. A memory-bounded
LRU keeps at most `MODEL_CACHE_SIZE` (default 2) model bundles in RAM.

## Known limitations (also stored in every `metadata.json`)
1. **Train/serve shift.** Models learn from ERA5; live inputs come from the forecast API's recent analysis/best-match
   models. They are close but not identical.
2. **Two years of data** means each season is seen once or twice and the test split is only the most recent months.
   Extreme events and seasonal turning points are under-represented. Use more years (`--years 5`) for a stronger study.
3. **Single-city models**, trained for five cities. Other places get live weather and the provider forecast only, and the
   UI says so; the model is never extrapolated.
4. **`--refit-full`** refits the chosen hyper-parameters on train+validation for deployment. The reported test metrics and
   intervals then describe the *train-only* fit, not the deployed fit (metadata records `deployed_model_fit`). The default
   (no flag) keeps evaluated and deployed models identical.
5. Verification compares forecasts to **ERA5**, which lags real time by ~5 days, so a prediction can be verified about
   6 days after its target time. It measures agreement with reanalysis, not with a weather station.
