# SkyCast AI (`v1.0.1`) — Intelligent Live Weather Forecasting & Analytics Platform

**Live Website:** [https://sky-cast-ai.onrender.com/](https://sky-cast-ai.onrender.com/) · **Repository:** [Nithin10180/Sky-Cast-AI-](https://github.com/Nithin10180/Sky-Cast-AI-)

## 🚀 Live Demo

[![Launch SkyCast AI](https://img.shields.io/badge/Launch-SkyCast%20AI-2ea44f?style=for-the-badge&logo=render&logoColor=white)](https://sky-cast-ai.onrender.com/)

🌐 **Live Website:** [https://sky-cast-ai.onrender.com/](https://sky-cast-ai.onrender.com/)

> Hosted on Render Free. The first request may take longer after a period of inactivity.

SkyCast AI is a zero-cost (`₹0`), full-stack weather forecasting and machine-learning portfolio platform combining global live weather access, leakage-safe offline-trained temperature models (**1, 3, 6, 12, and 24 hours ahead** for five Indian cities), historical ERA5 atmospheric analytics, CAMS air quality, automated prediction verification, Web Audio & Canvas 2D sky atmospheres, and the **SkyCast Intelligence Hub** (`/intelligence` + 12 dedicated sub-views).

- **Trained ML cities:** **Bengaluru, Hyderabad, Mumbai, Kurnool, and Vijayawada** (matched within `ML_MATCH_RADIUS_KM=25`). Chennai, New Delhi, Kolkata, Pune, and Ahmedabad are configured for live weather/map/compare without ML extrapolation; every other coordinate worldwide receives live weather and external provider forecasts honestly labelled without ML guessing.
- **Visual separation:** Amber badges/series denote independent **SkyCast ML** forecasts; blue denotes external **weather-provider forecasts** (Open-Meteo or MET Norway fallback). They are never mixed.
- **Honest baselines & reference data:** Historical weather analytics and model evaluation use **Open-Meteo ERA5 reanalysis**, clearly labelled as model-reconstructed reanalysis rather than weather-station observations.

---

## Project Screenshots

| Live Weather Dashboard (Clear Sky Atmosphere) | Independent SkyCast ML & Weather Insights | SkyCast Intelligence Hub & Weather Assistant |
|---|---|---|
| ![SkyCast AI Live Overview](docs/screenshots/overview-sunny.png) | ![SkyCast ML Predictions & Insights](docs/screenshots/ml-predictions-insights.png) | ![SkyCast Weather Assistant & Intelligence Nav](docs/screenshots/intelligence-assistant.png) |

---

## Key Features

- **Default Startup & Explicit Worldwide Geolocation:** Opens immediately to **Bengaluru, Karnataka, India** without forcing permission popups or auto-focusing search. Clicking **Use my location** (`#locate-btn`) requests fresh high-accuracy coordinates (`enableHighAccuracy: true`, `maximumAge: 0`); if blocked/denied, a platform-specific permission help dialog (`#geo-help-modal`) offers **Retry Location** and **Continue without location**. Coordinates resolve worldwide suburbs/villages/towns via cached Nominatim `zoom=15` (`zoom=10` coarse fallback when device accuracy `> 10 km`) in `sessionStorage` only and separate detected weather locality from matched ML city coverage.
- **Worldwide Hybrid Autocomplete & Interactive Map (`/map`):** Combines **Komoot Photon (OpenStreetMap)** and **Open-Meteo Geocoding** cleanly behind `/api/location/search` (shared across the top bar, Weather Map `#map-search`, City Comparison, and Packing Assistant) to find administrative subdivisions (countries, states, districts, mandals, taluks), cities, suburbs, villages, transit/metro stations, airports, junctions, parks, and landmarks globally with gentle active-location proximity bias, noise filtering, spelling recovery, and local-script support — without using Nominatim for autocomplete. Clicking any point on the interactive Leaflet map (even unindexed rural or ocean coordinates) opens a live weather popup and right-hand summary panel with temperature, humidity, wind, rainfall, and forecast summary.
- **Global Weather & Insights (13 Top-Level Pages):** Overview (`/`), Hourly Forecast (`/hourly`), Seven-Day Forecast (`/daily`), Interactive Leaflet Map (`/map`), Air Quality (`/air-quality`), City Comparison (`/compare`), ML Prediction Lab (`/lab`), Model Performance (`/performance`), Prediction Accuracy Log (`/accuracy`), Historical ERA5 Analytics (`/analytics`), About (`/about`), Settings (`/settings`), and SkyCast Intelligence (`/intelligence`).
- **SkyCast Intelligence Hub (`/intelligence` & 12 Dedicated Routes):**
  - **Predict & Understand:** **Adaptive AI** (`/intelligence/adaptive-ai`, auto-selects lowest validation-MAE model per city/horizon), **SkyCast Trust** (`/intelligence/trust`, calibrated 80% empirical prediction intervals & non-fabricated residual offsets when offline/outside coverage), **Explainable AI** (`/intelligence/explainable-ai`, Chart.js global feature importances vs issue context), and **Forecast Scoreboard** (`/intelligence/scoreboard`).
  - **Plan Your Day:** **Activity Planner** (`/intelligence/planner`, 9 activities), **Weather Assistant** (`/intelligence/assistant`, deterministic zero-LLM Q&A over active provider & ML metadata), **Personal Comfort Score** (`/intelligence/comfort`, local preferences), and **Smart Packing Assistant** (`/intelligence/packing`).
  - **Explore & Export:** **Future Weather Replay** (`/intelligence/future-replay`, 168 h browser-side sky playback), **Weather Time Machine** (`/intelligence/time-machine`, ERA5 UTC archive replay), **Weather Anomaly Detection** (`/intelligence/anomalies`, monthly ERA5 z-scores), **Immersive Weather Mode** (`/intelligence/immersive` + topbar toggle), CSV/Print exports, and PWA support (`/static/manifest.webmanifest` + `/sw.js`).
- **Canvas 2D 24-Hour Atmosphere, Immersive Mode & Web Audio Ambience:** Continuous 13-phase astronomical sky engine (`midnight` through `night` via [`atmosphere.js`](app/static/js/core/atmosphere.js)) driven by the selected location's IANA timezone and sunrise/sunset, keeping daytime/nighttime palettes separated across clear, cloudy, rain, storm, snow, and fog scenes, procedural sunlight beams, lens flares, cirrus/storm clouds, 3-depth rain with wet-glass beads, branching lightning, uniform full-viewport Immersive Weather Mode (sharing authoritative live location/weather snapshots across every entry point), and isolated per-location preview state (default intensity **High**, tunable in `/settings`), paired with locally bundled open-licensed ambient audio (**OFF by default** at 25% volume, cross-page resume).

---

## Technology Stack

- **Backend:** Python `3.12+` (verified on `3.12.10`), FastAPI (`0.166.0`), Starlette (`1.10.0`), Uvicorn (`0.56.0`), Pydantic (`2.14.4`), HTTPX (`0.29.0`), SQLAlchemy (`2.1.10`), `tzdata`, Jinja2 (`3.1.6`).
- **ML & Offline Analysis:** scikit-learn (`1.9.1`), pandas (`3.1.2`), NumPy (`2.5.5`), SciPy (`1.18.1`), joblib (`1.6.0`); plus `requirements-ml.txt` offline tools Matplotlib (`3.11.2`), Seaborn (`0.13.2`), PyArrow (`26.0.1`).
- **Frontend:** Semantic HTML5, CSS3, Vanilla ES Modules (zero CDN, zero React/Next), vendored Chart.js (`4.6.3`), Leaflet (`1.9.4`), Lucide (`1.89.0`), self-hosted Fraunces & Instrument Sans fonts.
- **Database:** Local SQLite by default (`data/skycast.db`); optional free Supabase PostgreSQL via `DATABASE_URL` (`psycopg2-binary`).

---

## System Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Vanilla JS ES Modules + Chart.js + Leaflet + PWA SW)"]
    UI["13 Top-Level + 12 Intelligence Views"] -->|fetch /api/*| API
    GEO["Explicit Geolocation (sessionStorage only)"] --> UI
  end
  subgraph Server["FastAPI Backend (Single Uvicorn Worker, --no-access-log)"]
    API["Thin Routers (19 API routes)"] --> SVC["Services: Weather, AQ, Insights, Analytics, Prediction"]
    SVC --> CACHE["TTL + LRU Cache + Single-Flight + Host 429 Cooldown"]
    SVC --> REG["SHA-256 Verified Model Registry (LRU = 2 bundles)"]
    SVC --> DB["SQLite / Optional Supabase PostgreSQL"]
  end
  CACHE --> OM["Open-Meteo: Forecast, ERA5 Archive, Geocoding, Air Quality"]
  CACHE --> PH["Komoot Photon (OSM Global Locality, Station & Landmark Search)"]
  CACHE --> METNO["MET Norway Locationforecast 2.0 (CC BY 4.0 Fallback + Global TZ + NOAA Solar)"]
  SVC --> NOM["Nominatim Reverse Geocoding (zoom=15/10, <= 1 req/s, 7d cache)"]
  UI --> OSM["OpenStreetMap Tiles"]
  subgraph Offline["Offline Training Pipeline (Local Workstation)"]
    DL["download_data.py"] --> TR["train_models.py"] --> ART["artifacts/* + manifest.json"]
  end
  DL --> OM
  ART -. committed SHA-256 artifacts .-> REG
```

---

## Dataset, Preprocessing & Feature Engineering

- **Dataset:** Two years of real **Open-Meteo ERA5 hourly UTC reanalysis** (`2024-12-07` to `2026-12-06` UTC) for five Indian cities: **17,520 hourly rows per city** (**87,600 training rows total**; `0` duplicate timestamps, `0` gaps, `0.0` missing fraction, `0` out-of-range anomalies).
- **Preprocessing (`app/ml/preprocessing.py`):** Regular UTC `:00` grid index enforcement (`timezone=GMT`), duplicate/gap accounting saved in metadata, physical range checks, and strict split size validation. Live ML inference requests the identical `:00` UTC grid (`get_ml_history`) to eliminate half-hour offset bugs (`IST = UTC+05:30`).
- **37 Strictly Causal Features (`app/ml/feature_engineering.py`):** Built strictly from observations available at or before issuance time `t` (verified by a future-perturbation leakage test):
  - Current meteorology: temperature, relative humidity, dew point, pressure MSL, wind speed/direction (`sin`/`cos`), cloud cover, precipitation, shortwave radiation.
  - Temporal & lag signals: temperature lags (`1, 3, 6, 12, 24, 48, 168 h`), temperature differences (`1, 3, 6, 24 h`), rolling temperature mean (`3, 6, 24 h`) and std (`6, 24 h`), humidity rolling means, pressure changes (`3, 6, 24 h`), precipitation sums (`6, 24 h`), and cyclical hour-of-day / month embeddings (`sin`/`cos`).
- **Leakage-Safe Splits & Intervals (`app/ml/`):** 70% Train / 15% Validation / 15% Held-Out Test chronological split with a **24 h purge + embargo**, walk-forward cross-validation (`TimeSeriesSplit`), direct per-horizon delta prediction `T(t+h) − T(t)`, and **80% empirical prediction intervals** taken from validation-residual 10th/90th quantiles and re-measured on untouched test data.

---

## ML Algorithms & Real Evaluation Metrics

Four scikit-learn regressors trained across 5 cities × 5 horizons (**100 `.joblib` estimators** + persistence & diurnal baselines verified by SHA-256 in `artifacts/manifest.json`): **Linear Regression**, **Decision Tree**, **Random Forest** (capped at 40 trees, depth `<= 12`, min leaf `>= 30` to respect 512 MB hosting), and **Gradient Boosting**. (`ENABLE_XGBOOST=false` optional extra, unexercised by default.)

Full per-city tables, residual plots, and feature-importance figures live in [docs/RESULTS.md](docs/RESULTS.md) and [`docs/figures/`](docs/figures/city_comparison_mae.png) (chronological test split `2026-08-20` to `2026-12-06` vs ERA5 reanalysis):

![Chronological Test MAE Comparison Across ML Cities](docs/figures/city_comparison_mae.png)

| City | 1 h Best MAE (vs Persistence) | 6 h Best MAE (vs Persistence) | 12 h Best MAE (vs Persistence) | 24 h Best MAE (vs Persistence) |
|---|---|---|---|---|
| **Bengaluru** | RF `0.339 °C` (`0.777`, +56.4%) | RF `0.768 °C` (`3.796`, +79.8%) | LR `0.887 °C` (`5.251`, +83.1%) | LR/GB `0.885 °C` (`0.928`, +4.6%) |
| **Hyderabad** | RF `0.290 °C` (`0.679`, +57.3%) | RF `0.781 °C` (`3.353`, +76.7%) | LR `0.832 °C` (`4.594`, +81.9%) | RF `0.808 °C` (`0.850`, +5.0%) |
| **Mumbai** | RF `0.293 °C` (`0.674`, +56.6%) | GB `0.720 °C` (`3.152`, +77.2%) | LR `0.728 °C` (`4.215`, +82.7%) | LR `0.693 °C` (`0.725`, +4.4%) |
| **Kurnool** | RF `0.352 °C` (`0.762`, +53.9%) | RF `0.951 °C` (`3.708`, +74.3%) | LR `0.998 °C` (`5.065`, +80.3%) | GB `0.965 °C` (`0.995`, +3.1%) |
| **Vijayawada** | RF `0.351 °C` (`0.682`, +48.6%) | RF `0.814 °C` (`3.087`, +73.6%) | RF `0.962 °C` (`4.188`, +77.0%) | LR `0.971 °C` (`1.050`, +7.5%) |

---

## API Integration (19 API routes) & Weather-Provider Fallback

All endpoints are self-documented via OpenAPI (`/docs`) and return uniform JSON error envelopes `{"error": {"code", "message", "details"}}`:

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/weather/current` · `/forecast` · `/map-markers` | Live conditions · provider forecast (`<= 168 h`, NOT ML) · configured-city snapshots |
| GET | `/api/weather/historical` | ERA5 analytics JSON, 14-day hourly UTC replay (`include_hourly=true`), or CSV export |
| GET | `/api/insights` · `/api/air-quality` | Deterministic weather insights · CAMS US AQI & pollutants |
| GET | `/api/location/search` · `/reverse` | Hybrid global search (Photon OSM + Open-Meteo, optional bias) · cached reverse geocoding (Nominatim) |
| GET / POST | `/api/predict/support` · `POST /api/predict` | Coverage check · live multi-horizon ML predictions + 80% intervals |
| GET / POST | `/api/predictions/history` · `POST /api/predictions/reconcile` | Tracked predictions & ERA5 on-demand reconciliation |
| GET / POST | `/api/models` · `/api/models/metrics` · `/api/cities/supported` · `POST /api/compare` | Model docs · measured metrics · ML coverage · multi-city comparison |
| GET | `/api/health` · `/api/ready` · `/api/config` | Liveness · RSS memory & component readiness · public feature flags |

### Quota Resilience, Worldwide Timezones & Fallback Architecture
- **Lightweight Split, ML Cache Isolation & Single-Flight Cache:** Dashboard bundles fetch `past_days=1` (`BUNDLE_PAST_DAYS=1`) with 10-minute TTL and single-flight request coalescing, keeping heavy `past_days=8` (`ML_PAST_DAYS=8`, `30 min` TTL) in a dedicated 12-slot `ml_cache` so global map/city traffic never evicts ML history.
- **Host Cooldown + Keyless MET Norway Fallback:** When Open-Meteo returns `HTTP 429` on shared cloud egress IPs (verified live on Render), `app/http.py` triggers bounded per-provider cooldown (`<= 300 s`), serves valid stale cache copies when present, or switches seamlessly to **MET Norway Locationforecast 2.0** (`CC BY 4.0`, `30 min` cache, bounded concurrency, descriptive `User-Agent`) with deterministic worldwide timezone resolution (`_WORLD_TZ_BOXES` + longitudinal solar zones covering fractional/DST/IDL offsets) and NOAA sunrise/sunset/daylight geometry, while leaving unprovided meteorological fields (e.g. visibility, precipitation probability) honestly `None` without fabricating `0%` in Weather Assistant or Planners.
- **Browser Offline Stale Fallback:** API client `sessionStorage` + `/sw.js` retain last-fetched weather marked `meta.stale=true` during temporary outages; live ML endpoints honestly return `503 upstream_quota_exceeded` if 168h hourly history is rate-limited.

---

## Local Installation & Verification (Windows PowerShell)

Requires Python `3.12+` (verified on Python `3.12.10`):

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt       # runtime + pytest
Copy-Item .env.example .env             # optionally set NOMINATIM_CONTACT=you@example.com
uvicorn app.main:app --reload           # http://localhost:8000 (API docs: /docs)
```

Optional offline dataset download, retraining & evaluation (never executed on the hosting server):

```powershell
pip install -r requirements-ml.txt
python scripts/download_data.py --cities all-ml --years 2
python scripts/train_models.py --cities all-ml
python scripts/evaluate_models.py
```

Automated verification & live smoke suite:

```powershell
python -m pip check
python -m compileall -q app scripts tests
python -m pytest -ra                    # full offline suite (fake Open-Meteo + fake MET Norway)
$env:SKYCAST_LIVE="1"; python -m pytest -m live -ra
```

---

## Docker, Render & Optional Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) and [COSTS.md](COSTS.md) for step-by-step free-tier deployment guides and config flags (`ENVIRONMENT`, `NOMINATIM_CONTACT`, `DATABASE_URL`, `CORS_ORIGINS`, `MODEL_CACHE_SIZE`, `ENABLE_XGBOOST`, `OVERLAY_TILE_URL`):

- **Render Free (Primary Host — live at [sky-cast-ai.onrender.com](https://sky-cast-ai.onrender.com/)):** Configured in `render.yaml` (`plan: free`) and `Dockerfile` running a single Uvicorn worker (`--no-access-log`, `MODEL_CACHE_SIZE=2`). Measured local Windows runtime RSS via `/api/ready`: `87.2–110.5 MB` active serving (`56.0–62.1 MB` idle resting, `179.1 MB` immediately after 20-prediction inference, `238.7 MB` peak under concurrent analytics + multi-city ML load — safely inside Render's `512 MB` RAM limit).
- **Optional Supabase Free (`DATABASE_URL`):** Recommended only if tracked ML predictions need to persist across Render spin-downs/redeploys.
- **Optional Vercel Hobby (`scripts/build_static.py`):** Outputs a **4.94 MB** (`87` files, `25` HTML pages) CDN static build. Monolithic Python serverless compatibility (`~363.11 MB` equivalent) is documented in [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) along with read-only SQLite caveats.

---

## Test Summary (Final Release Verification)

| Check | Result | Scope & Notes |
|---|---|---|
| `python -m pytest -ra` | **246 passed, 3 skipped, 0 failed** | Full offline regression suite covering ML pipeline/leakage, UTC grid, API contracts, 429 cooldown + MET Norway global TZ/solar fallback, hybrid Photon OSM + Open-Meteo worldwide search (suburbs, stations, villages, typos), locality resolution, Intelligence views, shared immersive overlay/focus trap, 13-phase 24h dynamic sky & IANA `Intl`/DST clock synchronization, per-location preview isolation & request generation guards, true `ZoneInfo`/NOAA solar historical endpoints, CSP/no-inline checks, secrets/licences, and PWA assets. (`3` skips = opt-in `SKYCAST_LIVE=1` checks.) |
| `pip check` · `compileall` · `node --check` | **PASS** | `0` broken dependencies; Python bytecode & JS syntax (`30` non-vendor scripts/modules + `sw.js` = `31` files) exited `0`. |
| Worldwide Search, Map, Sky & Chromium QA (`1440×900` & `390×844`) | **0 new console / 0 HTTP ≥400 errors** | Verified Bengaluru default, `#geo-help-modal` hidden, **High** intensity reset, global search across `12` world regions (`Central Silk Board`, `Bommanahalli`, `Velachery`, `Devasugur`, `Camden Town`, `Brooklyn`, `Shibuya`, `Paris`, `Dubai`, `Nairobi`, `Adelaide`, `São Paulo`, Hindi `दिल्ली`, Japanese `東京`), `/map` search/canvas-click popup/recenter, `/compare`, mobile zero-overflow (`375.2 <= 390px`), Weather Assistant missing-data honesty, plus `v1.0.1` sync checks: New York (`8:56 AM`) overcast daylight auto-clearing an armed Clear-night preview, HSR Layout `25°C` Overcast homepage/immersive equality, rapid switch London → Tokyo → Sydney + Back/Forward race safety, and Sunrise/Midday/Sunset/Clear-Night sky phases. |
| Live Render (`https://sky-cast-ai.onrender.com/`) API probe | **200 OK weather/metrics/compare** | Verified live `/api/ready`, `/api/models/metrics`, and MET Norway CC BY 4.0 fallback serving `/api/weather/current`, `/forecast`, and `/compare` (`POST /api/predict` honestly returned `503 upstream_quota_exceeded` during Open-Meteo shared-IP cooldown). |
| **Not executed locally** | Docker build/run; `SKYCAST_LIVE=1` in final turn | Docker Desktop engine not running locally; `SKYCAST_LIVE=1` passed `3/3` in prior baseline audit (`18.76s`). |

---

## Project Limitations

- Models are trained on **2 years** of ERA5 reanalysis (`2024-12-07` to `2026-12-06` UTC), leaving a seasonal held-out test window (`2026-08-20` to `2026-12-06`) and slight distribution shift vs live operational forecast inputs.
- ERA5 verification lags real time by ~5–6 days and compares forecasts to grid reanalysis rather than ground weather stations.
- ML predictions are strictly single-city within `25 km` of the 5 trained Indian cities and are unavailable when Open-Meteo's 168 h hourly history endpoint returns HTTP `429` without a fresh cache entry.
- Render Free instances (`0.1 CPU`, `512 MB` RAM) sleep after 15 min idle (~1 min cold wake) and use an ephemeral filesystem unless `DATABASE_URL` is configured.
- Weather insights and ML forecasts are informational portfolio features and are **not official weather warnings**.
- **Search & Geocoding Coverage Notes:** Photon (`photon.komoot.io`) + Open-Meteo Geocoding rely on community OpenStreetMap and populated-place indexes; some non-Latin regional scripts (e.g. Kannada `ಬೆಂಗಳೂರು`) or brand-new local colonies may not resolve by text, though any valid coordinate worldwide remains selectable directly on the interactive `/map`. Exact GPS locality precision depends on the visitor's hardware/browser permissions.
- **Weather Spatial Resolution:** Even when a narrow suburb, junction, or station is resolved by coordinates, meteorological forecasts come from regional grid weather models (~1–11 km / global NWP resolution), not street-level weather sensors.

---

## Data Sources & Licensing

- **Code:** [MIT License](LICENSE)
- **Live Weather, Geocoding, AQI & ERA5 Archive:** [Open-Meteo.com](https://open-meteo.com/) (`CC BY 4.0`); historical reanalysis contains modified Copernicus Climate Change Service (C3S / ECMWF ERA5) information (`~5–6 day` archive lag).
- **Fallback Live Forecast Provider:** [MET Norway Locationforecast 2.0](https://api.met.no/) (`CC BY 4.0` / NLOD 2.0) with deterministic astronomical sunrise/sunset calculations via NOAA solar equations.
- **City & Worldwide Place Search:** [Photon (Komoot)](https://photon.komoot.io/) (OSM `ODbL`, free keyless) merged with [Open-Meteo Geocoding](https://open-meteo.com/).
- **Reverse Geocoding & Map Tiles:** Nominatim & map tiles © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) (`ODbL`).
- **Bundled Libraries, Fonts & Audio:** Chart.js (`MIT`), Lucide (`ISC`), Leaflet (`BSD-2`), Fraunces & Instrument Sans (`SIL OFL 1.1`), locally bundled audio soundscapes documented in [app/static/audio/LICENSES.md](app/static/audio/LICENSES.md). Full cost & free-limit breakdown in [COSTS.md](COSTS.md) and [docs/DATA_SOURCES.md](docs/DATA_SOURCES.md).
