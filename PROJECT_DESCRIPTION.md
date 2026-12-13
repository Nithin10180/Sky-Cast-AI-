# PROJECT_DESCRIPTION.md — SkyCast AI Technical Overview

**SkyCast AI — Intelligent Live Weather Forecasting & Analytics Platform** is a zero-cost (`₹0`), full-stack weather intelligence and machine-learning portfolio web application engineered with Python (FastAPI), scikit-learn, pandas, SQLAlchemy, HTML5, CSS3, and vanilla JavaScript (Chart.js, Leaflet, Lucide, Web Audio API, Canvas 2D).

## Core Problem & Architecture
Typical student weather apps merely proxy a third-party weather API or embed a paid LLM wrapper. SkyCast AI pairs live global weather access with transparent, leakage-free offline ML temperature modeling and deterministic intelligence tools:

1. **Global Keyless Weather Engine (Open-Meteo + Optional Nominatim):**
   - Single-flight TTL + LRU cached weather, 7-day (`168h`) forecasts, CAMS US Air Quality, multi-city comparisons, ERA5 historical archive analytics, and stale-on-error resilience.
   - Browser geolocation rounds coordinates to 2 decimal places (~1 km) inside `sessionStorage` only and never stores user locations server-side.
2. **Leakage-Safe Machine Learning Pipeline (`100` Offline-Trained Models):**
   - Trained offline on 2 years of real Open-Meteo ERA5 hourly UTC reanalysis (`2024-12-07` to `2026-12-06` UTC; `17,520` rows/city across **Bengaluru, Hyderabad, Mumbai, Kurnool, and Vijayawada**).
   - Direct multi-horizon models (`+1h, +3h, +6h, +12h, +24h`) predicting `T(t+h) - T(t)` using Linear Regression, Decision Tree, Random Forest, and Gradient Boosting against persistence baselines (`~73.6%–79.8%` 6h test MAE skill vs persistence; honest `+3.1%–+7.5%` 24h skill; full metrics in [`docs/RESULTS.md`](docs/RESULTS.md)).
   - Chronological purged splits (`24h` embargo), walk-forward CV, empirical `80%` validation-residual prediction intervals, SHA-256 manifest verification (`artifacts/manifest.json`), and on-demand verification tracking against ERA5 archive data (`sqlite` locally / optional Supabase PostgreSQL).
3. **SkyCast Intelligence Hub (`/intelligence`):**
   - **Predict & Understand:** Adaptive AI (auto-selects lowest validation-MAE model), SkyCast Trust (empirical interval coverage & calibration sample counts), Explainable AI (Chart.js global feature importance + local issuance anchor), and Forecast Scoreboard.
   - **Plan Your Day:** 9-activity continuous-window Planner (`Walking`, `Running`, `Cycling`, `Photography`, `Outdoor Sports`, `Gardening`, `Laundry Drying`, `Picnic`, `Outdoor Travel`), deterministic zero-LLM Weather Assistant, Personal Comfort Score (`localStorage`), and Smart Packing Assistant.
   - **Explore & Accessibility:** Future Weather Replay (`168h`), ERA5 UTC Weather Time Machine, historical Weather Anomaly Detection, full-viewport Immersive Weather Mode, CSV/Print exports, Canvas 2D sky & sunlight engine (`background.js`), bundled open-licensed Web Audio ambience (`audio.js`), dark/light glassmorphism UI (`360px`–`1440px`), and installable PWA (`manifest.webmanifest` + `/sw.js`).

## Free-Tier Engineering & Security
- Designed for Render's `512 MB / 0.1 CPU` free tier (`1` Uvicorn worker, `MODEL_CACHE_SIZE=2`, `--no-access-log`; measured `123–238.7 MB` Windows RSS via `/api/ready`).
- Strict `script-src 'self'` CSP, zero CDNs, zero inline scripts, full input validation (`NaN/Inf`, coordinates, date windows), and documented zero-cost dependencies in [`COSTS.md`](COSTS.md).
