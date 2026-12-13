# Limitations of the free setup (and how the app copes)

| Limitation | Source | Effect | Mitigation in the app |
|---|---|---|---|
| 512 MB RAM, 0.1 CPU | Render free plan | Memory ceiling; slow cold imports and CPU-bound pandas/sklearn calls | One worker, bounded caches, ≤2 model bundles in RAM, small Random Forest, no training on the host, `memory_rss_mb` in `/api/ready` |
| Sleeps after 15 min idle (~1 min wake) | Render | First request after idle is slow; in-memory caches are empty | Cache is rebuilt lazily; health check is light; README says so |
| 750 free instance hours/month | Render | Suspended until next month if exhausted | Nothing to pay; see COSTS.md |
| Ephemeral filesystem | Render | SQLite tracking and any download are lost on restart | UI labels tracking storage as **temporary**; optional Supabase `DATABASE_URL` |
| Supabase project pauses after a week idle | Supabase | Tracking writes fail until restored | App detects DB errors, disables tracking gracefully, says why |
| Open-Meteo free quota (600/min, 5,000/h, 10,000/day, 300k/month), non-commercial | Open-Meteo | 429s under heavy use | 10-min weather cache, single-flight, stale-on-error with a visible "stale" label, per-IP limits |
| Nominatim ≤ 1 req/s, no autocomplete | OSM | Place names may be missing | Search uses Open-Meteo geocoding; reverse lookups cached 7 days and serialised; off until a contact is set |
| ERA5 is delayed ~5 days | Open-Meteo archive | Predictions are verifiable only ~6 days later; analytics end ~6 days ago | Pending state is explained in the UI; analytics clamps the end date |
| No persistent worker/cron | Free tier | Nothing verifies predictions automatically | On-demand verify button / script |
| No weather radar/satellite | Cost | No true precipitation-radar layer | The map shows live temperatures and says it is not radar; an optional overlay needs your own free provider (`OVERLAY_TILE_URL`) |
| Per-IP rate limit is in-memory | Single worker | Resets on restart; best-effort only (behind a proxy the client IP comes from `X-Forwarded-For`) | Adequate for a portfolio demo; not a security boundary |
