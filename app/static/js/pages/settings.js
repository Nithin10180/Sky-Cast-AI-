import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { clearAllData, clearHistory, on, placeLabel, removeFavourite, setAutoRefresh, setLocation, setMotion, setPreviewScene, setTheme, setUnits, setWeatherFx, state } from "../core/store.js";
import { PREVIEW_DEFAULTS } from "../core/background.js";
import { setAudioOptions, unlockAudio } from "../core/audio.js";
import { esc, isNum } from "../core/format.js";
import { $, $$, emptyState, icons, segmented, setHtml, showError, skeleton, toast } from "../core/ui.js";

const METRIC = { temp: "c", wind: "kmh", pressure: "hpa", precip: "mm" }, IMPERIAL = { temp: "f", wind: "mph", pressure: "inhg", precip: "in" };

function paint() {
  for (const [key, id] of [["temp", "u-temp"], ["wind", "u-wind"], ["pressure", "u-pressure"], ["precip", "u-precip"]])
    $$(`#${id} button`).forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === state.units[key])));
  $$("#s-theme button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === state.theme)));
  $$("#s-motion button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === state.motion)));
  $("#s-auto").checked = !!state.autoRefresh;

  const fx = state.weatherFx;
  $$("#fx-intensity button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.value === fx.intensity)));
  $("#fx-sun-rays").checked = fx.sunRays !== false;
  $("#fx-lens-flare").checked = fx.lensFlare !== false;
  $("#fx-rain-glass").checked = fx.rainGlass !== false;
  $("#fx-lightning").checked = fx.lightning !== false;
  $("#fx-sound-enabled").checked = !!fx.soundEnabled;
  $("#fx-sound-volume").value = String(fx.soundVolume ?? 25);
  $("#fx-sound-vol-label").textContent = `${fx.soundVolume ?? 25}%`;
  $("#fx-thunder-sound").checked = fx.thunderSound !== false;

  const activePv = state.previewScene?.scene || null;
  $$("#fx-preview-grid button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.preview === activePv)));
  const pvStatus = $("#fx-preview-status");
  const pvReset = $("#fx-preview-reset");
  if (pvStatus) {
    pvStatus.className = activePv ? "badge warn" : "badge ok";
    pvStatus.textContent = activePv ? `Previewing: ${activePv.replace(/-/g, " ")}` : "Live weather active";
  }
  if (pvReset) pvReset.disabled = !activePv;
}

function renderPlaces() {
  const rowOf = (l, kind) => `<li class="row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)"><span>${esc(placeLabel(l))}</span>
    <span class="row" style="gap:6px"><button class="btn small" type="button" data-use="${kind}:${esc(l.lat)},${esc(l.lon)}">Use</button>${kind === "fav" ? `<button class="btn small ghost" type="button" data-remove="${esc(l.lat)},${esc(l.lon)}" aria-label="Remove ${esc(l.name)} from favourites"><i data-lucide="trash-2" class="icon"></i></button>` : ""}</span></li>`;
  const favs = state.favourites, hist = state.history;
  setHtml($("#s-favs"), `<h3 style="font-size:var(--fs-md);margin-bottom:4px">Favourites</h3>${favs.length ? `<ul>${favs.map((l) => rowOf(l, "fav")).join("")}</ul>` : `<p class="small muted" style="padding:8px 0">No favourites yet. Use the star next to a place name to save it.</p>`}
    <h3 style="font-size:var(--fs-md);margin:18px 0 4px">Recent searches</h3>${hist.length ? `<ul>${hist.map((l) => rowOf(l, "hist")).join("")}</ul>` : `<p class="small muted" style="padding:8px 0">No recent searches.</p>`}`);
}

async function renderSystem() {
  const el = $("#s-system"); setHtml(el, skeleton.lines(4));
  try {
    const [ready, cfg] = await Promise.all([api("/api/ready"), api("/api/config")]), c = ready.checks;
    const flag = (on_) => (on_ ? `<span class="badge ok">On</span>` : `<span class="badge">Off</span>`);
    setHtml(el, `<dl class="kv" style="max-width:640px"><dt>Status</dt><dd><span class="badge ${ready.status === "ready" ? "ok" : "warn"}">${esc(ready.status === "ready" ? "Ready" : "Degraded")}</span></dd>
      <dt>Version</dt><dd>${esc(cfg.version)}</dd><dt>ML forecasting</dt><dd>${flag(c.ml_enabled)}</dd>
      <dt>Trained cities</dt><dd>${c.ml_trained_cities.length ? esc(c.ml_trained_cities.join(", ")) : "None (ML model not trained)"}</dd>
      <dt>Models held in memory</dt><dd>${c.ml_models_cached_in_ram.length}</dd>
      <dt>Prediction tracking</dt><dd>${c.tracking.enabled ? `${esc(c.tracking.backend)}${c.tracking.persistent ? "" : " (temporary)"}` : "Off"}</dd>
      <dt>Place names from coordinates</dt><dd>${flag(c.reverse_geocoding)}</dd><dt>Weather overlay</dt><dd>${flag(cfg.features.weather_overlay)}</dd>
      <dt>Server memory (RSS)</dt><dd>${isNum(c.memory_rss_mb) ? `${c.memory_rss_mb.toFixed(0)} MB` : "Not reported"}</dd></dl>
      <p class="xs faint" style="margin-top:12px">The free host allows 512 MB of memory and puts the server to sleep after 15 minutes without traffic.</p>`);
  } catch (err) { if (!isAbort(err)) showError(el, err, renderSystem); }
}

segmented($("#u-temp"), (v) => setUnits({ temp: v }));
segmented($("#u-wind"), (v) => setUnits({ wind: v }));
segmented($("#u-pressure"), (v) => setUnits({ pressure: v }));
segmented($("#u-precip"), (v) => setUnits({ precip: v }));
segmented($("#s-theme"), (v) => setTheme(v));
segmented($("#s-motion"), (v) => { setMotion(v); paint(); });
$("#s-auto").addEventListener("change", (e) => setAutoRefresh(e.target.checked));

segmented($("#fx-intensity"), (v) => { setWeatherFx({ intensity: v }); paint(); });
$("#fx-sun-rays").addEventListener("change", (e) => setWeatherFx({ sunRays: e.target.checked }));
$("#fx-lens-flare").addEventListener("change", (e) => setWeatherFx({ lensFlare: e.target.checked }));
$("#fx-rain-glass").addEventListener("change", (e) => setWeatherFx({ rainGlass: e.target.checked }));
$("#fx-lightning").addEventListener("change", (e) => setWeatherFx({ lightning: e.target.checked }));
$("#fx-sound-enabled").addEventListener("change", (e) => {
  const enabled = e.target.checked;
  const muted = enabled ? false : state.weatherFx.soundMuted;
  setAudioOptions({ enabled, muted }, { fromUser: true });
  setWeatherFx({ soundEnabled: enabled, soundMuted: muted });
});
$("#fx-sound-volume").addEventListener("input", (e) => {
  const volume = Number(e.target.value);
  setAudioOptions({ volume, muted: volume === 0 }, { fromUser: state.weatherFx.soundEnabled });
  setWeatherFx({ soundVolume: volume, soundMuted: volume === 0 });
});
$("#fx-thunder-sound").addEventListener("change", (e) => {
  const thunderSound = e.target.checked;
  setWeatherFx({ thunderSound });
  setAudioOptions({ thunderSound }, { fromUser: state.weatherFx.soundEnabled });
});

$$("#fx-preview-grid button").forEach((btn) => {
  btn.addEventListener("click", () => {
    const key = btn.dataset.preview;
    if (state.weatherFx.soundEnabled) unlockAudio();
    if (state.previewScene?.scene === key) {
      setPreviewScene(null);
      toast("Returned to live weather atmosphere.", "info", 2400);
    } else {
      setPreviewScene(key, PREVIEW_DEFAULTS[key] || { scene: key });
      toast(`Simulated preview: ${btn.textContent} (live weather & ML unchanged).`, "info", 2800);
    }
    paint();
  });
});
$("#fx-preview-reset").addEventListener("click", () => {
  setPreviewScene(null);
  toast("Returned to live weather atmosphere.", "info", 2400);
  paint();
});

on("weatherfx", paint);
on("preview", paint);
on("motion", paint);
$("#preset-metric").addEventListener("click", () => { setUnits(METRIC); paint(); toast("Switched to metric units.", "ok", 2500); });
$("#preset-imperial").addEventListener("click", () => { setUnits(IMPERIAL); paint(); toast("Switched to imperial units.", "ok", 2500); });
$("#clear-history").addEventListener("click", () => { clearHistory(); toast("Recent searches cleared.", "ok", 2500); });

$("#s-favs").addEventListener("click", (e) => {
  const rm = e.target.closest("[data-remove]"), use = e.target.closest("[data-use]");
  if (rm) { const [lat, lon] = rm.dataset.remove.split(",").map(Number); removeFavourite({ lat, lon }); }
  else if (use) {
    const [kind, ll] = use.dataset.use.split(":"), [lat, lon] = ll.split(",").map(Number), list = kind === "fav" ? state.favourites : state.history;
    const l = list.find((x) => Math.abs(x.lat - lat) < 1e-6 && Math.abs(x.lon - lon) < 1e-6); if (l) setLocation({ ...l, source: "search" });
  }
});

/* two-step confirmation instead of a blocking browser dialog */
const wipe = $("#clear-all"); let armed = null;
wipe.addEventListener("click", () => {
  if (!armed) { armed = setTimeout(() => { armed = null; wipe.innerHTML = `<i data-lucide="trash-2" class="icon"></i>Clear all saved data`; icons(wipe); }, 5000); wipe.textContent = "Press again to confirm"; return; }
  clearTimeout(armed); armed = null; clearAllData(); paint(); renderPlaces();
  wipe.innerHTML = `<i data-lucide="trash-2" class="icon"></i>Clear all saved data`; icons(wipe); toast("All saved data on this device was cleared.", "ok", 4000);
});

on("favourites", renderPlaces); on("history", renderPlaces); on("units", paint);
await boot(async () => { paint(); renderPlaces(); await renderSystem(); }, { needsLocation: false });
icons();
