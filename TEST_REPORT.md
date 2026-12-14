# TEST_REPORT.md — SkyCast AI Verification Summary

Last updated: 2026-12-13  
Environment: Windows (`c:\Users\91934\OneDrive\Desktop\rag_project`), Python `3.12.10` (`.venv`), single local Uvicorn worker (`http://127.0.0.1:8000`)

## 1. Automated Code, Package & Syntax Checks
| Check | Scope | Result | Notes |
|---|---|---|---|
| `.\.venv\Scripts\python.exe -m pip check` | All installed dev + ML packages | **PASS** | `No broken requirements found.` |
| `.\.venv\Scripts\python.exe -m compileall -q app scripts tests` | Python bytecode compilation | **PASS** | Exit code 0 across `app/`, `scripts/`, `tests/`. |
| `node --check` + Node ESM import check | All non-vendor application JS (`app/static/js/**/*.js`, `app/static/sw.js`) | **PASS** | Exit code 0 including `intelligence_rules.js`, `intelligence.js`, `shell.js`, and `sw.js`. |
| `.\.venv\Scripts\python.exe -m pytest -ra` | Offline test suite (local fake upstream) | **240 passed, 3 skipped** | Skips are the 3 opt-in live Open-Meteo integration tests (`SKYCAST_LIVE=1`). Covers 13 top-level pages + 12 dedicated `/intelligence/*` routes, `hours=168`, `past_days=1` live vs `past_days=8` ML split, Open-Meteo 429 cooldown + MET Norway fallback, high-accuracy `3 dp`/`zoom=15` worldwide locality resolution + explicit Bengaluru default checks, licences, secrets scan, deployment checks, and PWA manifest/SW. |
| Node ESM + Live Nominatim Location Verification | `geolocate.js` / `store.js` + `/api/location/reverse` | **PASS** | Verified `enableHighAccuracy: true`, `maximumAge: 0`, `denied` zero re-prompting, old `localStorage` ignored, Bommanahalli/BTM Layout/Electronic City/Greenwich Peninsula/HSR Layout real Nominatim resolution, and coarse `>10 km` `approx=1` city fallback. |
| `$env:SKYCAST_LIVE="1"; .\.venv\Scripts\python.exe -m pytest -m live -ra` | Live Open-Meteo integration tests | **3 passed, 237 deselected** | `18.76s` against real Open-Meteo forecast, geocoding, and ERA5 archive APIs. |
| Live MET Norway Fallback Verification | Real `api.met.no/weatherapi/locationforecast/2.0/complete` | **PASS (`10/10` cities + 48h/7d bundle)** | Simulated unreachable Open-Meteo: verified Bengaluru 48h/7d fallback (`Asia/Kolkata`, CC BY 4.0) and all `10/10` map cities returning real temperatures via bounded concurrent fetches. |
| SHA-256 + Estimator Artifact Verification | `artifacts/manifest.json` vs `artifacts/*` (`32` files, `14,985,413` bytes) | **PASS (`100` estimators)** | Verified `5` cities × `4` algorithms × `5` horizons (`100` estimators across `20` `.joblib` files + `10` JSON metadata/samples) match `manifest.json` SHA-256 digests verbatim. |
| Bundle Size Measurements | Static `build_static.py` vs monolithic Python runtime | **Measured** | Static Vercel `dist/`: **4.94 MB** (`87` files, `25` HTML pages). Full Python runtime deps (`requirements.txt` in `.venv`): **344.17 MB** + `14.29 MiB` `artifacts/` + `4.64 MB` `app/` ≈ **363.11 MB** local uncompressed equivalent. |

> Synthetic vs Real Data Note: Pytest ML unit/API tests (`test_ml_pipeline.py`, `test_api_ml.py`) exercise fast synthetic training pipelines; real model evaluation metrics in [`docs/RESULTS.md`](docs/RESULTS.md) come from offline training on 2 years of real Open-Meteo ERA5 reanalysis data (`2024-12-07` to `2026-12-06` UTC).

## 2. Live API & Real-Model Checks
- `$env:SKYCAST_LIVE="1"; python -m pytest -m live -ra`: **3/3 PASS** (`22.88s`); baseline `scripts/live_smoke_test.py`: **6/6 PASS**.
- Windows runtime RSS via `/api/ready` (`memory_rss_mb`): **`56.0–62.1 MB` resting**, **`179.1 MB`** active immediately after live 20-prediction Bengaluru inference (`["bengaluru/random_forest", "bengaluru/gradient_boosting"]` cached in RAM); prior concurrent load peak `238.7 MB` (well below Render Free's 512 MB RAM ceiling).

## 3. Browser & Visual Experience Verification (Headless Chromium Pre-Deploy Auditor)
Verified against running `http://localhost:8000` (with real local server, Open-Meteo responses, `NOMINATIM_CONTACT` enabled, and 5 trained ML cities loaded):
- **Console / uncaught page errors:** `0` across all `25` routes (`13` top-level + `12` `/intelligence/*`).
- **HTTP >= 400 / 404 requests:** `0` across all `25` routes and static modules.
- **Broken visible links / images:** `0` broken internal links and `0` broken visible images (minor DOM detail: `/` renders `4` hidden `<img src="">` template placeholders and `/map` renders `9` hidden `<img src="">` placeholders while hidden).
- **Audio & Mute Persistence Check (`/` → `/hourly` → `/map` → `/daily`):** Confirmed `#sound-btn` starts OFF (`title="Off"`), enabling `#pop-sound-enable` + clicking `#pop-sound-test` switched state to `"Playing: Night crickets & calm air"` (nighttime IST) with `.is-active`, unmuted state persisted across `/hourly` and `/map`, and muting OFF on `/map` persisted as `"Off"` on `/daily`.
- **13 top-level pages (`200 OK`):** `/`, `/hourly`, `/daily`, `/intelligence`, `/lab`, `/map`, `/analytics`, `/performance`, `/accuracy`, `/air-quality`, `/compare`, `/about`, `/settings`.
- **12 dedicated `/intelligence/*` routes (`200 OK`):** `/intelligence/adaptive-ai`, `/trust`, `/explainable-ai`, `/scoreboard`, `/planner`, `/assistant`, `/comfort`, `/packing`, `/future-replay`, `/time-machine`, `/anomalies`, `/immersive` (plus 3 expandable sidebar groups, `/intelligence` counters `100 / 5 / 87,600 / 5`, Back/Forward history navigation, and `#header-fullscreen-btn` / `#immersive-stage` entry & exit).
- **Responsiveness (`1440×900`, `390×844`, `360×800`):** Zero horizontal overflow (`bodyW=375px <= 390px` on `/` & `/intelligence/adaptive-ai`; `bodyW=345px <= 360px` on `/`) with `#menu-btn` mobile drawer toggle verified.
- **Scene Preview Isolation (`/settings`):** Confirmed live `body[data-scene]` switched `"clear-night"` → `"sunny"` → `"thunderstorm"` without altering live city (`Araku, Andhra Pradesh, India`), and `#fx-preview-reset` (`Return to Live Weather`) restored live scene cleanly.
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
- **Public hosting (Render / Supabase / Vercel) & branch merge:** Both `main` and `feat/intelligence-hub` are pushed to GitHub (`https://github.com/Nithin10180/Sky-Cast-AI-`); merging `feat/intelligence-hub` into `main` and deploying to Render/Supabase/Vercel remain pending explicit user approval.
