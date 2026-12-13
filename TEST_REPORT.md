# TEST_REPORT.md — SkyCast AI Verification Summary

Last updated: 2026-12-13  
Environment: Windows (`c:\Users\91934\OneDrive\Desktop\rag_project`), Python `3.12.10` (`.venv`), single local Uvicorn worker (`http://127.0.0.1:8000`)

## 1. Automated Code, Package & Syntax Checks
| Check | Scope | Result | Notes |
|---|---|---|---|
| `.\.venv\Scripts\python.exe -m pip check` | All installed dev + ML packages | **PASS** | `No broken requirements found.` |
| `.\.venv\Scripts\python.exe -m compileall -q app scripts tests` | Python bytecode compilation | **PASS** | Exit code 0 across `app/`, `scripts/`, `tests/`. |
| `node --check` + Node ESM import check | All non-vendor application JS (`app/static/js/**/*.js`, `app/static/sw.js`) | **PASS** | Exit code 0 including `intelligence_rules.js`, `intelligence.js`, `shell.js`, and `sw.js`. |
| `.\.venv\Scripts\python.exe -m pytest -ra` | Offline test suite (local fake upstream) | **234 passed, 3 skipped** | Skips are the 3 live Open-Meteo integration tests (`SKYCAST_LIVE=1`). Covers 13 top-level pages + 12 dedicated `/intelligence/*` routes (`25` HTML pages in `build_static.py`), `hours=168` forecast scene/wind, `include_hourly` 14d cap, `val_mae`/`summary`, and PWA manifest/SW. |

> Synthetic vs Real Data Note: Pytest ML unit/API tests (`test_ml_pipeline.py`, `test_api_ml.py`) exercise fast synthetic training pipelines; real model evaluation metrics in [`docs/RESULTS.md`](docs/RESULTS.md) come from offline training on 2 years of real Open-Meteo ERA5 reanalysis data (`2024-12-07` to `2026-12-06` UTC).

## 2. Live API & Real-Model Checks (Previous Baseline — Unchanged Backend & Artifacts)
- `scripts/live_smoke_test.py`: **6/6 PASS** (`health`, `search`, `current`, `forecast`, `air quality`, `map markers`).
- `SKYCAST_LIVE=1 python -m pytest -m live`: **3 passed** against live Open-Meteo endpoints.
- Windows runtime RSS via `/api/ready` (`memory_rss_mb`): `200.5 MB` idle startup → `238.7 MB` after weather, 5-city ML predictions, 365-day analytics, compare, and 24 concurrent mixed requests.

## 3. Browser & Visual Experience Verification (Headless Chromium via `browser` Subagent)
Verified against running `http://localhost:8000` (with real local server, Open-Meteo responses, and 5 trained ML cities loaded):
- **Console / uncaught page errors:** `0` across all 12 routes.
- **HTTP >= 400 / 404 requests:** `0` across all 12 routes and static modules.
- **Bundled audio & navigation state verification (`/static/audio/*`, `/hourly`, `/daily`, `/map`):** Confirmed HTTP `200 OK` and `0` decode errors across all 6 bundled audio files (`birds.ogg`, `light-rain.ogg`, `heavy-rain.ogg`, `thunderclap.wav`, `wind.ogg`, `night-crickets.ogg`); verified continuous sunlight ray/flare/cloud motion across `sunny` captures, mute state preservation across `/map` → `/hourly`, cross-page `.is-armed` → `.is-active` resumption on click/tap when browser autoplay suspends across full MPA reloads, and automatic storm thunder (`scheduleAutoThunder()`).
- **12 pages loaded (`200 OK`):** `/`, `/hourly`, `/daily`, `/lab`, `/map`, `/analytics`, `/performance`, `/accuracy`, `/air-quality`, `/compare`, `/about`, `/settings`.
- **Sound controls (`/` & `/settings`):**
  - Default state on page load verified **OFF** (`#sound-btn` inactive, status `"Off"`).
  - Clicking `#sound-btn` opened `#sound-pop`; enabling `#pop-sound-enable` updated `#pop-sound-status` cleanly (`"Playing: Birds & gentle breeze"` during clear/sunny weather); volume slider updated to `40%` and persisted to Settings `#fx-sound-volume`; disabling returned status cleanly to `"Off"`.
- **Settings & Preview isolation (`/settings` & `/`):**
  - Verified all 8 Weather Experience controls (`#fx-intensity`, `#fx-sun-rays`, `#fx-lens-flare`, `#fx-rain-glass`, `#fx-lightning`, `#fx-sound-enabled`, `#fx-sound-volume`, `#fx-thunder-sound`) and all 11 scene preset buttons (`sunny`, `partly-cloudy`, `cloudy`, `drizzle`, `heavy-rain`, `thunderstorm`, `clear-night`, `snow`, `fog`, `sunrise`, `sunset`).
  - Verified preview isolation: live city (`Āllagadda, Andhra Pradesh, India`, `32°C`) stayed unchanged while previewing Sunny, Heavy Rain, Thunderstorm, and Clear Night; clicking `#preview-exit` (`Return to Live Weather`) hid `#preview-pill` and restored live atmosphere.
- **Atmospheric scene inspection (1440×900 visual review):**
  - **Sunny:** Verified deep royal-blue sky gradient, upper-right glowing sun cleanly positioned below topbar/locbar, 7 feathered diagonal sunlight rays, subtle circular bokeh lens flares along sun-diagonal, drifting wispy cirrus clouds, and high card contrast.
  - **Heavy Rain:** Verified dark slate sky gradient, wind-slanted 3-depth rainfall streaks, and subtle rain-on-glass droplets.
  - **Thunderstorm:** Verified storm clouds, heavy rain, jagged branching lightning bolt illuminated in blue-white with outer aura, and post-bolt fade.
  - **Clear Night:** Verified midnight navy sky gradient, glowing silver-haloed moon below topbar, twinkling varied stars, and faint night cirrus.
- **Mobile responsiveness (`390×844` on `/` and `/intelligence`):**
  - Layout container/header width measured `375.2 px` (`<= 390 px`), zero horizontal scroll, off-screen sidebar stays `visibility: hidden` when closed, and topbar controls fit cleanly inside viewport bounds.
- **SkyCast Intelligence Hub, 3 Expandable Categories & 12 Dedicated Views (`/` → `/intelligence` → `/intelligence/*` at `1440×900` & `390×844`):**
  - Overview shortcut (`"Go beyond the forecast."` → `/intelligence`) and `SkyCast Intelligence` sidebar entry (`brain-circuit`) with 3 expandable/collapsible nested groups persisted across reload.
  - Verified `/intelligence` hub shows `#stat-models`: `100`, `#stat-cities`: `5`, `#stat-rows`: `87,600`, `#stat-horizons`: `5`, category tabs filter visible sections exclusively, and no workspace panel renders below cards.
  - Verified click-through to `/intelligence/adaptive-ai` (breadcrumb, Persistence baseline row, `"ML vs Provider Difference"`, metric switcher + Chart.js `#intel-adaptive-chart`, Export menu, Back/Forward history navigation), direct loading of `/intelligence/trust` (`#intel-trust-chart` horizontal range), `/intelligence/explainable-ai` (`#intel-xai-chart` + expandable details), `/intelligence/scoreboard` (filters + honest pending badge), `/intelligence/planner` (9 activities + spotlight + alternatives + 24h strip + duration), `/intelligence/comfort` (`90/100`), `/intelligence/assistant` (matched + `"Unsupported Topic"`), `/intelligence/packing`, `/intelligence/future-replay` (`.replay-hero-stage` + `Return to Live Weather`), `/intelligence/time-machine` (ERA5 UTC stage + `Return to Live Weather`), and `/intelligence/anomalies` (`#intel-anom-chart` histogram + z-scores + non-normal note).
  - Verified top header `#header-fullscreen-btn` on `/` opens full-viewport `#immersive-stage` (`x:0, y:0, 1440×900`) with real location/temp/condition/clock, audio enable/mute persistence across `/intelligence/adaptive-ai` → `/intelligence/future-replay` → `/hourly`, `390×844` mobile layout (`375.2px <= 390px`) + nested mobile drawer, `/api/ready` `memory_rss_mb: 199`, `0` console errors, and `0` HTTP `>=400` responses.

## 4. Known Untested / External Items
- **Docker build/run:** Docker Desktop engine was not running locally during verification.
- **Web Audio audible output hardware check:** Browser DOM state, `AudioContext` status, and controls verified in headless Chromium; actual physical speaker playback requires interactive testing by a user with audio output hardware.
- **Public hosting (GitHub / Render / Supabase / Vercel):** Left local per user instruction pending explicit authorization.
