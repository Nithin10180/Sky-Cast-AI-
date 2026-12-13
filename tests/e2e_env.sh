# Source this to point the app at the fake upstream (tests/fake_upstream.py) running on :9001.
export OPEN_METEO_FORECAST_URL=http://127.0.0.1:9001/v1/forecast
export OPEN_METEO_ARCHIVE_URL=http://127.0.0.1:9001/v1/archive
export OPEN_METEO_GEOCODING_URL=http://127.0.0.1:9001/v1/search
export OPEN_METEO_AIR_QUALITY_URL=http://127.0.0.1:9001/v1/air-quality
export NOMINATIM_URL=http://127.0.0.1:9001/reverse
export NOMINATIM_CONTACT=tests@example.invalid
export HTTP_BACKOFF_S=0.05
