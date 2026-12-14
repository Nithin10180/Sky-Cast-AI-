/* Page bootstrap shared by every page: navigation, theme, units, search, location detection, refresh and the location bar.
   Usage in a page module:
     boot(async (loc, ctx) => { ...fetch with ctx.signal, render, ctx.report({ meta, location }) })
   `load` runs on first paint, whenever the place changes, on manual refresh and on the 10-minute auto-refresh. */
import { api, isAbort } from "./api.js";
import { DEFAULT_LOCATION, applyMotion, applyTheme, isFavourite, loadStoredLocation, locKey, normaliseLocation, on, placeLabel, resolvedTheme,
  setLocation, setPreviewScene, setTheme, setUnits, setWeatherFx, state, storage, toggleFavourite } from "./store.js";
import { fmtClock, fmtTempUnit, localNowIso, timeAgo } from "./format.js";
import { $, $$, icons, setBusy, toast } from "./ui.js";
import { attachSearch } from "./search.js";
import { GEO_MESSAGES, GeoError, detectLocation } from "./geolocate.js";
import { PREVIEW_DEFAULTS, getAtmospherePhase, initBackground, onLightning, refreshAtmosphere, setScene } from "./background.js";
import { getAudioStatus, onAudioStatus, setAudioOptions, setAudioScene, triggerSampleBurst, triggerThunder, tryAutoResumeAudio, unlockAudio } from "./audio.js";

const REFRESH_MS = 10 * 60 * 1000;

let liveSnap = null;
let liveLoading = false;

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

  /* ---- initial location: resolve BEFORE reading cached atmosphere/preview so no wrong city bleeds in ---- */
  if (!needsLocation) { els.bar.hidden = true; state.location = loadStoredLocation() || normaliseLocation(DEFAULT_LOCATION); }
  else {
    const stored = loadStoredLocation();
    if (stored) { setLocation(stored, { silent: true }); }
    else { state.location = normaliseLocation(DEFAULT_LOCATION); }
  }
  const initKey = state.location ? locKey(state.location) : null;
  if (state.previewScene?.coordKey && initKey && state.previewScene.coordKey !== initKey) {
    setPreviewScene(null);
  }
  const rawStoredScene = storage.ss.get("skycast.scene", null);
  let liveAtmosphere = (rawStoredScene && initKey && rawStoredScene.coordKey === initKey) ? rawStoredScene : null;
  if (rawStoredScene && initKey && rawStoredScene.coordKey !== initKey) storage.ss.del("skycast.scene");
  liveSnap = liveAtmosphere;
  liveLoading = !liveAtmosphere && needsLocation;

  let place = {
    offset: typeof liveAtmosphere?.location?.utc_offset_seconds === "number" ? liveAtmosphere.location.utc_offset_seconds : null,
    timezone: liveAtmosphere?.location?.timezone || state.location?.timezone || null,
    fetchedAt: null, stale: false, fallback: false,
  };
  let abort = null, seq = 0, lastRun = 0;

  function activeTzArgs(locObj = null) {
    const l = locObj || {};
    const tzName = l.timezone || place.timezone || state.location?.timezone || null;
    const offsetS = typeof l.utc_offset_seconds === "number" ? l.utc_offset_seconds : place.offset;
    return { offsetS, tzName };
  }

  function enrichSceneDetails(rawDetails = {}, locObj = null, { liveClock = true } = {}) {
    const l = locObj || state.location || {};
    const { offsetS, tzName } = activeTzArgs(l);
    const out = {
      ...(typeof l.lat === "number" ? { lat: l.lat } : {}),
      ...(typeof offsetS === "number" ? { utc_offset_seconds: offsetS } : {}),
      ...(tzName ? { timezone: tzName } : {}),
      ...rawDetails,
    };
    if (liveClock && !out.frozenTime && !Number.isFinite(out.simulatedMinutes)) {
      const iso = localNowIso(offsetS, tzName);
      if (iso) out.time = iso;
    }
    return out;
  }

  function applyAtmosphere({ smooth = false } = {}) {
    const activeKey = state.location ? locKey(state.location) : null;
    const pv = state.previewScene;
    if (pv?.scene) {
      if (pv.coordKey && activeKey && pv.coordKey !== activeKey) {
        setPreviewScene(null);
        return;
      }
      const base = PREVIEW_DEFAULTS[pv.scene] || {};
      const merged = pv.details ? { ...base, ...pv.details } : base;
      const simDetails = pv.details?.isReplay ? merged : enrichSceneDetails(merged, state.location, { liveClock: true });
      if (smooth) refreshAtmosphere(simDetails);
      else setScene(pv.scene, simDetails);
      setAudioScene(pv.scene, { ...simDetails, atmosPhase: getAtmospherePhase() });
      if (els.previewPill) {
        els.previewPill.hidden = false;
        if (els.previewLabel) els.previewLabel.textContent = `Simulated preview: ${pv.scene.replace(/-/g, " ")}`;
      }
      return;
    }
    if (els.previewPill) els.previewPill.hidden = true;
    const matched = liveAtmosphere && (!activeKey || liveAtmosphere.coordKey === activeKey);
    if (!matched) {
      const { offsetS, tzName } = activeTzArgs(state.location);
      const nowIso = localNowIso(offsetS, tzName);
      const h = nowIso ? Number(nowIso.slice(11, 13)) : null;
      const inferredDay = h !== null ? (h >= 6 && h < 18) : true;
      const neutralScene = inferredDay ? "cloudy" : "clear-night";
      const neutralDetails = enrichSceneDetails({ cloud_cover_pct: 48, is_day: inferredDay }, state.location, { liveClock: true });
      setScene(neutralScene, neutralDetails);
      setAudioScene(neutralScene, { ...neutralDetails, atmosPhase: getAtmospherePhase() });
      return;
    }
    const s = liveAtmosphere.scene || "sunny";
    const w = enrichSceneDetails(liveAtmosphere.weather || {}, liveAtmosphere.location || state.location, { liveClock: true });
    if (smooth) refreshAtmosphere(w);
    else setScene(s, w);
    setAudioScene(s, { ...w, atmosPhase: getAtmospherePhase() });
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
  on("preview", () => { applyAtmosphere(); syncImmersiveOverlayData(); });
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
    const { offsetS, tzName } = activeTzArgs();
    const nowIso = localNowIso(offsetS, tzName);
    if (!nowIso) { els.time.textContent = ""; return; }
    els.time.textContent = `Local time ${fmtClock(nowIso)}`;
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

  function makeRunCtx(mine, runKey, signal, force) {
    const isCurrent = () => mine === seq && !!state.location && locKey(state.location) === runKey;
    return {
      signal,
      force,
      coordKey: runKey,
      isCurrent,
      retry: () => run({ force: true }),
      /** Pages call this with the API payload's `meta`, `location`, `scene`, and optional `weather` objects. */
      report({ meta, location, scene, weather } = {}) {
        if (!isCurrent()) return;
        if (location) {
          place.offset = typeof location.utc_offset_seconds === "number" ? location.utc_offset_seconds : place.offset;
          place.timezone = location.timezone || place.timezone;
          els.tz.textContent = place.timezone ? place.timezone.replace(/_/g, " ") : "";
          if (location.timezone && state.location && locKey(state.location) === runKey && state.location.timezone !== location.timezone) {
            state.location = { ...state.location, timezone: location.timezone };
            storage.ss.set("skycast.session_loc", state.location);
          }
          paintClock();
        }
        if (meta && meta.fetched_at) { place.fetchedAt = meta.fetched_at; place.stale = !!meta.stale; place.fallback = !!meta.fallback; paintFresh(); }
        if (scene) {
          const snapLoc = {
            ...(location || {}),
            timezone: location?.timezone || place.timezone || state.location?.timezone || null,
            utc_offset_seconds: typeof location?.utc_offset_seconds === "number" ? location.utc_offset_seconds : place.offset,
          };
          liveAtmosphere = { scene, weather: weather || {}, location: snapLoc, coordKey: runKey, fetchedAtMs: Date.now() };
          liveSnap = liveAtmosphere;
          liveLoading = false;
          storage.ss.set("skycast.scene", liveAtmosphere);
          applyAtmosphere();
          syncImmersiveOverlayData();
        } else if (location) {
          syncImmersiveOverlayData();
        }
      },
    };
  }
  const idleCtx = { signal: null, force: false, coordKey: initKey, isCurrent: () => true, retry: () => run({ force: true }), report: () => {} };
  setInterval(() => {
    paintClock();
    paintFresh();
    if (!state.previewScene && document.visibilityState === "visible") applyAtmosphere({ smooth: true });
  }, 30000);

  /* ---- run / refresh ---- */
  async function run({ force = false } = {}) {
    const loc = state.location || normaliseLocation(DEFAULT_LOCATION);
    const runKey = locKey(loc);
    if (!needsLocation) {
      const mine = seq;
      const runCtx = makeRunCtx(mine, runKey, null, force);
      try { await load(null, runCtx); } catch (e) { console.error(e); }
      if (!state.previewScene && state.location) quietScene(state.location, null, mine, runKey);
      return;
    }
    if (abort) abort.abort();
    abort = new AbortController();
    const mine = ++seq;
    const sameLive = liveAtmosphere && liveAtmosphere.coordKey === runKey;
    if (!sameLive) {
      liveAtmosphere = null;
      liveSnap = null;
      liveLoading = true;
    }
    place = {
      offset: sameLive && typeof liveAtmosphere?.location?.utc_offset_seconds === "number" ? liveAtmosphere.location.utc_offset_seconds : null,
      timezone: loc.timezone || (sameLive ? liveAtmosphere?.location?.timezone : null) || null,
      fetchedAt: null, stale: false, fallback: false,
    };
    paintLocation(); paintClock(); paintFresh();
    els.tz.textContent = place.timezone ? place.timezone.replace(/_/g, " ") : "";
    applyAtmosphere();
    syncImmersiveOverlayData();

    const runCtx = makeRunCtx(mine, runKey, abort.signal, force);
    lastRun = Date.now();
    try { await load(loc, runCtx); }
    catch (e) { if (!isAbort(e)) { console.error(e); toast("Something went wrong while loading this page.", "error"); } }
    if (mine === seq && !providesScene && locKey(state.location) === runKey) quietScene(loc, abort.signal, mine, runKey);
  }
  async function quietScene(loc, signal, mine, runKey = locKey(loc)) {
    if (loc && typeof loc.lat === "number" && liveAtmosphere?.coordKey === runKey && liveAtmosphere?.fetchedAtMs && (Date.now() - liveAtmosphere.fetchedAtMs < REFRESH_MS)) {
      return;  // reuse recent same-location scene from sessionStorage instead of firing an extra weather API call
    }
    try {
      const d = await api("/api/weather/current", { params: { lat: loc.lat, lon: loc.lon, tz: loc.timezone || undefined }, signal });
      if (mine !== seq || !state.location || locKey(state.location) !== runKey) return;
      if (d?.scene) {
        const snapLoc = {
          ...(d.location || {}),
          timezone: d.location?.timezone || loc.timezone || null,
          utc_offset_seconds: typeof d.location?.utc_offset_seconds === "number" ? d.location.utc_offset_seconds : null,
        };
        if (snapLoc.timezone && state.location.timezone !== snapLoc.timezone) {
          state.location = { ...state.location, timezone: snapLoc.timezone };
          storage.ss.set("skycast.session_loc", state.location);
        }
        place.offset = snapLoc.utc_offset_seconds ?? place.offset;
        place.timezone = snapLoc.timezone || place.timezone;
        liveAtmosphere = { scene: d.scene, weather: d.current || {}, location: snapLoc, coordKey: runKey, fetchedAtMs: Date.now() };
        liveSnap = liveAtmosphere;
        liveLoading = false;
        storage.ss.set("skycast.scene", liveAtmosphere);
        applyAtmosphere();
        syncImmersiveOverlayData();
      }
    } catch { /* the scene is cosmetic */ }
  }

  /* ---- initial paint ---- */
  paintLocation();
  paintClock();
  els.tz.textContent = place.timezone ? place.timezone.replace(/_/g, " ") : "";

  /* ---- controls ---- */
  attachSearch({ input: $("#global-search"), list: $("#global-suggest"), clear: $("#search-clear"), onSelect: (l) => setLocation(l) });
  on("location", (l) => {
    const newKey = locKey(l);
    if (liveAtmosphere && liveAtmosphere.coordKey !== newKey) {
      liveAtmosphere = null;
      liveSnap = null;
      liveLoading = true;
    }
    paintLocation();
    applyAtmosphere();
    syncImmersiveOverlayData();
    if (needsLocation) run();
    else {
      toast(`Location set to ${placeLabel(l)}.`, "ok", 3000);
      if (!state.previewScene) quietScene(l, null, ++seq, newKey);
    }
  });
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
  return { run, ctx: idleCtx };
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
    else if (s.sceneKey === "sunny" || s.sceneKey === "sunrise" || s.sceneKey === "morning" || s.sceneKey === "afternoon" || s.sceneKey === "partly-cloudy") testBtn.textContent = "Play bird chirp";
    else if (s.sceneKey === "clear-night" || s.sceneKey === "partly-cloudy-night" || s.sceneKey === "sunset" || s.sceneKey === "twilight" || s.sceneKey === "golden-hour") testBtn.textContent = "Play night crickets";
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

const BG_INERT_SELECTORS = [".app", ".skip-link", "#toasts", "#geo-help-modal"];
let immTimer = null;
let immReturnFocusEl = null;
let immSavedScroll = null;

function setBackgroundUiInert(locked) {
  BG_INERT_SELECTORS.forEach((sel) => {
    const el = $(sel);
    if (!el) return;
    el.inert = locked;
    if (locked) el.setAttribute("aria-hidden", "true");
    else el.removeAttribute("aria-hidden");
  });
}

export function syncImmersiveOverlayData() {
  const stage = $("#immersive-stage");
  if (!stage || stage.hidden) return;
  const loc = state.location;
  const activeKey = loc ? locKey(loc) : null;
  const storedScene = storage.ss.get("skycast.scene", null);
  const activeSnap = (liveSnap && (!activeKey || liveSnap.coordKey === activeKey))
    ? liveSnap
    : (storedScene && (!activeKey || storedScene.coordKey === activeKey) ? storedScene : null);
  const pv = state.previewScene;
  const isReplay = !!(pv?.details?.isReplay);
  const w = activeSnap?.weather || {};
  const snapLoc = activeSnap?.location || {};
  const tzName = snapLoc.timezone || loc?.timezone || null;
  const offsetS = typeof snapLoc.utc_offset_seconds === "number" ? snapLoc.utc_offset_seconds : null;

  const pEl = $("#imm-place");
  const tEl = $("#imm-temp");
  const cEl = $("#imm-cond");
  const tmEl = $("#imm-time");
  if (pEl) pEl.textContent = loc ? placeLabel(loc) : "Selected location";

  if (isReplay) {
    const rd = pv.details;
    if (tEl) tEl.textContent = typeof rd.temperature_c === "number" ? fmtTempUnit(rd.temperature_c, 0) : "—";
    if (cEl) cEl.textContent = `Forecast preview: ${rd.weather?.description || rd.description || pv.scene}`;
    if (tmEl) tmEl.textContent = rd.time ? `Preview time ${fmtClock(rd.time)}` : "Preview timeline";
  } else if (!activeSnap || (liveLoading && activeSnap.coordKey !== activeKey)) {
    if (tEl) tEl.textContent = "…";
    if (cEl) cEl.textContent = "Loading weather…";
    const nowIso = localNowIso(offsetS, tzName);
    if (tmEl) tmEl.textContent = nowIso ? `Local time ${fmtClock(nowIso)}` : "Local time —";
  } else {
    if (tEl) tEl.textContent = typeof w.temperature_c === "number" ? fmtTempUnit(w.temperature_c, 0) : "Unavailable";
    if (cEl) cEl.textContent = w.weather?.description || "Live atmosphere";
    const nowIso = localNowIso(offsetS, tzName);
    if (tmEl) tmEl.textContent = nowIso ? `Local time ${fmtClock(nowIso)}` : "Local time —";
  }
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

function isFocusableRestoreTarget(el) {
  if (!el || !el.isConnected || el.disabled) return false;
  if (el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
  try { return getComputedStyle(el).visibility !== "hidden"; } catch { return true; }
}

export function openImmersiveOverlay() {
  const stage = $("#immersive-stage");
  if (!stage) return;
  if (stage.parentElement !== document.body) document.body.appendChild(stage);
  const alreadyOpen = document.body.classList.contains("immersive-open") && !stage.hidden;
  if (!alreadyOpen) {
    immSavedScroll = { x: window.scrollX, y: window.scrollY };
    immReturnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : $("#header-fullscreen-btn");
  }

  // Close transient menus/drawers/modals so exit returns to a clean interface.
  document.documentElement.removeAttribute("data-nav");
  $("#menu-btn")?.setAttribute("aria-expanded", "false");
  const sp = $("#sound-pop");
  if (sp && !sp.hidden) { sp.hidden = true; $("#sound-btn")?.setAttribute("aria-expanded", "false"); }
  $$(".suggest").forEach((el) => { el.hidden = true; });
  $$('[role="combobox"]').forEach((cb) => cb.setAttribute("aria-expanded", "false"));
  closeGeoHelpModal();

  stage.hidden = false;
  document.body.classList.add("immersive-open");
  setBackgroundUiInert(true);
  $("#header-fullscreen-btn")?.setAttribute("aria-expanded", "true");
  syncImmersiveOverlayData();
  if (!immTimer) immTimer = setInterval(syncImmersiveOverlayData, 15000);
  $("#imm-exit-btn")?.focus({ preventScroll: true });
}

export function closeImmersiveOverlay() {
  const stage = $("#immersive-stage");
  if (!stage) return;
  const wasOpen = !stage.hidden || document.body.classList.contains("immersive-open");
  stage.hidden = true;
  document.body.classList.remove("immersive-open");
  setBackgroundUiInert(false);
  $("#header-fullscreen-btn")?.setAttribute("aria-expanded", "false");
  if (immTimer) { clearInterval(immTimer); immTimer = null; }
  if (!wasOpen) return;

  const scroll = immSavedScroll;
  immSavedScroll = null;
  const fallback = $("#launch-immersive-page-btn") || $("#header-fullscreen-btn");
  const target = isFocusableRestoreTarget(immReturnFocusEl) ? immReturnFocusEl : (isFocusableRestoreTarget(fallback) ? fallback : null);
  immReturnFocusEl = null;

  if (scroll) window.scrollTo(scroll.x, scroll.y);
  target?.focus?.({ preventScroll: true });
  if (scroll) requestAnimationFrame(() => window.scrollTo(scroll.x, scroll.y));
}

function setupImmersiveOverlay() {
  $("#header-fullscreen-btn")?.setAttribute("aria-expanded", "false");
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
    const stage = $("#immersive-stage");
    if (!stage || stage.hidden) return;
    if (e.key === "Escape") {
      e.preventDefault();
      closeImmersiveOverlay();
      return;
    }
    if (e.key === "Tab") {
      const focusables = [$("#imm-sound-btn"), $("#imm-exit-btn")].filter((el) => el && !el.hidden && !el.disabled);
      if (!focusables.length) return;
      const first = focusables[0], last = focusables[focusables.length - 1];
      if (!stage.contains(document.activeElement)) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      } else if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus({ preventScroll: true });
      }
    }
  });
  on("units", syncImmersiveOverlayData);
  onAudioStatus(syncImmersiveSoundBtn);
}
