# Data sources and attribution

| Data | Provider | Endpoint used | Notes |
|---|---|---|---|
| Current weather, hourly/daily provider forecast, ML live inputs | Open-Meteo (CC BY 4.0) | `api.open-meteo.com/v1/forecast` | Free, keyless, non-commercial. Labelled "external provider forecast, not the ML model". |
| Fallback live weather, hourly/7-day forecast, map markers & compare | MET Norway Locationforecast 2.0 (CC BY 4.0 / NLOD 2.0) | `api.met.no/weatherapi/locationforecast/2.0/complete` | Automatic free fallback when Open-Meteo is quota-paused/unreachable; sunrise, sunset & daylight derived deterministically from NOAA solar geometry while missing meteorological fields remain `Unavailable`. |
| Historical hourly data, ML training and verification reference | Open-Meteo Historical Weather API serving **ERA5 reanalysis** (ECMWF / Copernicus Climate Change Service) | `archive-api.open-meteo.com/v1/archive` | Reanalysis = model-based reconstruction, **not station observations**; ~5 days latency. |
| City & global place search | Photon (Komoot / OpenStreetMap) + Open-Meteo Geocoding | `photon.komoot.io/api/` & `geocoding-api.open-meteo.com/v1/search` | Hybrid global autocomplete covering cities, suburbs, villages, mandals/taluks, stations, airports, parks, and landmarks (OSM `ODbL`; commercial shops/offices filtered out; Nominatim is never used for autocomplete). |
| Air quality (US AQI, pollutants) | Open-Meteo Air Quality (CAMS model estimates) | `air-quality-api.open-meteo.com/v1/air-quality` | Model estimates, not monitor readings. |
| Reverse geocoding | Nominatim (OpenStreetMap) | `nominatim.openstreetmap.org/reverse` | One-off, cached, ≤1 req/s, identified by `NOMINATIM_CONTACT`. |
| Map tiles | OpenStreetMap | `tile.openstreetmap.org` | Attribution on the map; no prefetching. |

Required credits are shown in the site footer, the About page and the map. Insights (`/api/insights`) are rule-based
Python over the numbers above, informational only, **not official warnings**.
