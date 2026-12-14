"""Static integrity of the frontend: every referenced asset exists, nothing loads from a CDN, CSP-clean, licences shipped."""
import json
import re
import shutil
import subprocess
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


def test_immersive_mode_hides_entire_app_and_manages_focus_scroll():
    css = (STATIC / "css" / "app.css").read_text(encoding="utf-8")
    shell = (STATIC / "js" / "core" / "shell.js").read_text(encoding="utf-8")
    intel = (STATIC / "js" / "pages" / "intelligence.js").read_text(encoding="utf-8")
    for sel in [
        "body.immersive-open .app",
        "body.immersive-open .content",
        "body.immersive-open .topbar",
        "body.immersive-open .sidebar",
        "body.immersive-open .toasts",
        "visibility: hidden !important",
    ]:
        assert sel in css, sel
    for token in ["setBackgroundUiInert", "immSavedScroll", "immReturnFocusEl", "closeImmersiveOverlay", "preventScroll: true"]:
        assert token in shell, token
    assert "closeImmersiveOverlay" in intel


def test_dynamic_24h_atmosphere_and_time_presets_are_wired():
    atmos_js = (STATIC / "js" / "core" / "atmosphere.js").read_text(encoding="utf-8")
    bg_js = (STATIC / "js" / "core" / "background.js").read_text(encoding="utf-8")
    audio_js = (STATIC / "js" / "core" / "audio.js").read_text(encoding="utf-8")
    scenes_css = (STATIC / "css" / "scenes.css").read_text(encoding="utf-8")
    settings = (APP / "templates" / "settings.html").read_text(encoding="utf-8")

    for phase in ["midnight", "pre-dawn", "dawn", "sunrise", "early-morning", "late-morning", "midday", "afternoon", "golden-hour", "sunset", "civil-twilight", "blue-hour", "night"]:
        assert phase in atmos_js, phase
    for pv in ["sunrise", "morning", "sunny", "afternoon", "golden-hour", "sunset", "twilight", "clear-night", "partly-cloudy", "cloudy", "drizzle", "heavy-rain", "thunderstorm", "snow", "fog"]:
        assert f'data-preview="{pv}"' in settings, pv
    assert "computeAtmosphereState" in bg_js and "refreshAtmosphere" in bg_js and "getAtmospherePhase" in bg_js
    assert "buildSeq" in audio_js and "atmosPhase" in audio_js
    assert "@property --glow" in scenes_css

    node = shutil.which("node")
    if node:
        atmos_uri = (STATIC / "js" / "core" / "atmosphere.js").as_uri()
        audio_uri = (STATIC / "js" / "core" / "audio.js").as_uri()
        script = f"""
import {{ computeAtmosphereState }} from {json.dumps(atmos_uri)};
import {{ normalizeAudioScene }} from {json.dumps(audio_uri)};

// Balanced solar anchors: sunrise 06:00 (360), sunset 18:00 (1080)
const anchors = {{ sunrise: "2026-12-14T06:00", sunset: "2026-12-14T18:00", cloud_cover_pct: 10 }};
const times = [
  ["00:00", "midnight"], ["04:40", "pre-dawn"], ["05:25", "dawn"], ["06:10", "sunrise"],
  ["07:40", "early-morning"], ["09:36", "late-morning"], ["12:00", "midday"],
  ["14:38", "afternoon"], ["17:02", "golden-hour"], ["17:55", "sunset"],
  ["18:24", "civil-twilight"], ["18:54", "blue-hour"], ["19:45", "night"]
];
const seen = [];
for (const [hhmm, expected] of times) {{
  const dom = (hhmm >= "18:30" || hhmm < "05:45") ? "clear-night" : "sunny";
  const st = computeAtmosphereState(dom, {{ ...anchors, time: "2026-12-14T" + hhmm }}, "dark");
  seen.push([expected, st.phaseId]);
  if (st.phaseId !== expected) throw new Error(`Expected ${{expected}} at ${{hhmm}}, got ${{st.phaseId}}`);
}}

// Northern summer 04:00-21:00 should remain early-morning at 06:15 when winter 08:30-15:30 is pre-dawn/dawn
const summer = computeAtmosphereState("sunny", {{ sunrise: "2026-06-21T04:00", sunset: "2026-06-21T21:00", time: "2026-06-21T06:15" }});
const winter = computeAtmosphereState("clear-night", {{ sunrise: "2026-12-21T08:30", sunset: "2026-12-21T15:30", time: "2026-12-21T06:15" }});
if (!summer.isDaytime || winter.isDaytime) throw new Error("Failed seasonal/hemisphere sunrise sensitivity");

// Overcast evening must suppress clear sunset rays; dense night cloud cover must hide meteors
const overcastSunset = computeAtmosphereState("cloudy", {{ sunrise: "2026-12-14T06:00", sunset: "2026-12-14T18:00", time: "2026-12-14T17:55", cloud_cover_pct: 95 }});
if (overcastSunset.rayStrength > 0.15 || overcastSunset.sunVis > 0.15) throw new Error("Overcast evening leaked bright sun rays");
const cloudyNight = computeAtmosphereState("partly-cloudy-night", {{ sunrise: "2026-12-14T06:00", sunset: "2026-12-14T18:00", time: "2026-12-14T22:00", cloud_cover_pct: 92 }});
if (cloudyNight.meteorAllowed || cloudyNight.starVis > 0.15) throw new Error("Dense cloud night should suppress meteors and stars");

// Polar extremes
const polarDay = computeAtmosphereState("sunny", {{ daylight_hours: 24, is_day: true, time: "2026-06-21T23:50" }});
const polarNight = computeAtmosphereState("clear-night", {{ daylight_hours: 0, is_day: false, time: "2026-12-21T12:00" }});
if (polarDay.sunVis <= 0 || polarDay.starVis > 0 || polarNight.sunVis > 0.25) throw new Error("Polar daylight handling failed");

// Audio normalization for phases
if (normalizeAudioScene("sunny", {{ atmosPhase: "golden-hour" }}) !== "golden-hour") throw new Error("Audio phase golden-hour failed");
if (normalizeAudioScene("sunny", {{ atmosPhase: "civil-twilight" }}) !== "twilight") throw new Error("Audio phase twilight failed");
if (normalizeAudioScene("sunny", {{ atmosPhase: "early-morning" }}) !== "morning") throw new Error("Audio phase morning failed");
console.log("ATMOS_ENGINE_OK", seen.length);
"""
        res = subprocess.run([node, "--input-type=module", "-e", script], capture_output=True, text=True)
        assert res.returncode == 0, f"stderr={res.stderr}\nstdout={res.stdout}"
        assert "ATMOS_ENGINE_OK 13" in res.stdout


def test_preview_isolation_day_night_weather_and_iana_clock_sync():
    bg_js = (STATIC / "js" / "core" / "background.js").read_text(encoding="utf-8")
    shell_js = (STATIC / "js" / "core" / "shell.js").read_text(encoding="utf-8")
    store_js = (STATIC / "js" / "core" / "store.js").read_text(encoding="utf-8")
    # Decorative preview presets must never carry fabricated temperatures that leak into live UI
    pv_block = bg_js.split("export const PREVIEW_DEFAULTS = {")[1].split("};")[0]
    assert "temperature_c" not in pv_block
    assert "pv.details?.isReplay" in shell_js and "Loading weather" in shell_js
    assert "previewMismatch" in store_js

    node = shutil.which("node")
    if node:
        atmos_uri = (STATIC / "js" / "core" / "atmosphere.js").as_uri()
        format_uri = (STATIC / "js" / "core" / "format.js").as_uri()
        store_uri = (STATIC / "js" / "core" / "store.js").as_uri()
        script = f"""
const ssData = new Map();
const lsData = new Map();
const mkStore = (m) => ({{
  getItem: (k) => (m.has(k) ? m.get(k) : null),
  setItem: (k, v) => m.set(k, String(v)),
  removeItem: (k) => m.delete(k),
  get length() {{ return m.size; }},
  key: (i) => Array.from(m.keys())[i] ?? null,
}});
globalThis.sessionStorage = mkStore(ssData);
globalThis.localStorage = mkStore(lsData);
globalThis.window = {{}};
globalThis.document = {{ documentElement: {{ setAttribute: () => {{}}, removeAttribute: () => {{}} }} }};

const {{ computeAtmosphereState }} = await import({json.dumps(atmos_uri)});
const {{ localNowIso }} = await import({json.dumps(format_uri)});
const {{ locKey, setLocation, setPreviewScene, state }} = await import({json.dumps(store_uri)});

// 1. Overcast / rainy / snowy / foggy day vs night must differ sharply in sky luminance
const nyOvercastMorning = computeAtmosphereState("cloudy", {{ sunrise: "2026-12-14T07:12", sunset: "2026-12-14T16:28", time: "2026-12-14T08:42", cloud_cover_pct: 100 }}, "dark");
const blrOvercastNight = computeAtmosphereState("cloudy", {{ sunrise: "2026-12-14T06:33", sunset: "2026-12-14T17:55", time: "2026-12-14T22:30", cloud_cover_pct: 100 }}, "dark");
if (!nyOvercastMorning.isDaytime || blrOvercastNight.isDaytime) throw new Error("Overcast morning/night day flags wrong");
if (nyOvercastMorning.sky[0][2] <= blrOvercastNight.sky[0][2] + 50) throw new Error("Overcast morning should be much brighter grey-blue than overcast night");
if (nyOvercastMorning.starVis !== 0 || blrOvercastNight.starVis !== 0) throw new Error("Overcast skies must hide stars");

const rainDay = computeAtmosphereState("rain", {{ sunrise: "2026-12-14T07:12", sunset: "2026-12-14T16:28", time: "2026-12-14T13:00", cloud_cover_pct: 95 }}, "dark");
const rainNight = computeAtmosphereState("rain", {{ sunrise: "2026-12-14T06:33", sunset: "2026-12-14T17:55", time: "2026-12-14T23:00", cloud_cover_pct: 95 }}, "dark");
if (rainDay.sky[0][2] <= rainNight.sky[0][2] + 35) throw new Error("Rainy daytime should stay visibly lighter than rainy night");

// 2. IANA timezone formatting gives true local wall clock independent of host TZ and returns null when unresolved
const nyNow = localNowIso(null, "America/New_York");
const blrNow = localNowIso(null, "Asia/Kolkata");
const ktmNow = localNowIso(null, "Asia/Kathmandu");
const missingNow = localNowIso(null, null);
if (!nyNow || !blrNow || !ktmNow || nyNow === blrNow || missingNow !== null) {{
  throw new Error(`Timezone formatting error: ny=${{nyNow}} blr=${{blrNow}} ktm=${{ktmNow}} missing=${{missingNow}}`);
}}

// 3. Selecting a new city clears any active preview and stale scene cache; silent same-city boot keeps preview
setLocation({{ name: "Bengaluru", admin1: "Karnataka", country: "India", lat: 12.972, lon: 77.595, timezone: "Asia/Kolkata", source: "default" }});
setPreviewScene("clear-night", {{ scene: "clear-night" }});
if (!state.previewScene || !ssData.get("skycast.preview")) throw new Error("Preview failed to arm");

// Same-city page navigation keeps preview
setLocation({{ name: "Bengaluru", admin1: "Karnataka", country: "India", lat: 12.972, lon: 77.595, timezone: "Asia/Kolkata", source: "default" }}, {{ silent: true }});
if (!state.previewScene || state.previewScene.scene !== "clear-night") throw new Error("Same-location silent load dropped preview");

// Explicit selection of New York exits preview and invalidates Bengaluru scene cache
ssData.set("skycast.scene", JSON.stringify({{ coordKey: locKey(state.location), scene: "clear-night" }}));
setLocation({{ name: "New York", admin1: "New York", country: "United States", lat: 40.713, lon: -74.006, timezone: "America/New_York", source: "search" }});
if (state.previewScene !== null || ssData.has("skycast.preview") || ssData.has("skycast.scene")) {{
  throw new Error("Location switch leaked clear-night preview or old city scene cache");
}}

console.log("STATE_ISOLATION_OK");
"""
        res = subprocess.run([node, "--input-type=module", "-e", script], capture_output=True, text=True)
        assert res.returncode == 0, f"stderr={res.stderr}\nstdout={res.stdout}"
        assert "STATE_ISOLATION_OK" in res.stdout
