# DEVELOPMENT_STATUS.md — SkyCast AI Implementation & Audit Tracker

Last updated: 2026-12-14 (`v1.0.0`)

## Initial Project Condition
- Extracted from `SkyCast-AI.zip` (142 files) into the active workspace (`c:\Users\91934\OneDrive\Desktop\rag_project`).
- Core FastAPI backend (19 API routes), 12 Jinja + vanilla-JS pages, vendored Chart.js/Leaflet/Lucide/fonts, SQLite/PostgreSQL tracking layer, offline ML training/evaluation CLIs, Dockerfile, `render.yaml`, and 215-test pytest suite were present.
- `artifacts/` contained only `artifacts/README.md` (no real trained models or `manifest.json`), `data/` contained only `.gitkeep`, and `docs/RESULTS.md` / `docs/figures/` did not yet exist.
- Local `.git` repository initialized inside the project directory with a clean baseline commit before edits.
- `.venv` created on Windows using Python 3.12.10 (`C:\Users\91934\AppData\Local\Programs\Python\Python312\python.exe`). `.env` created from `.env.example` (`NOMINATIM_CONTACT` left blank; no secrets).

## Baseline Verification (before fixes, `requirements-dev.txt` only)
- `python -m pip check`: `No broken requirements found.`
- `python -m compileall -q app scripts tests`: passed (exit 0).
- `node --check` on all non-vendor JS files: passed (`JS_CHECK_OK`).
- `python -m pytest` (with `NO_PROXY=127.0.0.1,localhost`): **210 passed, 1 failed, 4 skipped**.
  - Skipped: 3 live tests (`SKYCAST_LIVE=1`), 1 evaluation report test (`matplotlib` not yet installed).
  - Failed: `tests/test_api_weather.py::test_health_ready_config` (`TypeError: '>' not supported between instances of 'NoneType' and 'int'` on Windows because `app/routers/system.py:rss_mb()` only checked Linux `/proc/self/status`).

## Problems Identified & Fixes Applied
1. **Windows `/api/ready` memory reporting (`app/routers/system.py`)**
   - *Fix:* Added Windows `GetProcessMemoryInfo` (`WorkingSetSize` via `ctypes` Win32 API) fallback when `/proc/self/status` is absent.
2. **Missing module-level `JSONResponse` import (`tests/fake_upstream.py`, `tests/test_api_ml.py`)**
   - *Fix:* Moved `from fastapi.responses import JSONResponse` to module level in `tests/fake_upstream.py` so `/v1/archive` outage responses return clean 500 JSON, and strengthened `test_reconcile_with_nothing_to_do_and_with_upstream_down`.
3. **Evaluation CLI test compatibility with generated `docs/RESULTS.md` (`tests/test_cli_pipeline.py`)**
   - *Fix:* Verified `--out` does not create/modify `docs/RESULTS.md` (preserving existing repo `docs/RESULTS.md`) and updated `reconcile_predictions.py --help` DB check to isolate via temp `DATABASE_URL` even after local `data/skycast.db` exists.
4. **Loopback proxy resilience in tests (`tests/conftest.py`)**
   - *Fix:* Ensured `127.0.0.1,localhost` are included in `NO_PROXY` / `no_proxy` inside `tests/conftest.py`.
5. **Coordinate NaN/Inf validation consistency (`app/schemas.py`, `tests/test_api_ml.py`)**
   - *Fix:* Added `allow_inf_nan=False` to `Lat` and `Lon` Pydantic `Field` definitions and added `test_predict_rejects_non_finite_json_coordinates`.
6. **Windows `ProactorEventLoop` reuse crash in `scripts/live_smoke_test.py` (`app/http.py`, `scripts/live_smoke_test.py`)**
   - *Fix:* Tracked running event loop in `app/http.py` so `httpx.AsyncClient` recreates cleanly across loops, and wrapped `TestClient` in `with` context inside `scripts/live_smoke_test.py`.
7. **Frontend polish, cache-busting, and mobile layout (`app/main.py`, `scripts/build_static.py`, `app/templates/base.html`, `app/static/css/app.css`, `app/static/js/core/{geolocate,shell}.js`, `app/static/js/pages/{overview,map}.js`)**
   - *Fix:* Added content-hashed `?v=<version>-<hash>` static asset query string, dev `Cache-Control: no-cache` on `/static/`, `r.label` reverse-geocode fallback, unit-switch pin updates on `/` and `/map`, `aria-expanded` drawer tracking, vertically stacked autocomplete `.opt-name`/`.opt-sub`, single-line mobile topbar `#locate-btn`, and right clearance between `.hero-place` and `.hero-art`.

## Real Historical Data & ML Training Completed
- Downloaded 2 years of real Open-Meteo ERA5 hourly reanalysis (`2024-12-07` to `2026-12-06` UTC) for all 5 ML cities:
  - `bengaluru`, `hyderabad`, `mumbai`, `kurnool`, `vijayawada`: **17,520 rows each** (`0` duplicates, `0` gap rows, `0.0` missing fraction, `0` out-of-range values).
- Trained **100 real forecasting models** (`5 cities × 4 algorithms × 5 horizons [1, 3, 6, 12, 24 h]`) + persistence & diurnal persistence baselines; saved SHA-256 manifest (`artifacts/manifest.json`), metadata, and samples (**14,985,413 bytes / 14.29 MiB** across 32 files verified locally and on GitHub, largest file `2.52 MiB` / `2,645,813` bytes).
- Generated `docs/RESULTS.md` and 31 evaluation figures in `docs/figures/`.

## Runtime Memory & Live Verification
- `SKYCAST_LIVE=1 python -m pytest -m live -ra`: **3 passed, 237 deselected, 0 failed** (`18.76s` against live Open-Meteo APIs). Baseline `scripts/live_smoke_test.py`: **6/6 PASS**. Live MET Norway fallback verified end-to-end against `api.met.no` (Bengaluru 48h/7d bundle + all 10 `get_snapshots` cities returning live temperatures).
- Offline test suite (`python -m pytest -ra`): **242 passed, 3 skipped, 0 failed** (`3` skips = opt-in `SKYCAST_LIVE=1` tests). Also verified `pip check` (`0` broken deps), `compileall` (exit `0`), `node --check` (29 ES modules + `sw.js`), live Render endpoints (`/api/ready`, `/api/weather/*`, `/api/compare`, `/api/models/metrics`), live global Photon + Open-Meteo search across `12` world regions & weather/timezone retrieval, and `1440×900` + `390×844` Chromium QA across `/`, `/map`, `/compare`, `/hourly`, `/daily`, `/settings`, and `/intelligence/{adaptive-ai,trust,assistant}` (`0` new console errors, `0` HTTP `>=400`, zero mobile overflow).
- Windows RSS memory (`/api/ready` -> `memory_rss_mb`): **`56.0–62.1 MB` resting**, **`179.1 MB`** immediately after live 20-prediction Bengaluru inference (`ML_CACHE=2` holding `bengaluru/random_forest` + `bengaluru/gradient_boosting`), and **`200.5–238.7 MB` peak** under concurrent 365-day analytics + multi-city ML load (well below the 512 MB Render Free limit).
- Pre-deploy Chromium QA (`http://localhost:8000/`): all 13 top-level pages + `/intelligence` + all 12 dedicated `/intelligence/*` routes loaded cleanly (`HTTP 200`, `0` console errors, `0` HTTP `>=400` responses, `0` broken visible images or links; minor note: `/` renders 4 hidden `<img src="">` tags and `/map` renders 9 hidden `<img src="">` placeholder tags while unpopulated), desktop `1440x900` + mobile `390x844` / `360x800` had `0` horizontal overflow, `#sound-btn` sound enable/resume & mute persistence verified across `/hourly` → `/map` → `/daily`, and scene preview (`sunny`/`thunderstorm`) + `Return to Live Weather` (`#fx-preview-reset`) verified.

## Deployment Compatibility & Bundle Measurements (Vercel Hobby vs Render Free + Supabase Free)
- **GitHub Sync & Live Hosting (`https://github.com/Nithin10180/Sky-Cast-AI-` · `https://sky-cast-ai.onrender.com/`):** Published on `main` (v1.0.0 release candidate + worldwide location upgrade verified locally, `.env` and SQLite files excluded). `Dockerfile`, `render.yaml`, and `app/main.py` perform zero model retraining during build or startup.
- **Static Vercel Frontend (`scripts/build_static.py`):** **4.94 MB** (`5,175,518 bytes`, 87 files across 25 pre-rendered HTML pages + `sw.js` + `vercel.json`) — fits effortlessly on Vercel Hobby CDN (`100 GB` transfer, `1M` requests).
- **Full FastAPI Python on Vercel Hobby (compatibility audit):** `requirements.txt` runtime packages in `.venv` (`344.17 MB`, dominated by `scipy` `128.83 MB`, `pandas` `69.26 MB`, `numpy` `51.70 MB`, `scikit-learn` `40.72 MB`) + `artifacts/` (`14.29 MiB`) + `app/`/`scripts/` (`4.65 MB`) totals **~363.11 MB** locally. This fits Vercel's **500 MB** Python uncompressed limit (note: exceeds legacy 250 MB Node limits), **provided** `docs/`/`tests/`/`data/` are excluded, **however**: (a) Vercel's root filesystem is **read-only** (`/var/task`), so default `sqlite:///.../data/skycast.db` causes `init_db()` to log a warning and `/api/ready` to report `status: "degraded"` unless `DATABASE_URL` (Supabase) or `ENABLE_TRACKING=false` is set; (b) serverless functions lose shared in-memory caches/rate-limits across cold containers; and (c) pandas/scikit-learn cold imports can burn Vercel Hobby's **4 Active CPU-hours/month** quota. **Recommendation:** Keep **Render Free (`render.yaml` / `Dockerfile`)** as primary host + optional **Vercel Hobby static CDN** + **Supabase Free (`DATABASE_URL`)** if persistent prediction tracking is desired.

## External Blockers / Remaining Manual Actions
- **Docker Desktop engine (`dockerDesktopLinuxEngine`)** is not running locally (`docker info` failed), so container image build/run was not executed.
- **Mocked geolocation permission override / denied simulation** is unsupported in the built-in `webview_browser` context API; real `#locate-btn` click was verified and denied `#geo-help-modal`/timeout/unavailable paths were audited in `geolocate.js`/`shell.js` and tested in Node ESM.
- **Docker build only:** Final `v1.0.0` release changes pushed to `main` (triggering Render Free deploy); local Docker Desktop remained stopped so container image execution stayed untested locally.

## Phase Progress
- [x] Phase 1: Repository extraction, environment setup, full code audit, baseline tests, critical fixes
- [x] Phase 2: `requirements-ml.txt` verification and full offline test suite green
- [x] Phase 3: Live Open-Meteo API verification (`live_smoke_test.py` + `SKYCAST_LIVE=1`)
- [x] Phase 4: Real 2-year ERA5 download, 100-model training, `docs/RESULTS.md` + 31 figures, live inference
- [x] Phase 5: Browser verification across all 12 pages, desktop + mobile responsiveness, UI polish fixes
- [x] Phase 6: Atmospheric Sky & Web Audio Upgrade (`background.js`, `audio.js`, `scenes.css`, `app.css`, `store.js`, `shell.js`, Settings Weather Experience + 11-scene Preview, geocoding search ranking/country filter)
- [x] Phase 7: Browser screenshot verification (Sunny, Heavy Rain, Thunderstorm branching bolt, Clear Night), sound/preview controls, `390x844` mobile layout, final checks (`pip check`, `compileall`, `node --check`, `216 passed, 3 skipped` pytest)
- [x] Phase 8: SkyCast Intelligence Hub & 12 Dedicated Views (`feat/intelligence-hub` branch off `086e955`): `/intelligence` Overview Hub + category tabs + 3 expandable sidebar categories + 12 dedicated routes (`/intelligence/*` supporting direct load, reload, Back/Forward, breadcrumbs), header fullscreen `#header-fullscreen-btn` + shared Immersive Mode, compact `Export` menus, Adaptive/Trust/Explainable/Scoreboard/Planner/Replay/Anomaly visual upgrades, lazy loading, 25-page `build_static.py`, Chromium QA (`0` errors, `199 MB` RSS), docs, and `234 passed, 3 skipped` pytest verification
- [x] Phase 9: Pre-Deployment Verification, GitHub Sync (`main` + `feat/intelligence-hub` at `https://github.com/Nithin10180/Sky-Cast-AI-`), Asset/Licence & Vercel/Render/Supabase Compatibility Audit
- [x] Phase 10: Production Open-Meteo `429` Shared-IP Resilience Fix (`http.py` cooldown circuit breaker, `past_days=1` live bundle, `30 min` ML cache, keyless CC BY 4.0 MET Norway fallback, `sessionStorage` emergency cache, and `overview.js`/`shell.js` deduplication; merged/pushed to `main` at `970229d` and deployed on Render Free)
- [x] Phase 11: Global High-Accuracy Location Behaviour & Default FX Correction (`a26911d` pushed to `main`: Bengaluru default, explicit high-accuracy geolocation, worldwide locality resolution, and `high` default animation intensity)
- [x] Phase 12: Final `v1.0.0` Worldwide Location, Map, Weather Accuracy & Portfolio Release Upgrade (Komoot Photon OSM + Open-Meteo hybrid search across suburbs/stations/villages/landmarks/admins, `#geo-help-modal` denied-permission UX, interactive `/map` search/click popup/recenter, MET Norway global timezones + NOAA solar times, isolated `ml_cache`, missing-value Assistant honesty, curated `docs/screenshots/`, updated docs, and full regression QA)
- [x] Phase 13: Final commit & push of verified `v1.0.0` location & portfolio upgrade to `main`

## Recent Intelligence Hub, Navigation & PWA Notes (`feat/intelligence-hub`)
- Reorganized `/intelligence` into a compact Discovery Hub (with Overview / Predict & Understand / Plan Your Day / Explore Weather tabs and verified counts `100 / 5 / 87,600 / 5`) plus 12 dedicated `/intelligence/*` SSR+SPA views sharing `intelligence.html` and `intelligence.js` cleanly with breadcrumbs, source/limitation footers, feature-specific CSV/Print exports, and expandable nested sidebar groups persisted in `localStorage["skycast.intel_nav"]`.
- Extended existing endpoints cleanly without increasing OpenAPI path count (`19`): `/api/weather/forecast` (`hours <= 168`, `scene`, `wind_direction_deg`, `is_day`), `/api/weather/historical` (`include_hourly=true` <= 14d validated before upstream call), `/api/models/metrics` (`val_mae`, `n_val`, and `summary` stats).
- Fixed bugs surfaced during test & browser verification: `ui_scene()` receiving `weather_info["scene"]` + parsed datetimes in `forecast_payload()`, dev `no-store` + one-time per-hash `Clear-Site-Data: "cache"` and `sw.js` `v2` cleanup preventing stale ES sub-module imports, removing `@view-transition` (`AbortError`), `.sidebar` `visibility: hidden` when closed on mobile, `.stat-pill` overflow wrapping, `appCtx.current.current` nested payload access, and `document.body.appendChild(stage)` portal so Immersive Weather Mode spans full `(0, 0, 1440, 900)` viewport.

## Recent Atmospheric & Audio Upgrade Details
- Replaced simple particle streaks with unified ~30 FPS Canvas 2D engine (`app/static/js/core/background.js`) using pre-baked cirrus/cumulus/storm cloud and feathered ray sprites (`dpr <= 1.5`, hidden-tab pause, reduced-motion static frame support).
- Added bundled open-licensed weather soundscapes in [`app/static/audio/`](app/static/audio/LICENSES.md) (`birds.ogg`, `light-rain.ogg`, `heavy-rain.ogg`, `thunderclap.wav` normalized 8.6 s excerpt, `wind.ogg`, `night-crickets.ogg`, ~3.0 MB total) with `DynamicsCompressorNode`, per-scene `BiquadFilterNode` smoothing, continuous flowing Gaussian light streams along 8 diagonal sunlight beams (`sprites.rayPulse` + `rayCloudFactor()`), gliding optical flares, automatic periodic thunderstorm thunder (`scheduleAutoThunder()`), `tryAutoResumeAudio()` same-origin audio continuation + mute persistence across pages, `#pop-sound-test`, and `216 passed, 3 skipped` tests.
- Added topbar `#sound-btn` / `#sound-pop`, `#preview-pill` (`Return to Live Weather`), Weather Experience toggles, 11-scene preview presets, and `country_code` / relevance ranking in `GET /api/location/search`.
