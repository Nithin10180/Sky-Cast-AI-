# AGENTS.md - instructions for AI coding agents (Antigravity, Claude Code, Copilot, ...)

SkyCast AI: FastAPI backend + vanilla-JS frontend + offline-trained scikit-learn temperature models. Zero-cost by design.

## Commands (PowerShell)
```powershell
py -3.13 -m venv .venv ; .\.venv\Scripts\Activate.ps1      # Python 3.12+ required
pip install -r requirements-dev.txt                         # add requirements-ml.txt for training reports
Copy-Item .env.example .env
uvicorn app.main:app --reload                               # http://localhost:8000  (docs at /docs)
python -m pytest                                            # full suite, no internet needed
$env:SKYCAST_LIVE="1"; python -m pytest -m live             # optional: hits the REAL Open-Meteo API
python scripts/download_data.py --cities all-ml --years 2
python scripts/train_models.py --cities all-ml              # offline only
python scripts/evaluate_models.py                           # figures + docs/RESULTS.md from real artifacts
```

## Layout
- `app/main.py` app factory, security headers, page routes · `app/config.py` all settings (env-driven) · `app/cities.json` city list + `ml_enabled`
- `app/routers/` HTTP layer (thin) · `app/services/` weather, air quality, geocoding, insights, analytics, prediction/tracking
- `app/ml/` feature engineering, splits/metrics, training, artifact registry + live inference (never imported by training-free paths except `inference`)
- `app/static/js/{core,pages}` ES modules, one per page · `app/templates/` Jinja pages · `tests/` pytest with a fake upstream
- `artifacts/` trained models (committed, SHA-256 manifest) · `scripts/` CLIs · `docs/` methodology, deployment

## Non-negotiable rules
1. **Zero cost.** No paid APIs, LLM APIs, Redis/Celery/workers/cron, paid storage, GPUs, or services needing a card. Never raise a plan or enable overages. If something is not free, offer a free alternative or disable it behind a flag. Update `COSTS.md` when adding any external service.
2. **Never fabricate results.** No invented metrics, accuracy, screenshots, URLs or test output in code, UI, README or resume text. Numbers come from `artifacts/*/metadata.json` or from a command you actually ran. If artifacts are absent the UI says **"ML model not trained"**.
3. **No leakage.** Features use only data available at issue time; splits are chronological with purge/embargo; hyper-parameters are chosen on validation; test is scored once. Never use random splits. A suspiciously perfect score is a bug.
4. **ERA5 is reanalysis, not station observations.** Label it so. The external provider forecast and the ML forecast must stay visibly distinct (amber = SkyCast ML, blue = provider).
5. **Training happens offline**, never at startup or build. The server only loads artifacts whose SHA-256 matches `manifest.json`. No upload endpoints, no loading user-supplied pickle/joblib.
6. **Memory budget: Render free = 512 MB, 0.1 CPU.** One Uvicorn worker, bounded caches (`CACHE_MAX_ENTRIES`, `MODEL_CACHE_SIZE`), no heavy imports at module level in request paths, measure with `/api/ready` → `memory_rss_mb`.
7. **Be polite to upstreams.** Cache + single-flight + stale-on-error; Nominatim ≤ 1 req/s with an identifying contact, never for autocomplete; OSM tiles with attribution, no prefetching; combine Open-Meteo requests.
8. **Privacy.** Precise browser location stays in `sessionStorage` (2 dp) and is never stored server-side or in `localStorage`; the tracking table has no coordinates, IP or user id; `httpx` INFO logging stays off and the Docker command passes `--no-access-log` (both would otherwise write coordinates to logs).
9. **Security.** No secrets in code (env vars only); CSP is `script-src 'self'` (no inline scripts/handlers; the CSP string lives in `app.main.content_security_policy`); errors use the `{"error":{"code","message","details"}}` envelope and never leak internals; validate every input (lat/lon ranges, NaN, date ranges, list sizes).
10. **Frontend:** vanilla JS + vendored Chart.js/Leaflet/Lucide (no CDN, no React/Angular/Next). Every async region needs loading, empty, error (with Retry) and stale states. Respect `prefers-reduced-motion`, keyboard focus, mobile widths.

## Definition of done
`python -m pytest` is green (state exact counts, and what was skipped or not run) · `node --check` passes on edited JS · docs updated · no new external service without a `COSTS.md` row · claims in docs match what you ran.

## Gotchas
- Tests import fixtures from `tests/conftest.py`; **never `import tests.conftest`** (it loads a second copy with a different fake-upstream port). Use the `scene` fixture to steer the fake upstream.
- Open-Meteo timestamps: ML paths request `timezone=GMT`; dashboard paths use the location's local time. Don't mix them.
- Windows needs the `tzdata` package for `zoneinfo`. It is in `requirements.txt`.
- Rate limits default to 300/min per IP because one page view makes ~8 API calls.
