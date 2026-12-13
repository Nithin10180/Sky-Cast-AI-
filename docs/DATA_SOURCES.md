# Data sources and attribution

| Data | Provider | Endpoint used | Notes |
|---|---|---|---|
| Current weather, hourly/daily provider forecast, ML live inputs | Open-Meteo (CC BY 4.0) | `api.open-meteo.com/v1/forecast` | Free, keyless, non-commercial. Labelled "external provider forecast, not the ML model". |
| Historical hourly data, ML training and verification reference | Open-Meteo Historical Weather API serving **ERA5 reanalysis** (ECMWF / Copernicus Climate Change Service) | `archive-api.open-meteo.com/v1/archive` | Reanalysis = model-based reconstruction, **not station observations**; ~5 days latency. |
| City search | Open-Meteo Geocoding | `geocoding-api.open-meteo.com/v1/search` | Source of the autocomplete. |
| Air quality (US AQI, pollutants) | Open-Meteo Air Quality (CAMS model estimates) | `air-quality-api.open-meteo.com/v1/air-quality` | Model estimates, not monitor readings. |
| Reverse geocoding | Nominatim (OpenStreetMap) | `nominatim.openstreetmap.org/reverse` | One-off, cached, ≤1 req/s, identified by `NOMINATIM_CONTACT`. |
| Map tiles | OpenStreetMap | `tile.openstreetmap.org` | Attribution on the map; no prefetching. |

Required credits are shown in the site footer, the About page and the map. Insights (`/api/insights`) are rule-based
Python over the numbers above, informational only, **not official warnings**.
