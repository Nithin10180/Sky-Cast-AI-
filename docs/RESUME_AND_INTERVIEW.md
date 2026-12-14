# Resume text and interview notes

Everything below is limited to what was **implemented and verified** (see README → "Status" and [RESULTS.md](RESULTS.md)).
All forecast-accuracy numbers below come directly from the offline evaluation on real ERA5 data in `docs/RESULTS.md`. Do not say "deployed" until you have deployed it and have a URL that works.

## Resume entry

**SkyCast AI - Live Weather Forecasting & Analytics Platform** | Python, FastAPI, scikit-learn, pandas, SQLAlchemy, JavaScript, Chart.js, Leaflet

- Built a full-stack weather platform: FastAPI backend (19 REST endpoints), a 13-page vanilla-JS & PWA web app (Chart.js, Leaflet, Web Audio, Canvas 2D), and the centralized **SkyCast Intelligence** hub (`/intelligence`) with 3 expandable sidebar categories and 12 dedicated views (`/intelligence/*`) featuring adaptive lowest-val-MAE model selection, empirical 80% trust intervals, Chart.js global feature importance, 9-activity scheduling, deterministic zero-LLM Weather Assistant, Future/ERA5 Time Machine sky replay, and full-viewport Immersive Mode — designed for free tiers only (₹0 hosting/API cost).
- Engineered a leakage-safe ML pipeline for 1-24 h temperature forecasts across 5 Indian cities (100 models on 2 years of hourly ERA5 reanalysis, 17,520 rows/city): direct per-horizon Linear/Decision Tree/Random Forest/Gradient Boosting models, chronological purged splits, walk-forward CV, persistence baselines and residual-quantile 80% intervals; verified by a leakage-perturbation test and per-split metric tests.
- Cut 6 h test MAE versus persistence from 3.796 °C to 0.768 °C (+79.8%) in Bengaluru, 3.353 °C to 0.781 °C (+76.7%) in Hyderabad, 3.708 °C to 0.951 °C (+74.3%) in Kurnool, and 3.087 °C to 0.814 °C (+73.6%) in Vijayawada with Random Forest, and from 3.152 °C to 0.720 °C (+77.2%) in Mumbai with Gradient Boosting (honest 24 h gains of +3.1% to +7.5% over persistence).
- Designed for a 512 MB / 0.1 CPU host: single worker, TTL+LRU cache with single-flight and stale-on-error, bounded model cache, SHA-256-verified artifact loading (14.3 MB total), per-IP rate limiting; measured 200.5–238.7 MB RSS locally on Windows under real Open-Meteo + multi-city ML inference and 24 concurrent requests.
- Built a 245-test pytest suite (`242` offline tests + `3` opt-in live Open-Meteo API tests; `242 passed, 3 skipped` in default offline runs, covering API contracts, Photon OSM + Open-Meteo global hybrid search, upstream outage/quota handling with MET Norway CC BY 4.0 global TZ & NOAA solar times, tamper refusal, train/serve UTC-grid regression, PWA/CSP headers, docs-vs-code checks), plus an on-demand prediction-verification loop that scores stored forecasts against reanalysis.

Keywords (ATS): Python, FastAPI, REST API, scikit-learn, pandas, NumPy, time-series forecasting, feature engineering, walk-forward validation, data leakage prevention, model evaluation, joblib, SQLAlchemy, SQLite/PostgreSQL, pytest, caching, rate limiting, Docker, Render, JavaScript (ES modules), Chart.js, Leaflet, CI-ready testing.

## 60-second explanation

"SkyCast AI shows live weather for any place and adds my own ML temperature forecasts for five Indian cities. The
forecasts are direct models for 1, 3, 6, 12 and 24 hours, trained offline on two years of ERA5 data and compared with a
persistence baseline, so I can show whether they add anything. The server only loads hash-verified model files. It runs
on free tiers, so I designed around a 512 MB, 0.1-CPU host: one worker, caching with stale-on-error, and bounded model
memory. It also stores each forecast and later verifies it against the reference data, and it says 'ML model not
trained' or 'not available here' instead of guessing."

## Questions to expect

**Why predict the temperature change instead of the temperature?** Temperature is dominated by the daily and seasonal
cycle, so a model that copies the current value already scores a high R². Predicting `T(t+h) − T(t)` removes that, so
the error that is left measures real skill, and persistence becomes the natural baseline.

**How did you prevent leakage?** Features use only data at or before the issue time; splits are chronological with a
24 h purge so no training target falls after a later split starts; hyper-parameters are tuned on validation only and
test is scored once; a test perturbs future values and asserts no feature moves. I also treat a near-perfect R² as a bug.

**Why not report an accuracy percentage?** It is a regression task; accuracy is undefined. I report MAE/RMSE/R² next to
persistence and a skill score, and the interval coverage measured on the test split.

**What are the weaknesses?** Two years of ERA5 means seasons are seen once or twice and the test set is only the latest
months. Training uses reanalysis but live inputs come from the forecast API (small distribution shift). Verification
compares with ERA5, not stations, and ERA5 lags about five days. Single-city models. I list these in the app and docs.

**Why direct multi-horizon models, not one recursive model?** Recursive rollouts feed errors back in; direct models
avoid compounding and let each horizon pick its own hyper-parameters, at the cost of training five models per city.

**How do intervals work, and can you trust them?** 10th/90th percentiles of validation residuals added to the point
forecast; coverage is re-measured on test. They are empirical for that period, not guarantees.

**How did you stay inside a free tier?** Training is offline; artifacts are small (about 13 MB for five cities, 4
algorithms x 5 horizons) and committed; a size-limited forest; one worker; model LRU of two bundles; 10-minute upstream
cache with single-flight so concurrent users share one upstream call; stale data (labelled) when Open-Meteo is down or
rate-limited; on-demand verification instead of a paid worker. COSTS.md lists every service and its limits.

**What about security?** No secrets or keys exist; joblib is pickle-based, so the loader checks a SHA-256 manifest
before loading and there is no upload endpoint; strict CSP with no inline scripts; inputs validated; errors never leak
internals; the browser's location is rounded, kept in sessionStorage, never written to the database, and access logging is off in the container so coordinates in URLs are not logged.

**What bug taught you something?** Live inputs once sat on the local-hour grid (:30 UTC in India) while training used
:00 UTC, which would have silently shifted hour-of-day features. I fixed it by requesting the same UTC grid for both and
added a regression test.

**What would you do next?** Train on five years, add more stations/cities, compare with the provider forecast over a
longer verified window, try quantile models for intervals, and add a scheduled verification once a free scheduler is chosen.

## Using Antigravity (or any agent) on this repo
1. Open the folder; tell the agent to read `AGENTS.md` first (rules: zero cost, no fabricated metrics, no leakage).
2. Good first tasks: "run the training commands in README and paste the generated RESULTS.md numbers into the README results section"; "deploy with docs/DEPLOYMENT.md and record `memory_rss_mb` from `/api/ready`"; "add a test for X"; "try XGBoost behind `ENABLE_XGBOOST`".
3. Require it to finish with `python -m pytest` output and to update `COSTS.md` for any new service.
