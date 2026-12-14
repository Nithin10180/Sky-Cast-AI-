# Changelog — SkyCast AI

All notable changes in the local workspace are recorded below.

## [1.0.1 — Consistent Immersive Mode, Weather State Sync & 24h Dynamic Sky] — 2026-12-14 (`main`)

### Fixed & Improved
- **Authoritative Location State, Preview Isolation & Immersive Equality ([`store.js`](app/static/js/core/store.js), [`format.js`](app/static/js/core/format.js), [`shell.js`](app/static/js/core/shell.js), [`overview.js`](app/static/js/pages/overview.js), [`hourly.js`](app/static/js/pages/hourly.js), [`daily.js`](app/static/js/pages/daily.js), [`intelligence.js`](app/static/js/pages/intelligence.js)):**
  - Removed all hardcoded sample temperatures from `PREVIEW_DEFAULTS` in `background.js`; decorative Settings previews change only visual effects and optional sound, keeping live measurements untouched.
  - Bound `skycast.preview` to `coordKey` and automatically clear preview and incompatible `skycast.scene` snapshots whenever selecting a new location (leaving intra-session same-location previews and explicitly labelled Future Replay / Time Machine intact).
  - Updated `localNowIso()` to derive exact local time using each location's valid IANA timezone (`Intl.DateTimeFormat`) for DST, fractional offsets, and international date boundaries (returning `null` instead of silent UTC/Bengaluru fallback when unresolved).
  - Rewrote `boot()` / `run()` / `quietScene()` with per-run generation and coordinate validation (`makeRunCtx`), strict stale-response discarding on rapid switches, and synchronized `syncImmersiveOverlayData()` showing identical live location, temperature, condition, and clock (or explicit `"…"` / `"Loading weather…"` while loading).
- **Day/Night Separation & Historical Solar Reanalysis ([`atmosphere.js`](app/static/js/core/atmosphere.js), [`background.js`](app/static/js/core/background.js), [`scenes.css`](app/static/css/scenes.css), [`weather_service.py`](app/services/weather_service.py), [`weather.py`](app/routers/weather.py)):**
  - Separated daytime and nighttime palettes and cloud sprites (`cumulusOvercastDay`, `cumulusRainDay`) across `cloudy`, `rain`, `thunderstorm`, `snow`, and `fog` (`data-daytime="day|night"`), keeping overcast/rainy mornings visibly bright grey-blue daylight and overcast/rainy nights dark navy without unobstructed clear sun orbs.
  - Upgraded `historical_hourly()` and `/api/weather/historical` (`tz`) to compute true `ZoneInfo` local timestamps, DST boundaries, and NOAA astronomical sunrise/sunset instead of rounded longitude offsets; derived missing `is_day` cleanly in `current_payload()`.
- **Consistent Immersive Weather Mode Across Every Entry Point ([`app.css`](app/static/css/app.css), [`shell.js`](app/static/js/core/shell.js), [`intelligence.js`](app/static/js/pages/intelligence.js)):**
  - Updated `body.immersive-open` rules to hide the full `.app` container, `.content`, `.topbar`, `.sidebar`, `.locbar`, `.footer`, `.drawer-scrim`, `.skip-link`, `.toasts`, and `#geo-help-modal` via `opacity: 0 !important; visibility: hidden !important; pointer-events: none !important;` so homepage dashboard cards, charts, and Leaflet map controls never show through `#immersive-stage` from any page or button.
  - Added `inert` / `aria-hidden` background locking, `Tab` focus trapping inside `#immersive-stage`, scroll position (`scrollY`/`scrollX`) and trigger-element focus preservation across `Escape` / `Exit Immersive` / repeated toggles, light-theme contrast styling for `.immersive-top`, and `popstate` cleanup.
- **Continuous 13-Phase Astronomical Sky Engine & Glass UI Polish ([`atmosphere.js`](app/static/js/core/atmosphere.js), [`background.js`](app/static/js/core/background.js), [`scenes.css`](app/static/css/scenes.css), [`audio.js`](app/static/js/core/audio.js), [`shell.js`](app/static/js/core/shell.js), [`settings.html`](app/templates/settings.html), [`intelligence.js`](app/static/js/pages/intelligence.js)):**
  - Added smooth cyclic 13-phase sky/sunlight/cloud/star interpolation (`midnight`, `pre-dawn`, `dawn`, `sunrise`, `early-morning`, `late-morning`, `midday`, `afternoon`, `golden-hour`, `sunset`, `civil-twilight`, `blue-hour`, `night`) derived dynamically from each location's real sunrise, sunset, daylight duration, and cloud cover (supporting seasonal shifts, both hemispheres, and polar extremes without hardcoded hours).
  - Enhanced Canvas 2D solar arc (`sunPosition`), warm golden-hour/sunset pastel skies & rose/gold cirrus sprites, realistic cloud/storm evening sunset dampening, gradual twilight star emergence, cloud-gated decorative meteors, rain/storm/snow/fog layers, subtle `body[data-atmos]` frosted-glass card adaptations, race-safe `audio.js` `buildSeq` crossfades, solar-aware `Future Weather Replay` frames, and 4 additional time preview presets in Settings (`morning`, `afternoon`, `golden-hour`, `twilight`).
- **Tests ([`tests/test_frontend_static.py`](tests/test_frontend_static.py), [`tests/test_api_weather.py`](tests/test_api_weather.py)):**
  - Added `test_immersive_mode_hides_entire_app_and_manages_focus_scroll`, `test_dynamic_24h_atmosphere_and_time_presets_are_wired`, `test_preview_isolation_day_night_weather_and_iana_clock_sync`, and `test_historical_hourly_and_current_derive_true_tz_dst_and_day_night`.

## [1.0.0] — 2026-12-14 (`main`, `9008696`)

### Released & Hardened (`v1.0.0`)
- **MET Norway Fallback Astronomical Sunrise, Sunset & Daylight ([`metno_service.py`](app/services/metno_service.py)):**
  - Added deterministic stdlib NOAA solar equations (`_solar_times()`) so live overview and 7-day forecast views display accurate local sunrise, sunset, daylight duration, and twilight scene transitions even when Open-Meteo quota triggers MET Norway fallback (leaving unprovided weather fields honestly `None`).
- **Provider Attribution & Toast Deduplication ([`prediction.py`](app/routers/prediction.py), [`compare.js`](app/static/js/pages/compare.js), [`hourly.js`](app/static/js/pages/hourly.js), [`daily.js`](app/static/js/pages/daily.js), [`ui.js`](app/static/js/core/ui.js)):**
  - Added `meta` fallback/attribution propagation on `POST /api/compare` and dynamic provider headers on `/hourly`, `/daily`, and `/compare` during MET Norway fallback.
  - Added active toast key deduplication in `toast()` so duplicate warning notifications do not stack.
- **SkyCast Trust & Weather Assistant Honest Fallback ([`intelligence.js`](app/static/js/pages/intelligence.js), [`intelligence_rules.js`](app/static/js/core/intelligence_rules.js)):**
  - Removed hardcoded `25°C` / current-temp fallback substitution in `renderTrust()` when live ML outputs are rate-limited or outside 25 km, displaying calibrated validation-residual offset spans and `"—"` Predicted Point instead; added fallback provider labeling in Adaptive AI, Weather Assistant, and CSV exports.
- **Worldwide Hybrid Geocoding, Map & Permission Upgrade ([`geocoding_service.py`](app/services/geocoding_service.py), [`location.py`](app/routers/location.py), [`config.py`](app/config.py), [`search.js`](app/static/js/core/search.js), [`map.html`](app/templates/map.html), [`map.js`](app/static/js/pages/map.js), [`shell.js`](app/static/js/core/shell.js), [`base.html`](app/templates/base.html)):**
  - Integrated configurable Komoot **Photon (OSM)** + **Open-Meteo Geocoding** hybrid worldwide autocomplete behind one unified `search.js` / `/api/location/search` path supporting suburbs, villages, mandals/taluks, railway/metro stations, airports, junctions, parks, and landmarks globally with gentle active-location proximity bias, commercial noise filtering (`shop`/`office`/eatery removal), spatial deduplication (`dedupeParts`), typo recovery, local-script handling, and category pills without touching Nominatim for autocomplete.
  - Added platform-specific `#geo-help-modal` dialog when browser location is denied/blocked (Retry Location / Continue without location; zero search auto-focus), upgraded `/map` with integrated `#map-search`, `#map-recenter`, rainfall, today's forecast summary, and interactive selected-point Leaflet popups, expanded `metno_service.resolve_timezone()` for global fractional/DST/IDL offsets, isolated `ml_cache` (`max_entries=12`), and removed `?? 0` / `?? 20/25` missing-data fabrications in `intelligence_rules.js`.
- **Portfolio Release Docs & Screenshots ([`README.md`](README.md), [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md), `docs/screenshots/`, [`TEST_REPORT.md`](TEST_REPORT.md), [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md), [`RESUME_AND_INTERVIEW.md`](docs/RESUME_AND_INTERVIEW.md)):**
  - Added verified real screenshots (`overview-sunny.png`, `ml-predictions-insights.png`, `intelligence-assistant.png`), finalized v1.0.0 portfolio README with architecture diagram, dataset/feature engineering, real metrics, Render live status, and cleanup audit.

## [Global High-Accuracy Location & Explicit Consent Correction] — 2026-12-14 (`main`, `a26911d`)

### Fixed & Improved
- **Session-Scoped Bengaluru Default & Explicit Use-My-Location Flow ([`store.js`](app/static/js/core/store.js), [`shell.js`](app/static/js/core/shell.js), [`geolocate.js`](app/static/js/core/geolocate.js), [`base.html`](app/templates/base.html)):**
  - New browser sessions immediately open to **Bengaluru, Karnataka, India** (`DEFAULT_LOCATION`) and load Bengaluru weather without auto-triggering `navigator.geolocation`, permission popups, modals, or search suggestions; selected/detected locations persist across pages within the session via `sessionStorage` and do not restore old `localStorage` or prior-session GPS coordinates.
  - Explicit `#locate-btn` clicks request fresh high-accuracy coordinates (`enableHighAccuracy: true`, `maximumAge: 0`), respect already-denied permission states without re-prompting, emit a single status/error toast, and no longer auto-focus `#global-search` on failure/denial.
- **Worldwide Locality Precision & Dynamic Suburb/Village Hierarchy ([`geocoding_service.py`](app/services/geocoding_service.py), [`location.py`](app/routers/location.py), [`map.js`](app/static/js/pages/map.js), [`overview.js`](app/static/js/pages/overview.js), [`intelligence.js`](app/static/js/pages/intelligence.js)):**
  - Separated locality-resolution precision (`round(..., 3)`, ~110 m, Nominatim `zoom=15` — falling back to `zoom=10` when device accuracy `> 10 km`) from weather cache precision (`round(..., 2)`, ~1.1 km) while excluding street/house addresses and filtering municipal ward/corporation noise.
  - Kept detected weather locality distinct from matched trained ML city in Overview and Adaptive AI cards when within 25 km, and preserved genuine local weather worldwide without ML coverage.
- **Default Animation Intensity (`High`) ([`store.js`](app/static/js/core/store.js), [`background.js`](app/static/js/core/background.js)):**
  - Set `DEFAULT_WEATHER_FX.intensity` and fallback intensity to `"high"`.
- **Tests:** Added Nominatim zoom/precision, worldwide hierarchy, and default-intensity `"high"` checks (`tests/test_api_weather.py`, `tests/test_frontend_static.py`).

## [Production Open-Meteo 429 Cooldown & MET Norway Fallback Fix] — 2026-12-13 (`feat/intelligence-hub`)

### Fixed & Improved
- **Confirmed & Resolved Production `HTTP 429` Quota Outages on Render Free ([`app/http.py`](app/http.py), [`app/services/weather_service.py`](app/services/weather_service.py), [`app/services/metno_service.py`](app/services/metno_service.py), [`app/config.py`](app/config.py)):**
  - Live probes on `https://sky-cast-ai.onrender.com/` confirmed `/api/weather/current`, `/forecast`, `/map-markers`, `/insights`, and `/predict` hit Open-Meteo HTTP `429` (`Retry-After: 3600`) on Render Singapore's shared outbound NAT IP (`api.open-meteo.com/v1/forecast`), while `/api/air-quality`, `/api/location/search`, and `/api/weather/historical` returned `200 OK`.
  - Added per-host `UpstreamQuotaError` circuit-breaker cooldown (`UPSTREAM_COOLDOWN_MAX_S=300`) so subsequent requests skip doomed Open-Meteo probes cleanly while reusing cached/stale bundles.
  - Separated live bundle history (`BUNDLE_PAST_DAYS=1`) from ML inference history (`ML_PAST_DAYS=8` on `timezone=GMT`, cached `30 min`), reducing dashboard Open-Meteo call weight while preserving 168 h lag ML accuracy.
  - Added keyless, CC BY 4.0 **MET Norway Locationforecast 2.0** (`ENABLE_MET_NO_FALLBACK=true`) automatic fallback with descriptive `User-Agent`, `30 min` cache reuse, bounded concurrency (`Semaphore(4)`), honest `None` for unavailable fields, and exact local timezone conversion (`cities.json` + optional `tz` parameter).
- **Frontend Request Deduplication & Session Fallback ([`app/static/js/core/api.js`](app/static/js/core/api.js), [`app/static/js/core/shell.js`](app/static/js/core/shell.js), [`app/static/js/pages/overview.js`](app/static/js/pages/overview.js), [`app/static/js/pages/hourly.js`](app/static/js/pages/hourly.js), [`app/static/js/pages/daily.js`](app/static/js/pages/daily.js), [`app/static/js/pages/intelligence.js`](app/static/js/pages/intelligence.js)):**
  - Added `sessionStorage` stale-weather fallback on transient 503/network failures (`meta.stale=true`), skipped redundant `quietScene()` fetches when same-location scene is `< 10 min` old, serialized `overview.js` insights after `cur`/`fc`/`mlDone` settle, and surfaced fallback attribution cleanly in the hero card, footer, and `About`.
- **Tests & Cost Registry ([`tests/fake_upstream.py`](tests/fake_upstream.py), [`tests/test_api_weather.py`](tests/test_api_weather.py), [`tests/test_docs.py`](tests/test_docs.py), [`COSTS.md`](COSTS.md)):**
  - Added mock `/metno` upstream and 3 regression tests (`237 passed, 3 skipped` offline; `3 passed, 237 deselected` live Open-Meteo) plus real live verification against `api.met.no`.

## [Pre-Deployment Verification, GitHub Sync & Hosting Audit] — 2026-12-13 (`feat/intelligence-hub`)

### Verified & Updated
- **GitHub Repository Sync (`https://github.com/Nithin10180/Sky-Cast-AI-`):** Uploaded both `main` (verified baseline tree `60e5315`, 216 files) and `feat/intelligence-hub` (complete Intelligence Hub release, 222 files) cleanly via fast-forward chunked commits on top of `87ce3f9`, keeping `.env` ignored/untracked and verifying all 32 files (`14,985,413` bytes, `100` trained estimators + `10` JSON metadata/samples + `manifest.json`) against SHA-256 hashes.
- **Full Automated & Live Verification:** Re-ran `pip check`, `compileall`, `node --check`, `python -m pytest -ra` (**234 passed, 3 skipped, 0 failed** in `97.33s`), and `$env:SKYCAST_LIVE="1" python -m pytest -m live -ra` (**3 passed, 234 deselected** in `22.88s`), plus a 25-route headless Chromium pre-deploy audit (`0` console errors, `0` failed HTTP `>=400` responses, sound & mute persistence across `/hourly` → `/map` → `/daily`, `1440×900` + `390×844` + `360×800` responsive checks, `179.1 MB` RSS after 20-prediction inference).
- **Vercel Hobby, Render Free & Supabase Free Compatibility Audit ([`COSTS.md`](COSTS.md), [`README.md`](README.md), [`DEVELOPMENT_STATUS.md`](DEVELOPMENT_STATUS.md), [`TEST_REPORT.md`](TEST_REPORT.md)):** Measured static `dist/` (`4.94 MB` across 87 files) vs full FastAPI Python runtime + ML bundle (`344.17 MB` packages + `14.29 MiB` `artifacts/` + `4.64 MB` `app/` ≈ `363.1 MB` local uncompressed equivalent), verified read-only serverless SQLite graceful fallback (`database.py`), and documented Render Free as primary host and Supabase Free as required for persistent prediction tracking.

## [Unreleased / Intelligence Tree Navigation, 12 Dedicated Views & Header Polish] — 2026-12-13 (`feat/intelligence-hub`)

### Added
- **Expandable Sidebar Categories & 12 Dedicated Intelligence Routes ([`app/main.py`](app/main.py), [`app/templates/base.html`](app/templates/base.html), [`app/templates/intelligence.html`](app/templates/intelligence.html), [`scripts/build_static.py`](scripts/build_static.py)):**
  - Kept `SkyCast Intelligence` as one primary navigation parent with 3 expandable/collapsible nested groups persisted in `localStorage["skycast.intel_nav"]` (**Predict & Understand**, **Plan Your Day**, **Explore Weather**).
  - Converted the single-panel workspace into a focused Discovery Hub (`/intelligence` with category filter tabs: `Overview`, `Predict & Understand`, `Plan Your Day`, `Explore Weather` and no long panel below the grid) plus 12 dedicated routes (`/intelligence/adaptive-ai`, `/trust`, `/explainable-ai`, `/scoreboard`, `/planner`, `/assistant`, `/comfort`, `/packing`, `/future-replay`, `/time-machine`, `/anomalies`, `/immersive`) supporting direct links, reload, Back/Forward `popstate` navigation, breadcrumbs, `Back to Intelligence Hub`, and source/limitation footers.
- **Top Header Polish, Shared Immersive Mode & Export Menus ([`app/templates/base.html`](app/templates/base.html), [`app/static/js/core/shell.js`](app/static/js/core/shell.js), [`app/static/css/app.css`](app/static/css/app.css)):**
  - Moved `#immersive-stage` into `base.html` and added a compact topbar `#header-fullscreen-btn` shortcut with clear tooltips across topbar controls so fullscreen sky view works from every page while merging `state.location` with API timezone offsets.
  - Replaced separate CSV/Print buttons on `/intelligence*` with compact `Export` dropdown menus (`Download CSV Report`, `Print Summary`) tailored per active view.
- **Targeted Dedicated View Enhancements ([`app/static/js/pages/intelligence.js`](app/static/js/pages/intelligence.js), [`app/static/js/core/intelligence_rules.js`](app/static/js/core/intelligence_rules.js)):**
  - **Adaptive AI:** Added `+1h`–`+24h` segmented controls, Persistence baseline comparison, interactive Chart.js bar chart with metric switcher (`Validation MAE`, `Test MAE`, `Test RMSE`, `Skill %`), issue/target timestamps, `n_val`, and `"ML vs Provider Difference"` label.
  - **SkyCast Trust:** Added horizontal Chart.js 80% temperature interval bar visualization across horizons alongside historical test coverage, calibration sample count, test period dates, and MAE/RMSE/R².
  - **Explainable AI:** Added expandable user-friendly & technical methodology sections contrasting global feature importance with live issuance context.
  - **Forecast Scoreboard:** Added city/model/horizon filters, `MSE` column, evaluation period, honest pending/insufficient tracking counts, and removed false verified badges on pending sets.
  - **Activity Planner:** Upgraded `scoreActivities()` with alternative windows, selectable duration (`Default / 1h / 2h / 3h`), spotlight panel, and next-24h hourly suitability strip.
  - **Future Replay, Time Machine & Anomalies:** Added large `.replay-hero-stage` preview stage cards and ERA5 hourly temperature distribution histogram (`#intel-anom-chart`).
  - Added lazy-loaded API fetching on non-ML views and built all 25 static HTML pages in `scripts/build_static.py`.

### Fixed
- Fixed template-literal backtick syntax error (`<code>hour_sin</code>` / `<code>hour_cos</code>` / `<code>temp_lag_*</code>`) in Explainable AI explanations and fixed `placeLabel` merging in `syncImmersiveOverlayData()`.

## [Unreleased / SkyCast Intelligence Hub & PWA] — 2026-12-13 (`feat/intelligence-hub`)

### Added
- **SkyCast Intelligence Hub ([`app/templates/intelligence.html`](app/templates/intelligence.html), [`app/static/js/pages/intelligence.js`](app/static/js/pages/intelligence.js), [`app/static/js/core/intelligence_rules.js`](app/static/js/core/intelligence_rules.js)):**
  - Added prominent sidebar entry (`SkyCast Intelligence` with `brain-circuit` icon in [`base.html`](app/templates/base.html)) and compact Overview discovery shortcut (`"Go beyond the forecast."` -> `Explore Intelligence` in [`index.html`](app/templates/index.html)) routed at `/intelligence` ([`app/main.py`](app/main.py)).
  - Added verified hero platform metrics read dynamically from `/api/models/metrics` `summary` (`100` trained models, `5` ML cities, `87,600` ERA5 records, `5` horizons `1/3/6/12/24h`), showing `Unavailable` when un-trained.
  - Implemented all 12 capabilities organized across **Predict and Understand** (Adaptive AI, SkyCast Trust, Explainable AI chart, Forecast Scoreboard), **Plan Your Day** (9-activity Planner, deterministic Weather Assistant, Personal Comfort Score persisted in `localStorage["skycast.comfort"]`, Smart Packing Assistant), and **Explore the Weather** (168h Future Weather Replay, ERA5 UTC Weather Time Machine, Weather Anomaly Detection, and full-viewport Immersive Weather Mode).
  - Added client-side CSV download and print summary stylesheet rules (`@media print` in [`app.css`](app/static/css/app.css)).
- **Backend Extensions (Zero Extra API Routes; Preserves 19 OpenAPI Paths):**
  - Enriched `forecast_payload` (`hours <= 168`) hourly frames with `wind_direction_deg`, `is_day`, and `scene` (`ui_scene` with parsed datetimes and weather scene string) in [`app/services/weather_service.py`](app/services/weather_service.py).
  - Added `include_hourly=true` (validating `<= 14` days prior to upstream fetch) to `GET /api/weather/historical` returning ERA5 UTC replay frames via `historical_hourly()` ([`app/routers/weather.py`](app/routers/weather.py)).
  - Exposed `val_mae`, `n_val`, and `summary` counts in `GET /api/models/metrics` ([`app/routers/prediction.py`](app/routers/prediction.py)).
- **Optional Installable PWA & Offline Fallback ([`app/static/manifest.webmanifest`](app/static/manifest.webmanifest), [`app/static/sw.js`](app/static/sw.js)):**
  - Served `/sw.js` at root origin and copied into static `dist/` (`scripts/build_static.py`) with network-first caching of shell assets and read-only weather responses (explicitly labeling offline fallbacks with `meta.stale = true` and `X-SkyCast-Offline-Cache: 1`, never caching `/api/location/reverse` or `/api/predict`).

### Fixed
- Eliminated ES sub-module cache staleness on local updates via dev `no-store, must-revalidate` + one-time per-hash `Clear-Site-Data: "cache"` (`app/main.py`), `skycast-shell-v2` cache cleanup in `sw.js`, and `updateViaCache: "none"` registration (`shell.js`).
- Removed `@view-transition { navigation: auto; }` from `app/static/css/app.css` to eliminate navigation `AbortError` console noise, hid off-screen mobile `.sidebar` when closed (`visibility: hidden`), prevented `.stat-pill` overflow, portaled `#immersive-stage` onto `document.body` so `position: fixed` spans `(0, 0, 100vw, 100vh)`, and fixed nested `appCtx.current.current` field lookups.

## [Unreleased / Local Atmospheric & Audio Upgrade] — 2026-12-13

### Added
- **Ambient Weather Audio System ([`app/static/js/core/audio.js`](app/static/js/core/audio.js), [`app/static/audio/`](app/static/audio/LICENSES.md)):**
  - Bundled 6 verified open-licensed Wikimedia Commons recordings locally (~3.0 MB total, zero runtime external requests): `birds.ogg` (412.8 KB, Public domain), `light-rain.ogg` (194.3 KB, Public domain), `heavy-rain.ogg` (571.8 KB, Public domain), `thunderclap.wav` (403.2 KB 8.6 s normalized excerpt, CC BY 4.0 Richard Humphries), `wind.ogg` (1,086.2 KB, CC0 1.0), and `night-crickets.ogg` (405.4 KB, Public domain), with procedural Web Audio fallback.
  - Routed output through a `DynamicsCompressorNode`, kept storm rain bed clean (`0.42`), ducked rain during strikes, and boosted `thunderclap.wav` (`1.75` gain) + speaker-audible fallback thunder (`140–1,200 Hz`) so thunder punches strongly over rain on built-in laptop speakers.
  - Added `#pop-sound-test` (`triggerSampleBurst()`) inside `#sound-pop`, honest `#sound-btn.is-active` / `.is-armed` states, automatic periodic thunderstorm thunder fallback (`scheduleAutoThunder()`), `tryAutoResumeAudio()` same-origin audio continuation when navigating across pages while unmuted, and one-tap cross-page audio resume fallback.
  - Upgraded sunny daylight motion in [`background.js`](app/static/js/core/background.js) and [`scenes.css`](app/static/css/scenes.css): stationary upper-right solar core with continuous downward-flowing Gaussian light streams (`sprites.rayPulse`) along 8 asynchronous volumetric beams (9–19 s cycles), cloud-corridor light transmission (`rayCloudFactor()`), subtly gliding optical lens flare circles, multi-depth parallax clouds, `14 s` CSS solar aura breathing, moon halo shimmer, and animated rain/snow/fog layers.
  - Applied per-scene `BiquadFilterNode` frequency shaping in `tryPlayRecording()` (`85 Hz` highpass + `880–980 Hz` lowpass softening wind/snow hiss at `0.32–0.40` gain, gentle `lowpass` on rain, `220 Hz` highpass cleanup on night crickets, `150 Hz` highpass on birds) for smoother ambience across all conditions.
  - Added refined atmospheric & UI motion: sunlit floating bokeh motes, rain horizon micro-splashes, rare night shooting stars, two-frequency snow swirl + icy/lightning hero icon glow, `card-rise` card entrance, and subtle nav/button hover micro-interactions (all disabled under reduced motion).
- **Topbar Sound Controls & Preview Pill ([`app/templates/base.html`](app/templates/base.html), [`app/static/js/core/shell.js`](app/static/js/core/shell.js), [`app/static/css/app.css`](app/static/css/app.css)):**
  - Added compact speaker button (`#sound-btn`) and popover (`#sound-pop`) for enable/disable, mute/unmute, 0–100% volume slider, thunder toggle, and live playback status.
  - Added simulated preview status chip (`#preview-pill` + `Return to Live Weather` button `#preview-exit`) in `#locbar`.
- **Weather Experience Settings & 11-Scene Preview ([`app/templates/settings.html`](app/templates/settings.html), [`app/static/js/pages/settings.js`](app/static/js/pages/settings.js), [`app/static/js/core/store.js`](app/static/js/core/store.js)):**
  - Added client-side settings persisted in `localStorage` (`skycast.weatherfx`): animation intensity (`low` / `medium` / `high`), sunlight rays, optical lens flare, rain-on-glass droplets, lightning branches, weather sounds, sound volume (0–100%), and thunder rumble sound.
  - Added 11 isolated visual/audio scene presets (`sunny`, `partly-cloudy`, `cloudy`, `drizzle`, `heavy-rain`, `thunderstorm`, `clear-night`, `snow`, `fog`, `sunrise`, `sunset`) persisted only in `sessionStorage` (`skycast.preview`) with zero impact on live forecasts, location, predictions, or ML metrics.
- **Regression Tests ([`tests/test_frontend_static.py`](tests/test_frontend_static.py), [`tests/test_api_weather.py`](tests/test_api_weather.py), [`tests/test_units_and_codes.py`](tests/test_units_and_codes.py)):**
  - Verified `partly-cloudy` / `partly-cloudy-night` and rain/thunder golden-hour priority in `ui_scene()`, geocoding `country_code` validation & deduplicated labels, and presence of all weather FX / sound / 11 preview controls.

### Changed
- **Atmospheric Sky & Particle Renderer ([`app/static/js/core/background.js`](app/static/js/core/background.js), [`app/static/css/scenes.css`](app/static/css/scenes.css)):**
  - Upgraded from simple falling streaks/stars to a multi-layer Canvas 2D sky engine capped at ~30 FPS and `dpr <= 1.5` using pre-rendered offscreen cirrus, cumulus, storm, and Gaussian-feathered ray sprites.
  - **Sunny (`sunny`):** Royal-blue multi-stop sky (`#0755D5` → `#2A74DF` → `#5CA2EA` → `#9ECAEF`), multi-layer glowing upper-right sun, 7 softly feathered diagonal volumetric sunlight rays, 5 subtle circular optical lens flares, wispy drifting cirrus streaks, and warm top-right hero glass highlight.
  - **Partly Cloudy (`partly-cloudy` / `partly-cloudy-night`):** Dynamic cloud cover & sun occlusion driven by live `cloud_cover_pct`.
  - **Rain (`rain` / `drizzle` / `heavy-rain`):** 3-depth raindrops tilted by live wind speed/direction, scaled by WMO weather code & `precipitation_mm`, plus subtle refracted rain-on-glass droplets.
  - **Thunderstorm (`thunderstorm`):** Dark storm cloud banks, wind-driven heavy rain, and recursive midpoint-displacement branching lightning bolts with cloud/card rim illumination (no rapid strobing; full-screen strobe disabled).
  - **Night, Snow, Fog, Sunrise, Sunset:** Silver-halo glowing moon + twinkling stars, 3-depth wind-drifted snow, drifting fog bands, and golden horizon glow/rays.
- **Location Search Ranking & Country Filter ([`app/services/geocoding_service.py`](app/services/geocoding_service.py), [`app/routers/location.py`](app/routers/location.py)):**
  - Added optional `country_code` query filter on `GET /api/location/search`, deduplicated identical `admin2`/`admin1` display labels, and ranked matches by exact/prefix match, populated place feature code, and population.
- **Scene Payload Plumbing ([`app/static/js/pages/overview.js`](app/static/js/pages/overview.js), [`app/static/js/core/shell.js`](app/static/js/core/shell.js)):**
  - Passed full live weather condition metrics (`weather.code`, `cloud_cover_pct`, `precipitation_mm`, `wind_speed_kmh`, `wind_direction_deg`) into `setScene()` and `setAudioScene()`, while guarding rapid city switches via request sequence tokens.

## [Baseline Local Audit, Real ML Training & QA] — Prior Local Commit (`9116cf4`)
- Fixed Windows `rss_mb()` memory check (`app/routers/system.py`), `tests/fake_upstream.py` `JSONResponse` import, proxy/event-loop handling, non-finite JSON coordinate checks, and mobile UI spacing.
- Collected 2 years of Open-Meteo ERA5 hourly data (`17,520` rows × 5 cities), trained 100 forecasting models (`artifacts/`), generated `docs/RESULTS.md` + 31 figures (`docs/figures/`), and verified live APIs & runtime RSS (`200.5–238.7 MB`).
