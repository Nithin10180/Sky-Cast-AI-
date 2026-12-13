# COSTS.md - every external service, its free limits, and what happens if you exceed them

**Target software, API and hosting cost: ₹0.** No service below needs an API key, a credit card or a billing account
in the recommended setup. Free-tier figures were read from each provider's official page during this build
(dates in the last column); providers change terms, so re-check the linked page before you rely on a number.

| Service | Purpose in SkyCast AI | Official pricing / policy page | Free usage limits (as read) | If you exceed them | Checked |
|---|---|---|---|---|---|
| **Open-Meteo** (forecast, archive/ERA5, geocoding, air quality APIs) | All weather data, historical analytics, ML training data, city search, AQI | https://open-meteo.com/en/pricing · terms: https://open-meteo.com/en/terms | Free tier is for **non-commercial** use, no key. 600 calls/min, 5,000/hour, 10,000/day, 300,000/month. Data licensed **CC BY 4.0** (attribution is shown in the footer and About page). | Requests are rejected (HTTP 429) until the window resets; the app then serves cached data marked *stale* or shows a clear "quota exceeded" message. Commercial use needs a paid Open-Meteo plan, which this project never enables. No key means nothing can be billed automatically. | 2026-12 (this build) |
| **Nominatim (OpenStreetMap)** | Reverse geocoding of the browser's location, one-off, server-side | https://operations.osmfoundation.org/policies/nominatim/ | Max **1 request/second**, identifying contact required, results must be cached, **no autocomplete**, no bulk use. SkyCast sends ~1 call per *new* location, caches 7 days, serialises calls to ≤1/s, and stays **off until `NOMINATIM_CONTACT` is set**. | The OSM operators may block the IP/app. The app then falls back to showing coordinates. Free alternative if ever blocked: skip reverse geocoding (it is optional). | 2026-12 |
| **OpenStreetMap tile server** | Map background (Leaflet) | https://operations.osmfoundation.org/policies/tiles/ | Attribution required (shown on the map), valid Referer/User-Agent, **no bulk download or prefetching**, light use only. | Tiles can be refused for heavy use. A map-only feature then degrades; swap `TILE_URL` in `app/static/js/core/mapkit.js` for any free provider whose terms you accept. | 2026-12 |
| **Render** free web service | Hosts the API and the pages (one service) | https://render.com/docs/free · compute plans: https://render.com/docs/compute-plans | One free web service instance (**512 MB RAM, 0.1 CPU** per https://render.com/docs/compute-plans), **spins down after 15 minutes without traffic** (about one minute to wake), **750 free instance hours per workspace per month**, **ephemeral filesystem** (changes lost on redeploy/restart/spin-down), no persistent disk, cannot scale beyond one instance. Free bandwidth/build minutes are included. | If instance hours run out, free services are **suspended until next month**. Render's page says exceeding bandwidth *bills a supplementary amount, or suspends free services if no payment method is on file*: **add no payment method** and the worst case is suspension, not a charge. `render.yaml` pins `plan: free` and defines no paid resource. | 2026-12 (re-read 2026-12-11) |
| **Render free Postgres** | **Not used.** | same page | 1 GB, **expires 30 days after creation** (+14-day grace). | n/a. Deliberately avoided, because tracking data would be deleted. | 2026-12 |
| **Supabase** free project (optional) | Persistent storage for prediction tracking (`DATABASE_URL`) | https://supabase.com/pricing | 500 MB database, 2 active free projects, projects **pause after one week of inactivity** (restore from dashboard), 5 GB egress. | Free projects are limited or paused, not billed, unless you upgrade. Without it, tracking uses temporary SQLite and the UI says so. The tracking table holds only city, model, horizon, times and temperatures (no user location, no IP). | 2026-12 |
| **Vercel** Hobby (optional, frontend only) | Static pages for the split deployment (`scripts/build_static.py`) | https://vercel.com/docs/plans/hobby · https://vercel.com/docs/limits/fair-use-guidelines | Free. Includes **100 GB Fast Data Transfer, 1,000,000 CDN requests/month, 100 deployments/day**. | On Hobby you must **wait about 30 days** for the limited feature (the team can be paused); nothing is billed unless you upgrade to Pro, which this project never does. Check Vercel's Terms (fair-use section) before using Hobby for anything commercial. | 2026-12-11 |
| **GitHub** Free | Source hosting; Render/Vercel deploy from it | https://docs.github.com/en/get-started/learning-about-github/githubs-plans | Unlimited public repositories; 2,000 Actions minutes/month (no workflows are required). | Not applicable to this project. | 2026-10 (docs page copy) |
| **Leaflet 1.9.4 / Chart.js 4.6.3 / Lucide 1.89.0** | Map, charts, icons, **vendored locally** (no CDN at runtime) | licences in `app/static/vendor/` | BSD-2 / MIT / ISC. | none | - |
| **Fraunces, Instrument Sans** | Typefaces, **self-hosted** (no Google Fonts request) | licences in `app/static/vendor/fonts/` | SIL OFL 1.1. | none | - |
| **Ambient Weather Audio** (birds, rain, thunderclap, wind, crickets) | Real weather soundscapes **bundled locally** in `app/static/audio/` (no runtime external requests) | licences in `app/static/audio/LICENSES.md` (Wikimedia Commons sources) | Public domain / CC0 1.0 / CC BY 4.0 (Richard Humphries — `thunderclap.wav`, free with attribution). | none | 2026-12 |
| **Free subdomains** (`*.onrender.com`, `*.vercel.app`) | Public URL | n/a | Included. | A custom domain is **not** required and not purchased. | - |

## Things this project deliberately does not use
Paid or LLM APIs (the "insights" are rule-based Python), Redis, Celery/background workers, cron services, GPUs,
Kubernetes, object storage, paid map/weather overlays, analytics/tracking scripts, Render persistent disks.
Prediction verification runs **on demand** (a button, or a script you may schedule yourself); nothing is scheduled
on a paid worker.

## Ways to accidentally spend money (and how the project prevents them)
- Adding a card to Render/Vercel/Supabase and upgrading plans: the project never asks for it; `render.yaml` hard-codes `plan: free`.
- Commercial use of Open-Meteo's free tier: not allowed by their terms; this is a portfolio/non-commercial project (stated in About).
- Heavy traffic: per-IP rate limits (`RATE_LIMIT_PER_MIN`, `RATE_LIMIT_PREDICT_PER_MIN`), 10-minute weather cache, single-flight upstream calls, and stale-on-error behaviour keep upstream usage far below the limits above.

## Data attribution (shown in the app)
Weather, air-quality and geocoding data by Open-Meteo.com (CC BY 4.0). Historical hourly data is **ERA5 reanalysis**
(a model-based reconstruction, *not* station observations; contains modified Copernicus Climate Change Service
information). Maps and place names © OpenStreetMap contributors.
