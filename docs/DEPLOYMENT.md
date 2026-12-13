# Deployment (₹0)

Recommended: **one Render free web service** serves both the API and the pages. Vercel (frontend only) and Supabase
(persistent tracking) are optional. No step needs a credit card. See [COSTS.md](../COSTS.md) for limits.

> **Honest status:** The app, all 219 tests (216 offline + 3 live Open-Meteo), real-data training/evaluation (100 models, ~14.3 MB in `artifacts/`), live ML inference, bundled Public Domain/CC0 weather audio playback, and local Chromium browser verification have all been run and verified locally. Docker CLI 29.7.2 is installed, but the local Docker Desktop daemon (`dockerDesktopLinuxEngine`) was not running, so the Dockerfile build/run and live Render/Vercel/Supabase deployments have **not** been executed yet. Follow the steps below once authorized.

## 0. Prepare (on your computer)
```powershell
python scripts/download_data.py --cities all-ml --years 2     # real ERA5 data, ~10 API calls
python scripts/train_models.py  --cities all-ml               # offline; never on the free host
python scripts/evaluate_models.py                             # docs/RESULTS.md + docs/figures from the real artifacts
python -m pytest                                              # everything green?
Get-ChildItem artifacts -Recurse -File | Measure-Object Length -Sum   # total size of what you will commit
```
`artifacts/` **must be committed**: Render deploys from git and has an ephemeral disk. Keep it small (the Random
Forest is size-limited on purpose). If a single file would exceed GitHub's per-file limit, train fewer/shallower models.

## 1. GitHub
```powershell
git init ; git add . ; git commit -m "SkyCast AI" ; git branch -M main
git remote add origin https://github.com/<you>/skycast-ai.git ; git push -u origin main
```
`.env` is git-ignored. There are no secrets in the repository.

## 2. Render (free web service)
1. Render dashboard → **New → Blueprint** → pick the repo. `render.yaml` creates one **free** Docker web service in
   Singapore. (Manual alternative: New → Web Service → Docker → Instance type **Free**, Health check path `/api/health`.)
2. Set the environment variables it asks for:
   - `NOMINATIM_CONTACT` = your email or repo URL (Nominatim policy; reverse geocoding stays off without it)
   - `GITHUB_URL` = your repo URL (shows the footer link)
   - `DATABASE_URL` = optional, see step 3
3. **Do not add a payment method.** If a free limit is hit, free services are suspended instead of billed.
4. Deploy. First build takes a few minutes. Free services sleep after 15 min idle and take about a minute to wake;
   the first request after a sleep is slow (importing pandas/scikit-learn on 0.1 CPU).

## 3. Optional: persistent tracking with Supabase (free)
Without it, prediction tracking uses SQLite on the **ephemeral disk**: it works but is erased on every restart/redeploy,
and the Accuracy page says so.
1. supabase.com → new project (free). Settings → Database → copy the **connection string**. If your host cannot reach the
   direct (IPv6) address, use the pooler string from the same page.
2. Render → service → Environment → `DATABASE_URL` = that string. `postgres://` / `postgresql://` are accepted; the app
   rewrites them for SQLAlchemy (covered by a unit test). The table is created automatically on start.
3. Free projects pause after a week of inactivity; restore from the dashboard. **Do not use Render's free Postgres** here:
   it expires after 30 days.

*Not tested here:* a live connection to PostgreSQL (the sandbox had none). The SQLAlchemy model uses only portable types.

## 4. Verify after deploy
```powershell
curl https://<service>.onrender.com/api/health          # {"status":"ok",...}
curl https://<service>.onrender.com/api/ready           # ml_trained_cities, tracking state, memory_rss_mb
```
- `ml_trained_cities` should list your five cities; if empty the UI shows **"ML model not trained"** (artifacts not committed).
- `memory_rss_mb` is the process's resident memory. Compare it with the 512 MB limit after browsing a few cities and the
  Lab page, and record the number in your README (see "Measured memory" there for what the sandbox measured).
- Open `/`, `/lab`, `/analytics`, `/accuracy`.

## 5. Optional: Vercel frontend + Render API (split)
Only if you want the pages on Vercel. The browser then talks only to Vercel, which proxies `/api/*` to Render
(no CORS needed).
```powershell
python scripts/build_static.py --api-origin https://<service>.onrender.com   # writes dist/ incl. vercel.json
cd dist ; npx vercel --prod
```
The generated `vercel.json` carries the rewrite and the **same CSP** as the API (shared code, tested). The bundle was
verified in a browser against a local emulator of Vercel's clean-URL, header and rewrite behaviour; it has **not** been
deployed to real Vercel. Direct browser→Render calls (`window.SKYCAST_API_BASE` + `CORS_ORIGINS`) also work in code but
require adding the API origin to `connect-src` in the CSP.

## 6. Optional: verifying predictions on a schedule
Verification is **on demand**: the Accuracy page's *Verify pending now* button, or
```powershell
python scripts/reconcile_predictions.py
```
ERA5 lags real time by ~5 days, so predictions are verifiable ~6 days after their target time. No paid worker, queue or
cron is required. If you want it automatic, schedule that script/endpoint yourself with any free scheduler you trust
(optional, and not part of this project).

## 7. Run the image locally (needs Docker Desktop)
```powershell
docker build -t skycast-ai .
docker run --rm -p 10000:10000 --env-file .env skycast-ai      # http://localhost:10000
```
*Not tested here (no Docker daemon in the build sandbox).*

## Troubleshooting
| Symptom | Likely cause / fix |
|---|---|
| "ML model not trained" everywhere | `artifacts/` not committed or empty; check `/api/ready` → `ml_trained_cities`. |
| 503 "quota exceeded" | Open-Meteo free limit reached; cached/stale data is served where it exists; retry later. |
| Tracking says "temporary storage" | No `DATABASE_URL`; expected on Render free. Add Supabase (step 3). |
| Location shows coordinates, not a name | `NOMINATIM_CONTACT` not set (reverse geocoding is off until it is). |
| Very slow first load | Free instance waking from sleep (≈1 min) on 0.1 CPU. |
| Service restarts under load | Memory near 512 MB: lower `MODEL_CACHE_SIZE` to 1, keep one worker. |
