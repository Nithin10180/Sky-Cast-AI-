/* Page bootstrap shared by every page: navigation, theme, units, search, location detection, refresh and the location bar.
   Usage in a page module:
     boot(async (loc, ctx) => { ...fetch with ctx.signal, render, ctx.report({ meta, location }) })
   `load` runs on first paint, whenever the place changes, on manual refresh and on the 10-minute auto-refresh. */
import { api, isAbort } from "./api.js";
import { DEFAULT_LOCATION, applyMotion, applyTheme, isFavourite, loadStoredLocation, normaliseLocation, on, placeLabel, resolvedTheme,
  setLocation, setPreviewScene, setTheme, setUnits, setWeatherFx, state, storage, toggleFavourite } from "./store.js";
import { fmtClock, fmtTempUnit, localNowIso, timeAgo } from "./format.js";
import { $, $$, icons, setBusy, toast } from "./ui.js";
import { attachSearch } from "./search.js";
import { GEO_MESSAGES, GeoError, detectLocation } from "./geolocate.js";
import { PREVIEW_DEFAULTS, initBackground, onLightning, setScene } from "./background.js";
import { getAudioStatus, onAudioStatus, setAudioOptions, setAudioScene, triggerSampleBurst, triggerThunder, tryAutoResumeAudio, unlockAudio } from "./audio.js";

const REFRESH_MS = 10 * 60 * 1000;

export async function boot(load, { needsLocation = true, providesScene = false } = {}) {
  applyTheme(); applyMotion(); initBackground(); icons();
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" }).catch(() => {});
  }
  setupNavigation();
  const els = {
    name: $("#loc-name"), time: $("#loc-time"), tz: $("#loc-tz"),
    fresh: $("#loc-fresh"), fav: $("#fav-btn"), bar: $("#locbar"),
    previewPill: $("#preview-pill"), previewLabel: $("#preview-label"), previewExit: $("#preview-exit"),
  };
  let place = { offset: null, timezone: null, fetchedAt: null, stale: false, fallback: false };
  let liveAtmosphere = storage.ss.get("skycast.scene", null) || { scene: "sunny", weather: {} };
  let abort = null, seq = 0, lastRun = 0;

  function applyAtmosphere() {
    const pv = state.previewScene;
    if (pv?.scene) {
      const simDetails = pv.details || PREVIEW_DEFAULTS[pv.scene] || {};
      setScene(pv.scene, simDetails);
      setAudioScene(pv.scene, simDetails);
      if (els.previewPill) {
        els.previewPill.hidden = false;
        if (els.previewLabel) els.previewLabel.textContent = `Simulated preview: ${pv.scene.replace(/-/g, " ")}`;
      }
      return;
    }
    if (els.previewPill) els.previewPill.hidden = true;
    const s = liveAtmosphere?.scene || "sunny";
    const w = liveAtmosphere?.weather || {};
    setScene(s, w);
    setAudioScene(s, w);
  }

  onLightning(() => triggerThunder());
  setupAudioControls();
  setupImmersiveOverlay();
  setupGeoHelpModal(() => $("#locate-btn")?.click());
  if (els.previewExit) {
    els.previewExit.addEventListener("click", () => {
      setPreviewScene(null);
      toast("Returned to live weather atmosphere.", "info", 2500);
    });
  }
  on("preview", applyAtmosphere);
  on("weatherfx", (fx) => {
    setAudioOptions({
      enabled: !!fx.soundEnabled,
      muted: !!fx.soundMuted,
      volume: fx.soundVolume,
      thunderSound: !!fx.thunderSound,
    });
  });
  setAudioOptions({
    enabled: !!state.weatherFx.soundEnabled,
    muted: !!state.weatherFx.soundMuted,
    volume: state.weatherFx.soundVolume,
    thunderSound: !!state.weatherFx.thunderSound,
  });
  applyAtmosphere();

  /* ---- location bar ---- */
  function paintLocation() {
    const l = state.location; if (!l) return;
    els.name.textContent = placeLabel(l) + (l.approximate ? " (approximate)" : "");
    const fav = isFavourite(l);
    els.fav.setAttribute("aria-pressed", String(fav));
    els.fav.disabled = l.source === "geo";
    els.fav.setAttribute("aria-label", l.source === "geo" ? "Detected locations are not saved" : fav ? "Remove from favourites" : "Save this place to favourites");
    els.fav.title = els.fav.getAttribute("aria-label");
  }
  function paintClock() {
    if (place.offset === null) { els.time.textContent = ""; return; }
    els.time.textContent = `Local time ${fmtClock(localNowIso(place.offset))}`;
  }
  function paintFresh() {
    if (!place.fetchedAt) { els.fresh.hidden = true; return; }
    els.fresh.hidden = false;
    els.fresh.className = `badge ${place.stale ? "warn" : "ok"}`;
    els.fresh.textContent = place.stale
      ? `Cached data from ${timeAgo(place.fetchedAt)}`
      : place.fallback
        ? `Updated ${timeAgo(place.fetchedAt)} (fallback)`
        : `Updated ${timeAgo(place.fetchedAt)}`;
    const f = $("#footer-updated");
    if (f) f.textContent = `${new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(place.fetchedAt))}${place.stale ? " (cached copy)" : place.fallback ? " (MET Norway fallback)" : ""}`;
  }
  const locKey = (l) => (l && typeof l.lat === "number" && typeof l.lon === "number") ? `${l.lat.toFixed(2)},${l.lon.toFixed(2)}` : "";
  const ctx = {
    signal: null, force: false,
    /** Pages call this with the API payload's `meta`, `location`, `scene`, and optional `weather` objects. */
    report({ meta, location, scene, weather } = {}) {
      if (location) { place.offset = location.utc_offset_seconds ?? place.offset; place.timezone = location.timezone || place.timezone; els.tz.textContent = place.timezone ? place.timezone.replace(/_/g, " ") : ""; paintClock(); }
      if (meta && meta.fetched_at) { place.fetchedAt = meta.fetched_at; place.stale = !!meta.stale; place.fallback = !!meta.fallback; paintFresh(); }
      if (scene) {
        liveAtmosphere = { scene, weather: weather || {}, location: location || state.location, coordKey: locKey(state.location), fetchedAtMs: Date.now() };
        storage.ss.set("skycast.scene", liveAtmosphere);
        applyAtmosphere();
        syncImmersiveOverlayData();
      }
    },
  };
  setInterval(() => { paintClock(); paintFresh(); }, 30000);

  /* ---- run / refresh ---- */
  async function run({ force = false } = {}) {
    if (!needsLocation) {
      try { await load(null, { ...ctx, signal: null, force }); } catch (e) { console.error(e); }
      if (!state.previewScene && state.location) quietScene(state.location, null, seq);
      return;
    }
    if (abort) abort.abort(); abort = new AbortController(); const mine = ++seq;
    place = { offset: null, timezone: null, fetchedAt: null, stale: false, fallback: false }; paintLocation(); paintClock(); paintFresh(); els.tz.textContent = "";
    ctx.signal = abort.signal; ctx.force = force; lastRun = Date.now();
    const loc = state.location;
    try { await load(loc, ctx); }
    catch (e) { if (!isAbort(e)) { console.error(e); toast("Something went wrong while loading this page.", "error"); } }
    if (mine === seq && !providesScene) quietScene(loc, abort.signal, mine);
  }
  async function quietScene(loc, signal, mine) {
    if (liveAtmosphere?.coordKey === locKey(loc) && liveAtmosphere?.fetchedAtMs && (Date.now() - liveAtmosphere.fetchedAtMs < REFRESH_MS)) {
      return;  // reuse recent same-location scene from sessionStorage instead of firing an extra weather API call
    }
    try {
      const d = await api("/api/weather/current", { params: { lat: loc.lat, lon: loc.lon, tz: loc.timezone || undefined }, signal });
      if (mine !== seq) return;
      if (d?.scene) {
        liveAtmosphere = { scene: d.scene, weather: d.current || {}, location: d.location || loc, coordKey: locKey(loc), fetchedAtMs: Date.now() };
        storage.ss.set("skycast.scene", liveAtmosphere);
        applyAtmosphere();
        syncImmersiveOverlayData();
      }
    } catch { /* the scene is cosmetic */ }
  }

  ctx.retry = () => run({ force: true });

  /* ---- initial location: always default new sessions to Bengaluru without requesting geolocation ---- */
  if (!needsLocation) { els.bar.hidden = true; state.location = loadStoredLocation() || normaliseLocation(DEFAULT_LOCATION); }
  else {
    const stored = loadStoredLocation();
    if (stored) { setLocation(stored, { silent: true }); }
    else { state.location = normaliseLocation(DEFAULT_LOCATION); }
  }
  paintLocation();

  /* ---- controls ---- */
  attachSearch({ input: $("#global-search"), list: $("#global-suggest"), clear: $("#search-clear"), onSelect: (l) => setLocation(l) });
  on("location", (l) => { paintLocation(); if (needsLocation) run(); else toast(`Location set to ${placeLabel(l)}.`, "ok", 3000); });
  on("favourites", paintLocation);
  els.fav.addEventListener("click", () => { const on_ = toggleFavourite(state.location); toast(on_ ? "Saved to favourites." : "Removed from favourites.", "info", 2500); paintLocation(); });

  const locate = $("#locate-btn");
  const locateLbl = $(".locate-label", locate);
  let locating = false;
  locate.addEventListener("click", async () => {
    if (locating) return;
    locating = true;
    setBusy(locate, true);
    if (locateLbl) locateLbl.textContent = "Detecting…";
    try {
      const loc = await detectLocation();
      setLocation(loc);
      const accTxt = typeof loc.accuracyKm === "number"
        ? (loc.accuracyKm < 1 ? ` (±${Math.max(10, Math.round(loc.accuracyKm * 1000))} m)` : ` (±${loc.accuracyKm.toFixed(1)} km)`)
        : "";
      toast(
        loc.approximate
          ? `Using approximate location: ${placeLabel(loc)}${accTxt}.`
          : `Using your location: ${placeLabel(loc)}${accTxt}.`,
        loc.approximate ? "warn" : "ok",
      );
    } catch (e) { reportGeoError(e); } finally {
      locating = false;
      if (locateLbl) locateLbl.textContent = "Use my location";
      setBusy(locate, false);
      icons(locate);
    }
  });

  const refresh = $("#refresh-btn");
  refresh.addEventListener("click", async () => { setBusy(refresh, true); await run({ force: true }); setBusy(refresh, false); icons(refresh); });

  syncUnitButtons();
  $("#unit-c").addEventListener("click", () => setUnits({ temp: "c" }));
  $("#unit-f").addEventListener("click", () => setUnits({ temp: "f" }));
  on("units", syncUnitButtons);
  $("#theme-btn").addEventListener("click", () => setTheme(resolvedTheme() === "dark" ? "light" : "dark"));

  /* ---- auto refresh (only while the tab is visible, respecting free API limits) ---- */
  setInterval(() => { if (needsLocation && state.autoRefresh && document.visibilityState === "visible") run({ force: true }); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (needsLocation && state.autoRefresh && document.visibilityState === "visible" && Date.now() - lastRun > REFRESH_MS) run({ force: true }); });

  await run();
  return { run, ctx };
}

function syncUnitButtons() {
  const f = state.units.temp === "f";
  $("#unit-c")?.setAttribute("aria-pressed", String(!f)); $("#unit-f")?.setAttribute("aria-pressed", String(f));
}

export function reportGeoError(e) {
  if (e instanceof GeoError && e.code === "denied" && $("#geo-help-modal")) {
    openGeoHelpModal();
    return;
  }
  toast(e instanceof GeoError ? e.message : GEO_MESSAGES.unavailable, "warn", 8000);
}

function openGeoHelpModal() {
  const m = $("#geo-help-modal");
  if (!m) return;
  m.hidden = false;
  $("#geo-retry-btn")?.focus();
}

function closeGeoHelpModal() {
  const m = $("#geo-help-modal");
  if (!m || m.hidden) return;
  m.hidden = true;
}

function setupGeoHelpModal(onRetry) {
  const m = $("#geo-help-modal");
  if (!m) return;
  $("#geo-dismiss-btn")?.addEventListener("click", closeGeoHelpModal);
  $("#geo-close-btn")?.addEventListener("click", closeGeoHelpModal);
  $("#geo-retry-btn")?.addEventListener("click", () => {
    closeGeoHelpModal();
    onRetry?.();
  });
  m.addEventListener("click", (e) => {
    if (e.target === m) closeGeoHelpModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !m.hidden) closeGeoHelpModal();
  });
}

function setupNavigation() {
  const html = document.documentElement;
  const menuBtn = $("#menu-btn");
  const closeNav = () => { html.removeAttribute("data-nav"); menuBtn?.setAttribute("aria-expanded", "false"); };
  menuBtn?.setAttribute("aria-expanded", "false");
  menuBtn?.addEventListener("click", () => {
    if (html.getAttribute("data-nav") === "open") closeNav();
    else { html.setAttribute("data-nav", "open"); menuBtn.setAttribute("aria-expanded", "true"); }
  });
  $("#drawer-scrim")?.addEventListener("click", closeNav);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeNav(); });
  $$(".nav a").forEach((a) => a.addEventListener("click", closeNav));
  setupIntelTree();
  const collapse = $("#collapse-btn");
  const paint = () => {
    const c = html.getAttribute("data-sidebar") === "collapsed";
    if (collapse) { collapse.setAttribute("aria-label", c ? "Expand sidebar" : "Collapse sidebar"); collapse.innerHTML = `<i data-lucide="${c ? "panel-left-open" : "panel-left-close"}" class="icon"></i><span>${c ? "Expand" : "Collapse"}</span>`; icons(collapse); }
  };
  collapse?.addEventListener("click", () => {
    const c = html.getAttribute("data-sidebar") === "collapsed";
    if (c) html.removeAttribute("data-sidebar"); else html.setAttribute("data-sidebar", "collapsed");
    try { localStorage.setItem("skycast.sidebar", c ? "expanded" : "collapsed"); } catch { /* ignore */ }
    paint();
  });
  paint();
}

function setupAudioControls() {
  const btn = $("#sound-btn");
  const pop = $("#sound-pop");
  const toggle = $("#pop-sound-enable");
  const mute = $("#pop-sound-mute");
  const vol = $("#pop-sound-vol");
  const volVal = $("#pop-sound-vol-val");
  const thunder = $("#pop-sound-thunder");
  const status = $("#pop-sound-status");
  if (!btn || !pop) return;

  const paintAudio = () => {
    const s = getAudioStatus();
    const armed = s.enabled && !s.muted && s.volume > 0 && !s.playing && !s.tabHidden;
    btn.classList.toggle("is-active", s.playing);
    btn.classList.toggle("is-armed", armed);
    btn.innerHTML = `<i data-lucide="${s.playing ? "volume-2" : "volume-x"}" class="icon"></i>`;
    btn.title = s.statusText;
    icons(btn);
    if (toggle) toggle.checked = s.enabled;
    if (mute) {
      mute.setAttribute("aria-pressed", String(s.muted));
      mute.disabled = !s.enabled;
      mute.innerHTML = `<i data-lucide="${s.muted ? "volume-x" : "volume-2"}" class="icon"></i>`;
      icons(mute);
    }
    if (vol) {
      vol.value = String(s.volume);
      vol.disabled = !s.enabled;
    }
    if (volVal) volVal.textContent = `${s.volume}%`;
    if (thunder) {
      thunder.checked = s.thunderSound;
      thunder.disabled = !s.enabled;
    }
    if (status) status.textContent = s.statusText;
  };

  const closePop = () => {
    pop.hidden = true;
    btn.setAttribute("aria-expanded", "false");
  };

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !pop.hidden;
    pop.hidden = open;
    btn.setAttribute("aria-expanded", String(!open));
    // Resuming on explicit sound button interaction respects autoplay rules
    if (!open && state.weatherFx.soundEnabled) unlockAudio();
    paintAudio();
  });

  pop.addEventListener("click", (e) => e.stopPropagation());
  document.addEventListener("click", (e) => {
    if (!pop.hidden && !pop.contains(e.target) && !btn.contains(e.target)) closePop();
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pop.hidden) closePop(); });

  toggle?.addEventListener("change", (e) => {
    const enabled = e.target.checked;
    const muted = enabled ? false : state.weatherFx.soundMuted;
    setAudioOptions({ enabled, muted }, { fromUser: true });
    setWeatherFx({ soundEnabled: enabled, soundMuted: muted });
    paintAudio();
  });

  mute?.addEventListener("click", () => {
    const muted = !state.weatherFx.soundMuted;
    setAudioOptions({ muted }, { fromUser: !muted });
    setWeatherFx({ soundMuted: muted });
    paintAudio();
  });

  vol?.addEventListener("input", (e) => {
    const volume = Number(e.target.value);
    setAudioOptions({ volume, muted: volume === 0 }, { fromUser: state.weatherFx.soundEnabled });
    setWeatherFx({ soundVolume: volume, soundMuted: volume === 0 });
    paintAudio();
  });

  thunder?.addEventListener("change", (e) => {
    const thunderSound = e.target.checked;
    setWeatherFx({ thunderSound });
    setAudioOptions({ thunderSound }, { fromUser: state.weatherFx.soundEnabled });
    paintAudio();
  });

  // If sound was left enabled across page navigation, try resuming immediately when browser permits,
  // and keep a clean one-tap fallback on the first pointerdown/keydown if browser autoplay stays suspended.
  if (state.weatherFx.soundEnabled && !state.weatherFx.soundMuted) {
    tryAutoResumeAudio().then((resumed) => {
      if (resumed) { origPaint(); syncExtra(); }
    });
    const resumeOnce = () => {
      if (state.weatherFx.soundEnabled && !state.weatherFx.soundMuted) unlockAudio();
      document.removeEventListener("pointerdown", resumeOnce);
      document.removeEventListener("keydown", resumeOnce);
    };
    document.addEventListener("pointerdown", resumeOnce, { once: true });
    document.addEventListener("keydown", resumeOnce, { once: true });
  }

  const testBtn = $("#pop-sound-test");
  testBtn?.addEventListener("click", async () => {
    await triggerSampleBurst();
    setWeatherFx({ soundEnabled: true, soundMuted: false });
    paintAudio();
  });

  const origPaint = paintAudio;
  const syncExtra = () => {
    if (!testBtn) return;
    const s = getAudioStatus();
    if (s.sceneKey === "thunderstorm" || s.sceneKey === "heavy-rain" || s.sceneKey === "rain" || s.sceneKey === "drizzle") testBtn.textContent = "Trigger loud thunder";
    else if (s.sceneKey === "sunny" || s.sceneKey === "sunrise" || s.sceneKey === "partly-cloudy") testBtn.textContent = "Play bird chirp";
    else if (s.sceneKey === "clear-night" || s.sceneKey === "partly-cloudy-night" || s.sceneKey === "sunset") testBtn.textContent = "Play night crickets";
    else testBtn.textContent = "Play thunder / test burst";
  };

  onAudioStatus(() => { origPaint(); syncExtra(); });
  on("weatherfx", () => { origPaint(); syncExtra(); });
  origPaint();
  syncExtra();
}

function setupIntelTree() {
  const tree = $("#intel-tree");
  if (!tree) return;
  const saved = storage.ls.get("skycast.intel_nav", {});
  const groups = $$(".intel-tree-group[data-intel-group]", tree);
  const saveState = () => {
    const out = {};
    groups.forEach((g) => { out[g.dataset.intelGroup] = g.getAttribute("data-open") === "true"; });
    storage.ls.set("skycast.intel_nav", out);
  };
  groups.forEach((g) => {
    const key = g.dataset.intelGroup;
    const btn = g.querySelector(".intel-tree-toggle");
    const hasCurrent = !!g.querySelector('[aria-current="page"]');
    const open = hasCurrent || (typeof saved[key] === "boolean" ? saved[key] : g.getAttribute("data-open") === "true");
    g.setAttribute("data-open", String(open));
    btn?.setAttribute("aria-expanded", String(open));
    btn?.addEventListener("click", () => {
      const next = g.getAttribute("data-open") !== "true";
      g.setAttribute("data-open", String(next));
      btn.setAttribute("aria-expanded", String(next));
      saveState();
    });
  });
}

let immTimer = null;
export function syncImmersiveOverlayData() {
  const stage = $("#immersive-stage");
  if (!stage || stage.hidden) return;
  const cached = storage.ss.get("skycast.scene", null);
  const w = cached?.weather || {};
  const loc = { ...(state.location || {}), ...(cached?.location || {}) };
  const pEl = $("#imm-place");
  const tEl = $("#imm-temp");
  const cEl = $("#imm-cond");
  const tmEl = $("#imm-time");
  if (pEl) pEl.textContent = loc.name ? placeLabel(loc) : (state.location ? placeLabel(state.location) : "Selected location");
  if (tEl) tEl.textContent = typeof w.temperature_c === "number" ? fmtTempUnit(w.temperature_c, 0) : "—";
  if (cEl) cEl.textContent = w.weather?.description || (state.previewScene?.scene ? `Preview: ${state.previewScene.scene.replace(/-/g, " ")}` : "Live atmosphere");
  if (tmEl) tmEl.textContent = `Local time ${fmtClock(localNowIso(loc.utc_offset_seconds ?? 0))}`;
  syncImmersiveSoundBtn();
}

function syncImmersiveSoundBtn() {
  const btn = $("#imm-sound-btn");
  if (!btn) return;
  const st = getAudioStatus();
  const audible = st.enabled && !st.muted && st.volume > 0;
  btn.innerHTML = `<i data-lucide="${audible ? "volume-2" : "volume-x"}" class="icon"></i>`;
  icons(btn);
  btn.setAttribute("aria-label", audible ? "Mute weather sound" : "Enable weather sound");
}

export function openImmersiveOverlay() {
  const stage = $("#immersive-stage");
  if (!stage) return;
  if (stage.parentElement !== document.body) document.body.appendChild(stage);
  stage.hidden = false;
  document.body.classList.add("immersive-open");
  syncImmersiveOverlayData();
  if (!immTimer) immTimer = setInterval(syncImmersiveOverlayData, 15000);
  $("#imm-exit-btn")?.focus();
}

export function closeImmersiveOverlay() {
  const stage = $("#immersive-stage");
  if (!stage || stage.hidden) return;
  stage.hidden = true;
  document.body.classList.remove("immersive-open");
  if (immTimer) { clearInterval(immTimer); immTimer = null; }
}

function setupImmersiveOverlay() {
  $("#header-fullscreen-btn")?.addEventListener("click", openImmersiveOverlay);
  $("#imm-exit-btn")?.addEventListener("click", closeImmersiveOverlay);
  $("#imm-sound-btn")?.addEventListener("click", async () => {
    const st = getAudioStatus();
    if (!st.enabled) {
      await unlockAudio();
      setAudioOptions({ enabled: true, muted: false }, { fromUser: true });
      setWeatherFx({ soundEnabled: true, soundMuted: false });
    } else {
      const nextMuted = !st.muted;
      setAudioOptions({ muted: nextMuted }, { fromUser: !nextMuted });
      setWeatherFx({ soundMuted: nextMuted });
    }
    syncImmersiveSoundBtn();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeImmersiveOverlay();
  });
  on("units", syncImmersiveOverlayData);
  onAudioStatus(syncImmersiveSoundBtn);
}
