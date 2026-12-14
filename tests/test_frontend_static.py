"""Static integrity of the frontend: every referenced asset exists, nothing loads from a CDN, CSP-clean, licences shipped."""
import re
from pathlib import Path

import pytest

APP = Path(__file__).resolve().parent.parent / "app"
STATIC = APP / "static"
TEMPLATES = sorted((APP / "templates").glob("*.html"))
JS = sorted(p for p in STATIC.rglob("*.js") if "vendor" not in p.parts)
CSS = sorted(p for p in STATIC.rglob("*.css") if "vendor" not in p.parts)


def test_every_page_has_its_template_and_its_page_module():
    from app.main import PAGES, _static_hash
    assert _static_hash().startswith("1.0.0-")
    for path, template, key in PAGES:
        assert (APP / "templates" / template).exists(), template
        assert (STATIC / "js" / "pages" / f"{key}.js").exists(), f"base.html loads /static/js/pages/{key}.js"


@pytest.mark.parametrize("tpl", TEMPLATES, ids=lambda p: p.name)
def test_templates_reference_only_existing_local_assets(tpl):
    text = tpl.read_text(encoding="utf-8")
    for ref in re.findall(r'(?:src|href)="(/static/[^"{?#]+)', text):
        assert (APP / ref.lstrip("/")).exists(), f"{tpl.name} references missing {ref}"
    for ref in re.findall(r'(?:src|href)="(https?://[^"]+)"', text):
        assert 'rel="stylesheet"' not in text.split(ref)[0].rsplit("<", 1)[-1], f"external stylesheet {ref}"


@pytest.mark.parametrize("tpl", TEMPLATES, ids=lambda p: p.name)
def test_templates_are_csp_clean_no_inline_scripts_or_handlers(tpl):
    text = tpl.read_text(encoding="utf-8")
    for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", text, re.S):
        assert "src=" in m.group(1) and not m.group(2).strip(), f"inline script in {tpl.name}"
    assert not re.search(r"\son(click|load|error|change|input|submit)=", text, re.I), "inline event handler (blocked by CSP)"
    assert "javascript:" not in text.lower()


def test_no_runtime_resource_comes_from_a_cdn():
    bad = re.compile(r"(cdn\.|cdnjs|unpkg|jsdelivr|googleapis|gstatic|fonts\.google|bootstrapcdn)", re.I)
    for p in [*TEMPLATES, *JS, *CSS]:
        assert not bad.search(p.read_text(encoding="utf-8")), f"CDN reference in {p.name}"
    for p in CSS:
        assert not re.search(r"url\(\s*['\"]?https?:", p.read_text(encoding="utf-8")), f"remote url() in {p.name}"


def test_relative_js_imports_resolve():
    pat = re.compile(r"""(?:from|import)\s*\(?\s*["'](\.{1,2}/[^"']+)["']""")
    for p in JS:
        for imp in pat.findall(p.read_text(encoding="utf-8")):
            assert (p.parent / imp).resolve().exists(), f"{p.relative_to(STATIC)} imports missing {imp}"


def test_vendored_libraries_ship_with_their_licences_and_fonts_exist():
    v = STATIC / "vendor"
    for f in ["chart.umd.js", "lucide.min.js", "leaflet/leaflet.js", "leaflet/leaflet.css", "LICENSE-chartjs.md", "LICENSE-lucide.txt",
              "LICENSE-leaflet.txt", "fonts/LICENSE-fraunces-OFL.txt", "fonts/LICENSE-instrument-sans-OFL.txt"]:
        assert (v / f).exists() and (v / f).stat().st_size > 200, f
    assert len(list((v / "fonts").glob("*.woff2"))) == 5


def test_required_attributions_are_present_in_the_ui():
    base = (APP / "templates" / "base.html").read_text(encoding="utf-8")
    about = (APP / "templates" / "about.html").read_text(encoding="utf-8")
    mapkit = (STATIC / "js" / "core" / "mapkit.js").read_text(encoding="utf-8")
    assert "Open-Meteo" in base and "CC BY 4.0" in (base + about)
    assert "OpenStreetMap" in mapkit and "openstreetmap.org/copyright" in mapkit  # OSM tile attribution is mandatory
    assert "Nominatim" in about and "ERA5" in about + base + (STATIC / "js" / "pages" / "analytics.js").read_text(encoding="utf-8")


def test_ml_vs_provider_are_visibly_distinguished_in_copy():
    css = (STATIC / "css" / "app.css").read_text(encoding="utf-8")
    assert "--accent-ml: #ffb454" in css and "--accent-provider: #7aa7ff" in css  # amber = SkyCast ML, blue = external provider
    assert "not a prediction from the SkyCast ML models" in (APP / "services" / "weather_service.py").read_text(encoding="utf-8")


def test_no_hardcoded_secrets_or_keys_anywhere_in_the_project():
    root = APP.parent
    pat = re.compile(r"""(?i)(api[_-]?key|secret|token|password|passwd)\s*[:=]\s*["'][A-Za-z0-9_\-]{16,}["']""")
    hits = []
    for p in root.rglob("*"):
        if p.suffix not in {".py", ".js", ".html", ".json", ".yaml", ".yml", ".toml", ".env", ".md"} or not p.is_file():
            continue
        if any(x in p.parts for x in ("vendor", "node_modules", ".venv", "venv", "__pycache__", "dist", "data", "artifacts")):
            continue
        for m in pat.finditer(p.read_text(encoding="utf-8", errors="ignore")):
            hits.append(f"{p.relative_to(root)}: {m.group(0)[:40]}")
    assert not hits, hits


def test_geolocation_is_never_persisted_in_localstorage():
    js = "\n".join(p.read_text(encoding="utf-8") for p in JS)
    # the precise (2 dp-rounded) position may only be held in sessionStorage; localStorage keeps just chosen/recent named places
    assert "sessionStorage" in js
    geo = (STATIC / "js" / "core" / "geolocate.js").read_text(encoding="utf-8")
    assert "localStorage" not in geo


def test_weather_experience_and_audio_controls_are_wired():
    base = (APP / "templates" / "base.html").read_text(encoding="utf-8")
    settings = (APP / "templates" / "settings.html").read_text(encoding="utf-8")
    audio = (STATIC / "js" / "core" / "audio.js").read_text(encoding="utf-8")
    for el_id in ["sound-btn", "sound-pop", "pop-sound-enable", "pop-sound-vol", "pop-sound-test", "preview-pill", "preview-exit"]:
        assert el_id in base, el_id
    for el_id in ["fx-intensity", "fx-sun-rays", "fx-lens-flare", "fx-rain-glass", "fx-lightning", "fx-sound-enabled", "fx-sound-volume", "fx-thunder-sound", "fx-preview-reset"]:
        assert el_id in settings, el_id
    for pv in ["sunny", "partly-cloudy", "cloudy", "drizzle", "heavy-rain", "thunderstorm", "clear-night", "snow", "fog", "sunrise", "sunset"]:
        assert f'data-preview="{pv}"' in settings, pv
    assert "AudioContext" in audio and "OPTIONAL_AUDIO_SOURCES" in audio and "createDynamicsCompressor" in audio and "triggerSampleBurst" in audio and "tryAutoResumeAudio" in audio
    audio_dir = STATIC / "audio"
    for fname in ["birds.ogg", "light-rain.ogg", "heavy-rain.ogg", "wind.ogg", "night-crickets.ogg"]:
        p = audio_dir / fname
        assert p.exists() and p.read_bytes()[:4] == b"OggS", fname
    wav = audio_dir / "thunderclap.wav"
    assert wav.exists() and wav.read_bytes()[:4] == b"RIFF"
    assert (audio_dir / "LICENSES.md").exists()


def test_intelligence_hub_and_pwa_assets_are_wired():
    import json
    base = (APP / "templates" / "base.html").read_text(encoding="utf-8")
    index = (APP / "templates" / "index.html").read_text(encoding="utf-8")
    intel = (APP / "templates" / "intelligence.html").read_text(encoding="utf-8")
    assert 'href="/intelligence"' in base and "SkyCast Intelligence" in base
    for grp in ['data-intel-group="predict"', 'data-intel-group="plan"', 'data-intel-group="explore"', "header-fullscreen-btn", "immersive-stage", "imm-sound-btn", "imm-exit-btn"]:
        assert grp in base, grp
    assert 'href="/intelligence"' in index and "Explore Intelligence" in index
    for el_id in ["intel-hub-view", "intel-feature-view", "intel-cat-tabs", "intel-stats", "stat-models", "stat-cities", "stat-rows", "stat-horizons", "ws-body", "hub-export-pop", "feat-export-pop", "feat-sources"]:
        assert el_id in intel, el_id
    for feat in ["adaptive-ai", "trust", "explainable-ai", "scoreboard", "planner", "assistant", "comfort", "packing", "future-replay", "time-machine", "anomalies", "immersive"]:
        assert f'href="/intelligence/{feat}"' in base and f'href="/intelligence/{feat}"' in intel, feat
    manifest = json.loads((STATIC / "manifest.webmanifest").read_text(encoding="utf-8"))
    assert manifest["start_url"] == "/" and manifest["icons"]
    for icon in manifest["icons"]:
        assert (APP / icon["src"].lstrip("/")).exists()
    assert (STATIC / "sw.js").exists()


def test_location_behaviour_is_explicit_high_accuracy_and_session_scoped():
    geo = (STATIC / "js" / "core" / "geolocate.js").read_text(encoding="utf-8")
    shell = (STATIC / "js" / "core" / "shell.js").read_text(encoding="utf-8")
    store = (STATIC / "js" / "core" / "store.js").read_text(encoding="utf-8")
    ui = (STATIC / "js" / "core" / "ui.js").read_text(encoding="utf-8")
    intel = (STATIC / "js" / "pages" / "intelligence.js").read_text(encoding="utf-8")
    rules = (STATIC / "js" / "core" / "intelligence_rules.js").read_text(encoding="utf-8")
    base = (APP / "templates" / "base.html").read_text(encoding="utf-8")
    map_html = (APP / "templates" / "map.html").read_text(encoding="utf-8")
    map_js = (STATIC / "js" / "pages" / "map.js").read_text(encoding="utf-8")
    assert "enableHighAccuracy: true" in geo and "maximumAge: 0" in geo and "1000" in geo and "approx:" in geo
    assert "firstVisitLocation" not in shell and "#global-search" not in shell.split("export function reportGeoError")[1].split("openGeoHelpModal")[0]
    assert 'ls.get("skycast.location"' not in store and "skycast.session_loc" in store
    assert 'name: "Bengaluru"' in store and "DEFAULT_LOCATION" in shell
    assert 'intensity: "high"' in store and '|| "high"' in (STATIC / "js" / "core" / "background.js").read_text(encoding="utf-8")
    assert "toastKey" in ui
    assert "?? 25" not in intel
    for el_id in ["geo-help-modal", "geo-retry-btn", "geo-dismiss-btn"]:
        assert el_id in base, el_id
    for el_id in ["map-search", "map-suggest", "map-recenter"]:
        assert el_id in map_html and el_id in map_js, el_id
    assert "attachSearch" in map_js and "pointPopupHtml" in map_js and "precipitation_mm" in map_js
    assert "precipitation_probability_pct ?? 0" not in rules and "precipitation_probability_max_pct ?? 0" not in rules
    assert "temp_min_c ?? 20" not in rules and "temp_max_c ?? 25" not in rules
    search_js = (STATIC / "js" / "core" / "search.js").read_text(encoding="utf-8")
    assert "dedupeParts" in search_js
