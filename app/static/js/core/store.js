/* App state persisted in the browser only. Privacy rules:
   - A place the user searched for or starred is kept in localStorage (it is just a city).
   - A location detected from the device (GPS/Wi-Fi) is rounded to ~1 km, kept in sessionStorage only,
     and disappears when the tab closes. It is never stored on the server. */

const listeners = new Map();
export const on = (evt, fn) => { (listeners.get(evt) || listeners.set(evt, new Set()).get(evt)).add(fn); return () => listeners.get(evt).delete(fn); };
export const emit = (evt, payload) => (listeners.get(evt) || []).forEach((fn) => { try { fn(payload); } catch (e) { console.error(e); } });

const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage may be blocked */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
const ss = {
  get(k, d) { try { const v = sessionStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { sessionStorage.removeItem(k); } catch { /* ignore */ } },
};
export const storage = { ls, ss };

export const DEFAULT_LOCATION = { name: "Bengaluru", admin1: "Karnataka", country: "India", lat: 12.972, lon: 77.595, timezone: "Asia/Kolkata", source: "default" };
export const DEFAULT_UNITS = { temp: "c", wind: "kmh", pressure: "hpa", precip: "mm" };
export const DEFAULT_WEATHER_FX = {
  enabled: true,
  intensity: "high",
  sunRays: true,
  lensFlare: true,
  rainGlass: true,
  lightning: true,
  soundEnabled: false,
  soundMuted: false,
  soundVolume: 25,
  thunderSound: true,
};

function loadWeatherFx() {
  const saved = ls.get("skycast.weatherfx", null);
  const base = { ...DEFAULT_WEATHER_FX, ...(saved && typeof saved === "object" ? saved : {}) };
  if (!saved && ls.get("skycast.motion", "system") === "off") base.enabled = false;
  const vol = Number(base.soundVolume);
  base.soundVolume = Number.isFinite(vol) ? Math.max(0, Math.min(100, Math.round(vol))) : DEFAULT_WEATHER_FX.soundVolume;
  if (!["low", "medium", "high"].includes(base.intensity)) base.intensity = "high";
  return base;
}

export const state = {
  location: null,
  units: { ...DEFAULT_UNITS, ...ls.get("skycast.units", {}) },
  theme: ls.get("skycast.theme", "dark"),
  motion: ls.get("skycast.motion", "system"),
  autoRefresh: ls.get("skycast.autorefresh", true),
  favourites: ls.get("skycast.favourites", []),
  history: ls.get("skycast.history", []),
  weatherFx: loadWeatherFx(),
  previewScene: ss.get("skycast.preview", null),
};

const round2 = (n) => Math.round(Number(n) * 100) / 100;
const round3 = (n) => Math.round(Number(n) * 1000) / 1000;
export const locKey = (l) => `${round2(l.lat).toFixed(2)},${round2(l.lon).toFixed(2)}`;
export const placeLabel = (l) => [l.name, l.admin1 && l.admin1 !== l.name ? l.admin1 : null, l.country].filter(Boolean).join(", ");

export function normaliseLocation(l) {
  return { name: String(l.name || "Selected location").slice(0, 80), admin1: l.admin1 || "", country: l.country || "",
    lat: round3(l.lat), lon: round3(l.lon), timezone: l.timezone || null, source: l.source || "search",
    approximate: !!l.approximate, accuracyKm: typeof l.accuracyKm === "number" ? l.accuracyKm : null };
}

export function loadStoredLocation() {
  const cur = ss.get("skycast.session_loc", null);
  if (cur && Number.isFinite(cur.lat) && Number.isFinite(cur.lon)) return cur;
  const geo = ss.get("skycast.geo", null);
  if (geo && Number.isFinite(geo.lat) && Number.isFinite(geo.lon)) return geo;
  return null;  // new browser session always starts fresh on DEFAULT_LOCATION (Bengaluru)
}

export function setLocation(l, { silent = false } = {}) {
  const prev = state.location;
  const loc = normaliseLocation(l);
  const coordChanged = !prev || locKey(prev) !== locKey(loc);
  state.location = loc;
  ss.set("skycast.session_loc", loc);
  if (loc.source === "geo") { ss.set("skycast.geo", loc); }
  else { ss.del("skycast.geo"); }
  ls.del("skycast.location");
  if (loc.source === "search") {
    state.history = [loc, ...state.history.filter((h) => locKey(h) !== locKey(loc))].slice(0, 8);
    ls.set("skycast.history", state.history);
  }
  if (coordChanged) {
    const prevScene = ss.get("skycast.scene", null);
    if (prevScene && prevScene.coordKey !== locKey(loc)) ss.del("skycast.scene");
  }
  const previewMismatch = state.previewScene && state.previewScene.coordKey && state.previewScene.coordKey !== locKey(loc);
  // Explicit selection of any location (or switching to new coordinates) exits active preview mode cleanly.
  if (!silent || (prev && coordChanged) || previewMismatch) {
    if (state.previewScene || ss.get("skycast.preview", null)) {
      state.previewScene = null;
      ss.del("skycast.preview");
      emit("preview", null);
    }
  }
  if (!silent) emit("location", loc);
  return loc;
}

export const isFavourite = (l) => !!l && state.favourites.some((f) => locKey(f) === locKey(l));
export function toggleFavourite(l) {
  if (!l || l.source === "geo") return false; // a detected position is never saved permanently
  if (isFavourite(l)) state.favourites = state.favourites.filter((f) => locKey(f) !== locKey(l));
  else state.favourites = [normaliseLocation({ ...l, source: "favourite" }), ...state.favourites].slice(0, 12);
  ls.set("skycast.favourites", state.favourites);
  emit("favourites", state.favourites);
  return isFavourite(l);
}
export function removeFavourite(l) { state.favourites = state.favourites.filter((f) => locKey(f) !== locKey(l)); ls.set("skycast.favourites", state.favourites); emit("favourites", state.favourites); }
export function clearHistory() { state.history = []; ls.set("skycast.history", []); emit("history", []); }

export function setUnits(patch) { state.units = { ...state.units, ...patch }; ls.set("skycast.units", state.units); emit("units", state.units); }
export function setTheme(t) { state.theme = t; ls.set("skycast.theme", t); applyTheme(); emit("theme", resolvedTheme()); }
export function setMotion(m) {
  state.motion = m;
  ls.set("skycast.motion", m);
  applyMotion();
  emit("motion", m);
  const nextEnabled = m !== "off";
  if (state.weatherFx.enabled !== nextEnabled) {
    state.weatherFx = { ...state.weatherFx, enabled: nextEnabled };
    ls.set("skycast.weatherfx", state.weatherFx);
    emit("weatherfx", state.weatherFx);
  }
}
export function setAutoRefresh(v) { state.autoRefresh = !!v; ls.set("skycast.autorefresh", !!v); emit("autorefresh", !!v); }
export function setWeatherFx(patch) {
  const next = { ...state.weatherFx, ...patch };
  if ("soundVolume" in patch) {
    const vol = Number(next.soundVolume);
    next.soundVolume = Number.isFinite(vol) ? Math.max(0, Math.min(100, Math.round(vol))) : state.weatherFx.soundVolume;
  }
  if ("intensity" in patch && !["low", "medium", "high"].includes(next.intensity)) {
    next.intensity = "high";
  }
  state.weatherFx = next;
  ls.set("skycast.weatherfx", next);
  if ("enabled" in patch) {
    const nextMotion = next.enabled ? "system" : "off";
    if (state.motion !== nextMotion) {
      state.motion = nextMotion;
      ls.set("skycast.motion", nextMotion);
      applyMotion();
      emit("motion", nextMotion);
    }
  }
  emit("weatherfx", state.weatherFx);
}
export function setPreviewScene(sceneOrNull, details = null) {
  const coordKey = details?.coordKey || (state.location ? locKey(state.location) : null);
  const next = sceneOrNull ? { scene: String(sceneOrNull), details: details || null, coordKey } : null;
  state.previewScene = next;
  if (next) ss.set("skycast.preview", next);
  else ss.del("skycast.preview");
  emit("preview", next);
}

export const prefersDark = () => window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
export const resolvedTheme = () => (state.theme === "system" ? (prefersDark() ? "dark" : "light") : state.theme);
export function applyTheme() { document.documentElement.setAttribute("data-theme", resolvedTheme()); }
export const reducedMotion = () => window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
export const motionAllowed = () => state.motion !== "off" && state.weatherFx.enabled !== false && !reducedMotion();
export function applyMotion() { if (state.motion === "off") document.documentElement.setAttribute("data-motion", "off"); else document.documentElement.removeAttribute("data-motion"); }

export function clearAllData() {
  for (const k of ["units", "theme", "motion", "autorefresh", "favourites", "history", "location", "sidebar", "asked", "weatherfx", "comfort", "intel_nav"]) ls.del("skycast." + k);
  ss.del("skycast.session_loc"); ss.del("skycast.geo"); ss.del("skycast.scene"); ss.del("skycast.preview");
  Object.assign(state, { units: { ...DEFAULT_UNITS }, theme: "dark", motion: "system", autoRefresh: true, favourites: [], history: [], location: null, weatherFx: { ...DEFAULT_WEATHER_FX }, previewScene: null });
  applyTheme(); applyMotion();
  emit("weatherfx", state.weatherFx);
  emit("preview", null);
}
