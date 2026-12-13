# artifacts/

Trained model files live here, one folder per city (`artifacts/<city>/…`) plus a `manifest.json` with SHA-256 hashes.

This folder ships with real-data artifacts for all five ML-enabled cities (`bengaluru`, `hyderabad`, `mumbai`, `kurnool`, `vijayawada`: 4 algorithms × 5 horizons = 100 models, ~14.3 MB total across 32 files), trained offline on two years of Open-Meteo ERA5 hourly reanalysis (`2024-12-07` to `2026-12-06` UTC). To refresh or retrain locally:

```powershell
python scripts/download_data.py --cities all-ml --years 2      # needs internet; ~10 requests
python scripts/train_models.py  --cities all-ml                 # offline, on your computer
python scripts/evaluate_models.py                              # figures + docs/RESULTS.md from the real artifacts
```

Commit `artifacts/` so Render (which deploys from git) ships it. Only files produced by `train_models.py` are ever
loaded, and only after their SHA-256 matches `manifest.json`; the app has no model-upload endpoint.
