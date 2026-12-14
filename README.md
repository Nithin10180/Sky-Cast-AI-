# SkyCast AI - Intelligent Live Weather Forecasting & Analytics Platform

## 🚀 Live Demo

[![Launch SkyCast AI](https://img.shields.io/badge/Launch-SkyCast%20AI-2ea44f?style=for-the-badge&logo=render&logoColor=white)](https://sky-cast-ai.onrender.com/)

🌐 **Live Website:** https://sky-cast-ai.onrender.com/

> Hosted on Render Free. The first request may take longer
> after a period of inactivity.

Live weather for any place on Earth, plus **offline-trained machine-learning temperature forecasts** (1, 3, 6, 12 and
24 hours ahead) for five Indian cities, historical analytics, air quality, a model-evaluation dashboard and on-demand
verification of its own past predictions. Built to run on **free tiers only (₹0)**: FastAPI + vanilla JS, no paid API,
no API keys, no LLM calls (insights are rule-based).

- ML cities: **Bengaluru, Hyderabad, Mumbai, Kurnool, Vijayawada**. Chennai, New Delhi, Kolkata, Pune and Ahmedabad are configured but not ML-enabled. Every other place gets live weather and the provider forecast only, and the app says so.
- Amber in the UI = **SkyCast ML**; blue = **external provider (Open-Meteo)**. They are never mixed.
- Historical data is **ERA5 reanalysis, not station observations.**

## Status: what is verified and what is not

| Area | Status |
|---|---|
| **GitHub repository** | Both `main` (verified baseline `60e5315`, 216 files) and `feat/intelligence-hub` (complete Intelligence Hub release, 222 files) pushed cleanly to [Nithin10180/Sky-Cast-AI-](https://github.com/Nithin10180/Sky-Cast-AI-) with `.env` excluded |
| Backend (19 API routes), 13 top-level pages + 12 dedicated Intelligence views (`/intelligence/*`), error handling, caching, rate limiting, tracking, PWA | Implemented and verified in automated tests and live browser runs (all 25 page routes, desktop `1440x900` + mobile `390x844` / `360x800`) |
| Offline training pipeline, artifact integrity, live inference | Trained and verified on **real 2-year ERA5 data** (`2024-12-07` to `2026-12-06` UTC, 17,520 rows/city) for all 5 ML cities (100 estimators across 20 `.joblib` files + 10 JSON metadata/samples + manifest = **14.29 MiB / 14,985,413 bytes** across 32 files in `artifacts/`, all SHA-256 verified) |
| **ML results on real data** | Generated in [docs/RESULTS.md](docs/RESULTS.md) and 31 charts in `docs/figures/` from the real saved artifacts |
| Live calls to the real Open-Meteo APIs | Verified (`SKYCAST_LIVE=1 python -m pytest -m live` **3/3 PASS** in `22.88s`, plus live 20-prediction Bengaluru inference) |
| Local browser verification (Chromium) | Pre-deploy audit across all 13 top-level pages + `/intelligence` + all 12 dedicated `/intelligence/*` views, 3 expandable sidebar groups, Back/Forward navigation, Export menus, audio enable/continuation/mute persistence (`/hourly` → `/map` → `/daily`), Sunny/Thunderstorm scene preview toggle & restore, and `390x844` / `360x800` responsive layouts passed with `0` console errors and `0` HTTP `>=400` responses |
| Dockerfile, `render.yaml`, real Render / Supabase / Vercel deployments, live PostgreSQL | Audited (`test_build_static.py` + bundle measurements: `4.94 MB` static `dist/` vs `~363.1 MB` monolithic Python serverless estimate), **not runtime-deployed** (Docker Desktop engine not running locally; live Render/Supabase/Vercel deploy awaits authorization). Steps in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) |
| Static Vercel bundle | Built cleanly via `scripts/build_static.py` (87 files, **4.94 MB**, 25 rendered HTML pages, verified in `test_build_static.py`); not deployed to live Vercel |
| XGBoost (optional) | Not exercised (`ENABLE_XGBOOST=false` by default) |

## Real-data model results (summary)

Full per-city tables, walk-forward CV, and figures live in [docs/RESULTS.md](docs/RESULTS.md). Metrics are scored once on the chronological test split (`2026-08-20` to `2026-12-06`, 24 h embargo) on absolute temperature (°C) against ERA5 reanalysis:

| City | 1 h best MAE (vs persistence) | 6 h best MAE (vs persistence) | 12 h best MAE (vs persistence) | 24 h best MAE (vs persistence) |
|---|---|---|---|---|
| **Bengaluru** | RF `0.339 °C` (`0.777`, +56.4%) | RF `0.768 °C` (`3.796`, +79.8%) | LR `0.887 °C` (`5.251`, +83.1%) | LR/GB `0.885 °C` (`0.928`, +4.6%) |
| **Hyderabad** | RF `0.290 °C` (`0.679`, +57.3%) | RF `0.781 °C` (`3.353`, +76.7%) | LR `0.832 °C` (`4.594`, +81.9%) | RF `0.808 °C` (`0.850`, +5.0%) |
| **Mumbai** | RF `0.293 °C` (`0.674`, +56.6%) | GB `0.720 °C` (`3.152`, +77.2%) | LR `0.728 °C` (`4.215`, +82.7%) | LR `0.693 °C` (`0.725`, +4.4%) |
| **Kurnool** | RF `0.352 °C` (`0.762`, +53.9%) | RF `0.951 °C` (`3.708`, +74.3%) | LR `0.998 °C` (`5.065`, +80.3%) | GB `0.965 °C` (`0.995`, +3.1%) |
| **Vijayawada** | RF `0.351 °C` (`0.682`, +48.6%) | RF `0.814 °C` (`3.087`, +73.6%) | RF `0.962 °C` (`4.188`, +77.0%) | LR `0.971 °C` (`1.050`, +7.5%) |

## Test results (verified on Windows Python 3.12.10)

| Check | Result |
|---|---|
| `python -m pytest -ra` (offline fake upstream, `requirements-dev.txt` + `requirements-ml.txt`) | **240 passed, 3 skipped, 0 failed** (`3` skips = opt-in `SKYCAST_LIVE=1` live-API tests; includes `429` cooldown, MET Norway fallback, and high-accuracy locality tests) |
| `$env:SKYCAST_LIVE="1"; python -m pytest -m live -ra` | **3 passed, 237 deselected, 0 failed** in `18.76s` against real Open-Meteo APIs (plus live MET Norway fallback `10/10` city verification) |
| `python scripts/live_smoke_test.py` | **6/6 PASS** (`health`, `search`, `current`, `forecast`, `air quality`, `map markers`, prior baseline pass) |
| `python -m pip check` · `compileall` · `node --check` · `artifacts/manifest.json` SHA-256 check | All passed (`0` broken dependencies, `0` JS errors, **100/100** estimators & 10 metadata JSONs SHA-256 verified) |
| Pre-deploy browser QA across all 13 pages + `/intelligence` + 12 `/intelligence/*` (`http://localhost:8000`) | `0` console errors, `0` HTTP `>=400` responses, desktop `1440x900` + mobile `390x844` / `360x800` verified, resting RSS `56.0–62.1 MB` / active post-ML RSS `179.1 MB` (prior concurrent peak `238.7 MB`) |
| **Not run** | Docker container build/run (Docker Desktop engine not running), remote Render/Supabase/Vercel live deploy, XGBoost |


## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (vanilla JS, Chart.js, Leaflet, PWA SW)"]
    UI[13 pages] -->|fetch /api/*| API
    GEO[Geolocation - kept in sessionStorage only] --> UI
  end
  subgraph Server["FastAPI - single Uvicorn worker"]
    API[Routers] --> SVC[Services: weather, air quality, insights, analytics, prediction]
    SVC --> CACHE[(TTL + LRU cache, single-flight, stale-on-error)]
    SVC --> REG[Model registry: SHA-256 check, LRU of 2 bundles]
    SVC --> DB[(SQLite or Supabase Postgres: prediction tracking)]
  end
  CACHE --> OM[Open-Meteo: forecast, archive ERA5, geocoding, air quality]
  SVC --> NOM[Nominatim reverse geocoding, cached, 1 req/s]
  UI --> OSM[OSM tiles]
  subgraph Offline["Your computer - never on the host"]
    DL[download_data.py] --> TR[train_models.py] --> ART[(artifacts/ + manifest.json)]
  end
  DL --> OM
  ART -. committed to git .-> REG
```

## Quick start (Windows PowerShell; needs Python 3.12 or newer)

```powershell
py -3.13 -m venv .venv
.\.venv\Scripts\Activate.ps1          # if blocked: Set-ExecutionPolicy -Scope Process Bypass
pip install -r requirements-dev.txt
Copy-Item .env.example .env           # then set NOMINATIM_CONTACT=you@example.com to enable place names
uvicorn app.main:app --reload         # http://localhost:8000   (API docs: /docs)
```
Live weather, charts, map, analytics, air quality and compare work immediately. The ML pages show "ML model not trained" until you train.

## Get real data and train (offline, your computer)

```powershell
pip install -r requirements-ml.txt                              # adds matplotlib, seaborn, pyarrow
python scripts/download_data.py --cities all-ml --years 2       # ERA5 hourly, ~10 API calls, saved in data/raw
python scripts/train_models.py  --cities all-ml                 # Linear, Tree, Forest, Gradient Boosting + baselines
python scripts/evaluate_models.py                               # docs/figures/*.png and docs/RESULTS.md (real numbers only)
```
Useful options: `--cities bengaluru --fast` (quick smoke run), `--models linear_regression random_forest`,
`--horizons 1 6 24`, `--years 5` (more data, stronger study), `--n-jobs 2`.
Then `git add artifacts` and deploy. On the 2-core sandbox, synthetic data of the same size trained one city
(4 algorithms x 5 horizons, walk-forward CV) in about 3.5 minutes; your real time depends on your machine and network.

## Tests

```powershell
python -m pytest                                   # no internet needed; upstream is a local fake server
$env:SKYCAST_LIVE="1"; python -m pytest -m live    # optional: 3 checks against the real Open-Meteo API
```
The suite covers: unit conversions and WMO codes; leakage (perturbing future data must not move any feature); target
alignment; purged chronological splits; metric values; interval coverage; artifact hashing, tamper refusal and "not
trained" behaviour; stale/incomplete inputs; the UTC-grid regression; cache TTL, stale-on-error and single-flight; rate
limiting; every API route (shapes, bad input, upstream outage, quota, stale data); prediction tracking, duplicate
protection and reconciliation against the reference data; compare; CSP/headers and no-inline-script on every page;
frontend asset integrity, licences and attribution; no hard-coded secrets; the Vercel bundle; deployment files.
**ML tests train on synthetic data, so they prove the code paths, not forecast skill.**

## Measured memory (Render free tier allows 512 MB)

Measured locally on Windows (Python 3.12.10, one Uvicorn worker, `--no-access-log`, `MODEL_CACHE_SIZE=2`) with the **real trained models** (5 cities × 4 algorithms × 5 horizons, 14.3 MB on disk) against the **real Open-Meteo APIs** (`WorkingSetSize` via `/api/ready` → `memory_rss_mb`):

| After | Windows local (real models + real Open-Meteo) | Linux sandbox baseline (synthetic models) |
|---|---:|---:|
| Start-up, idle | **200.5 MB** | 200 MB |
| Live weather, forecast, air quality, insights for 5 cities | **228.5 MB** | 233 MB |
| ML predictions for all 5 cities × 4 algorithms × 5 horizons | **222.1 MB** | 234 MB |
| 365-day analytics (JSON + CSV) and 4-city comparison | **231.7 MB** | 237 MB |
| 24 concurrent mixed requests (final `/api/ready`) | **238.7 MB** | 245 MB |

Both measurements stay well below the 400 MB target and Render's 512 MB limit, though Render's Linux container figure may differ. **Read `memory_rss_mb` from `/api/ready` on your deployed service and treat that as the real production number.**

CPU matters more than RAM on Render's free plan (0.1 CPU). CPU time per request, measured the same way:
current weather 1 ms (cached) / 4 ms (miss); ML prediction 23 ms; 366-day analytics 45 ms (miss) / 30 ms (hit); HTML page
1 ms. Start-up needs about 1.4 CPU-seconds and the first prediction after a cold start 0.13. If a 0.1-CPU instance is
fully throttled, wall time can be up to roughly ten times these figures (an *estimate*, not a measurement on Render).

## Deploy

[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md): **Render Free** web service (`render.yaml`, recommended single-service Docker host with `512 MB RAM` and persistent process caches), optional **Supabase Free** (`DATABASE_URL` PostgreSQL — required only if prediction tracking must survive Render restarts/Vercel ephemeral disks), and optional **Vercel Hobby** (`scripts/build_static.py` outputs **4.94 MB** / 87 files static CDN frontend; full Python serverless `app/` + `artifacts/` + `requirements.txt` measures **~363.11 MB** locally against Vercel's 500 MB Python uncompressed limit, faces read-only `/var/task` SQLite restrictions, and competes with Vercel Hobby's **4 Active CPU-hours/month** on cold starts). Costs and free limits per service: [COSTS.md](COSTS.md).

## API (OpenAPI at `/docs`)

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/weather/current` · `/forecast` · `/map-markers` | Live conditions · provider forecast (not ML) · temperature for every configured city |
| GET | `/api/weather/historical` | ERA5 analytics (JSON), optional 14-day hourly replay (`include_hourly=true`), or raw CSV (`format=csv`) |
| GET | `/api/insights` | Rule-based, informational insights with the numbers they are based on |
| GET | `/api/air-quality` | US AQI, pollutants, 24 h trend (CAMS model estimates) |
| GET | `/api/location/search` · `/reverse` | City search (Open-Meteo) · cached reverse geocoding (Nominatim) |
| GET | `/api/predict/support` · POST `/api/predict` | Is ML available here? · ML forecasts with 80 % interval and test-set context |
| GET | `/api/predictions/history` · POST `/api/predictions/reconcile` | Stored forecasts and their verification · verify pending ones now |
| GET | `/api/models` · `/api/models/metrics` · `/api/cities/supported` | Model explanations · measured metrics from training · ML coverage |
| POST | `/api/compare` | Up to four cities side by side |
| GET | `/api/health` · `/api/ready` · `/api/config` | Liveness · readiness and memory · client config |

Errors always look like `{"error": {"code", "message", "details"}}`.

## How the ML is kept honest

Direct per-horizon models on the temperature *change*; features use only information available at issue time;
chronological purged splits with a 24 h embargo; hyper-parameters picked on validation, test scored once; walk-forward
CV; every result shown next to a persistence baseline and a skill score; 80 % intervals from validation residuals with
coverage re-measured on test; model files loaded only after a SHA-256 check; no upload endpoint; no single "accuracy %".
Details and caveats: [docs/ML_METHODOLOGY.md](docs/ML_METHODOLOGY.md).

## SkyCast Intelligence Hub (`/intelligence`)

Unifies advanced ML interpretability, rule-based planning, and sky timeline playback inside one central route linked from the sidebar and Overview (`"Go beyond the forecast."`):

- **Predict & Understand:** **SkyCast Adaptive AI** (auto-picks lowest validation-MAE model per city/horizon with rationale), **SkyCast Trust** (empirical 80% validation-residual intervals & held-out coverage), **Explainable AI** (interactive global feature-importance Chart.js bar chart + issuance context), and **Forecast Scoreboard** (SkyCast ML vs persistence baseline & Open-Meteo spread + ERA5 verification status).
- **Plan Your Day:** **Activity Planner** (continuous windows across 9 outdoor/daily activities), **Weather Assistant** (deterministic zero-LLM Q&A over live weather & ML metadata), **Personal Comfort Score** (`localStorage` preference weights with non-medical disclaimer), and **Smart Packing Assistant** (destination search + checklists within Open-Meteo's 7-day forecast horizon).
- **Explore & Export:** **Future Weather Replay** (`168h` single-fetch sky/audio playback with `Return to Live Weather`), **Weather Time Machine** (historical ERA5 UTC hourly replay), **Weather Anomaly Detection** (departures relative to recent ERA5 reference periods), **Immersive Weather Mode** (fullscreen viewport sky + ambient sound), downloadable **CSV / Print reports**, and an installable **PWA manifest + network-first offline fallback service worker** (`/sw.js`).

## Atmospheric sky, Web Audio & tuning guide

All visual atmospheres and optional ambient audio execute client-side with zero external assets (`₹0` extra bandwidth):

- **Sky & lighting ([`app/static/css/scenes.css`](app/static/css/scenes.css), [`app/static/js/core/background.js`](app/static/js/core/background.js)):** Multi-stop CSS sky gradients cross-fade over ~1.1 s while Canvas 2D (`~30 FPS`, `dpr <= 1.5`, pauses on hidden tabs and switches to a static sky frame under reduced motion) renders wispy cirrus clouds, sunlit upper-right core/halo, 7 feathered diagonal sunlight rays, 5 optical lens flare reflections, cloud-cover sun occlusion, 3-depth wind-tilted rain + optional rain-on-glass beads, recursive branching lightning bolts, moon + twinkling stars, snow, fog, and golden-hour sunrise/sunset.
- **Weather audio ([`app/static/js/core/audio.js`](app/static/js/core/audio.js), [`app/static/audio/`](app/static/audio/LICENSES.md)):** Single `AudioContext` routed through a soft `DynamicsCompressorNode`, **OFF by default**, initialized only after clicking `#sound-btn` or the Weather Sounds switch in Settings (25% initial volume). Plays 6 locally bundled open-licensed recordings (`birds.ogg`, `light-rain.ogg`, `heavy-rain.ogg`, `thunderclap.wav`, `wind.ogg`, `night-crickets.ogg`, ~3.0 MB total, zero external runtime calls) with seamless looping, rain-ducked thunder strikes towering over downpours, cross-page one-tap resume, `#pop-sound-test` trigger inside the sound popover, and procedural Web Audio fallback.
- **Weather Experience & Preview (`/settings`):** Toggle animations, intensity (`Low`/`Medium`/`High`), sun rays, lens flares, rain-on-glass, lightning branches, sound volume, thunder audio, and preview all 11 weather scenes in isolation without affecting live weather, location, predictions, or ML metrics.

| To tune | Where to edit |
|---|---|
| Sun position (`sunPosition()` `x`/`y`/`scale`) | [`app/static/js/core/background.js`](app/static/js/core/background.js) |
| Sun brightness, ray alpha/count & lens flare opacity | `drawSunAndRays()` & `drawLensFlares()` in [`app/static/js/core/background.js`](app/static/js/core/background.js) |
| Sky gradient palette & hero card glass glow | `body[data-scene=...]` tokens in [`app/static/css/scenes.css`](app/static/css/scenes.css) |
| Cloud count / speed, rain density, lightning interval | `buildSceneEntities()` & `drawLightning()` in [`app/static/js/core/background.js`](app/static/js/core/background.js) |
| Default audio volume or optional licensed `.mp3` tracks | `DEFAULT_WEATHER_FX` in [`store.js`](app/static/js/core/store.js) & `OPTIONAL_AUDIO_SOURCES` in [`audio.js`](app/static/js/core/audio.js) (`/static/audio/*.mp3`) |

## Privacy

The browser's location is rounded to 2 decimals (about 1 km), kept in that tab's `sessionStorage` only, and sent to this
API as query parameters. The server's database stores no coordinates, IP address or user id, and the Docker command turns
off Uvicorn's access log so those query strings are not written to host logs. (Running `uvicorn` locally prints access
logs unless you add `--no-access-log`.) There are no analytics or tracking scripts.

## Known limitations

- Models are trained on two years of ERA5 reanalysis (`2024-12-07` to `2026-12-06` UTC), which covers each season twice and leaves only `2026-08-20` to `2026-12-06` in the held-out test split; models are single-city; live inputs come from the forecast API while training used ERA5 (small train/serve shift).
- Verification compares with ERA5 (about 5 days delayed), not with weather stations.
- Render free tier: 0.1 CPU, sleeps after 15 min idle (about 1 min wake), temporary disk. Details: [docs/FREE_HOSTING_LIMITATIONS.md](docs/FREE_HOSTING_LIMITATIONS.md).
- Open-Meteo's free tier is for non-commercial use; this is a portfolio project.
- The map shows live temperatures, not radar or satellite imagery.
- Per-IP rate limiting is in-memory and best-effort.
- Rule-based insights and ML forecasts are informational, **not official warnings**.

## Repository map

`app/` backend + frontend · `scripts/` data/training/evaluation/reconcile/static-build CLIs · `artifacts/` trained models
(committed for deployment) · `tests/` pytest suite + fake upstream · `docs/` methodology, deployment, limitations,
data sources, resume/interview notes · `AGENTS.md` rules for AI coding agents · `COSTS.md` every service and its limits.

## Licence and attribution

MIT (see [LICENSE](LICENSE)). Weather, air-quality and geocoding data by [Open-Meteo.com](https://open-meteo.com/)
(CC BY 4.0) with free forecast fallback by [MET Norway](https://api.met.no/) (CC BY 4.0); ERA5 contains modified Copernicus Climate Change Service information; maps and place names ©
[OpenStreetMap contributors](https://www.openstreetmap.org/copyright). Bundled: Chart.js (MIT), Lucide (ISC),
Leaflet (BSD-2), Fraunces and Instrument Sans (SIL OFL 1.1).
