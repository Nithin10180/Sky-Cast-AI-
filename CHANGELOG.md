# Changelog — SkyCast AI

All notable changes in the local workspace are recorded below.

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
