import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, placeLabel, setLocation, state } from "../core/store.js";
import { esc, fmtClock, fmtTemp, fmtTempUnit, fmtWind, isNum, windUnit } from "../core/format.js";
import { $, emptyState, icons, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { createMap, pinIcon } from "../core/mapkit.js";

let map = null, cityLayer = null, pointMarker = null, markers = null, config = null, overlay = null, picked = null, lastPoint = null, seq = 0;

const wrapLon = (lon) => ((((lon + 180) % 360) + 360) % 360) - 180;
const r3 = (n) => Math.round(n * 1000) / 1000;

function popupHtml(m) {
  return `<div class="popup-title">${esc(m.name)}</div><div class="faint" style="margin-bottom:4px">${esc([m.state, m.country].filter(Boolean).join(", "))}</div>
    <div class="popup-temp num">${fmtTempUnit(m.temperature_c)}</div><div>${esc(m.weather.description)}</div>
    <div class="faint">Feels ${fmtTempUnit(m.feels_like_c)}, humidity ${isNum(m.humidity_pct) ? Math.round(m.humidity_pct) : "—"}%, local time ${esc(fmtClock(m.local_time))}</div>
    ${m.ml_enabled ? `<div style="margin-top:4px"><span class="badge ml">ML forecast city</span></div>` : ""}
    <button class="btn small" type="button" data-use="${esc(m.slug)}" style="margin-top:8px">Use this city</button>`;
}

function drawCities() {
  if (!map || !markers) return;
  if (cityLayer) cityLayer.remove();
  cityLayer = window.L.layerGroup();
  for (const m of markers) {
    const mk = window.L.marker([m.latitude, m.longitude], { icon: pinIcon(isNum(m.temperature_c) ? fmtTemp(m.temperature_c) : "•"), title: `${m.name}: ${isNum(m.temperature_c) ? fmtTempUnit(m.temperature_c) : "unavailable"}`, keyboard: true, alt: m.name });
    mk.bindPopup(popupHtml(m), { maxWidth: 260 });
    cityLayer.addLayer(mk);
  }
  if (!$("#layer-cities") || $("#layer-cities").checked) cityLayer.addTo(map);
}

function renderLayers() {
  const hasOverlay = !!(config && config.overlay);
  setHtml($("#map-layers"), `<label class="check"><input type="checkbox" id="layer-cities" checked>Configured city temperatures</label>
    ${hasOverlay ? `<label class="check"><input type="checkbox" id="layer-overlay">${esc(config.overlay.name)}</label>` : `<p class="xs faint" style="margin-top:6px">No weather overlay is configured on this server. SkyCast shows no radar, satellite or rainfall layer unless a real tile provider is set up, so nothing here is simulated.</p>`}`);
  $("#layer-cities").addEventListener("change", (e) => { if (e.target.checked) cityLayer && cityLayer.addTo(map); else cityLayer && cityLayer.remove(); });
  const ov = $("#layer-overlay");
  if (ov) ov.addEventListener("change", (e) => {
    if (e.target.checked) { overlay = overlay || window.L.tileLayer(config.overlay.url, { opacity: 0.7, attribution: config.overlay.attribution || "", maxZoom: 12 }); overlay.addTo(map); }
    else if (overlay) overlay.remove();
  });
}

function paintPointPanel(point) {
  if (!point) return;
  const { lat, lon, cur, full, label, sup } = point;
  const c = cur.current, panel = $("#map-panel");
  if (pointMarker) pointMarker.setIcon(pinIcon(fmtTemp(c.temperature_c), "selected"));
  setHtml(panel, `<div class="pt-title">${esc(full)}</div><p class="xs faint" style="margin:2px 0 10px">Local time ${esc(fmtClock(c.time))}, ${esc((cur.location.timezone || "").replace(/_/g, " "))}</p>
    <div class="row" style="align-items:baseline;gap:14px"><span class="pt-temp num">${fmtTempUnit(c.temperature_c)}</span><span>${esc(c.weather.description)}</span></div>
    <dl class="kv" style="margin-top:12px"><dt>Feels like</dt><dd>${fmtTempUnit(c.feels_like_c)}</dd><dt>Humidity</dt><dd>${isNum(c.humidity_pct) ? `${Math.round(c.humidity_pct)}%` : "—"}</dd>
      <dt>Wind</dt><dd>${isNum(c.wind_speed_kmh) ? `${fmtWind(c.wind_speed_kmh)} ${esc(windUnit())} ${esc(c.wind_direction_compass || "")}` : "—"}</dd><dt>Cloud cover</dt><dd>${isNum(c.cloud_cover_pct) ? `${Math.round(c.cloud_cover_pct)}%` : "—"}</dd></dl>
    <p class="small" style="margin-top:12px">${sup && sup.supported ? `<span class="badge ml">ML forecast available</span> The <a href="/lab">Prediction Lab</a> can forecast this place.` : `<span class="badge">Live weather only</span> ML forecasts exist only for trained cities.`}</p>
    ${label ? `<p class="xs faint" style="margin-top:12px">This is your current location. Click the map to look at another point.</p>` : `<div class="row" style="margin-top:14px"><button class="btn primary small" type="button" id="use-point">Use this location</button></div>`}`);
  const use = $("#use-point"); if (use) use.addEventListener("click", () => { setLocation(picked); toast(`Location set to ${placeLabel(picked)}.`, "ok", 3000); });
}

async function showPoint(lat, lon, { label = null, keepView = true } = {}) {
  const mine = ++seq; picked = null; lastPoint = null;
  const panel = $("#map-panel"); setHtml(panel, skeleton.lines(5));
  if (pointMarker) { pointMarker.remove(); pointMarker = null; }
  try {
    const [cur, rev, sup] = await Promise.all([
      api("/api/weather/current", { params: { lat, lon } }),
      label || !(config && config.features.reverse_geocoding) ? Promise.resolve(null) : api("/api/location/reverse", { params: { lat, lon } }).catch(() => null),
      api("/api/predict/support", { params: { lat, lon } }).catch(() => null),
    ]);
    if (mine !== seq) return;
    const c = cur.current, name = label || (rev && rev.available && rev.city ? rev.city : null) || `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
    const full = label || (rev && rev.available ? rev.label : `Latitude ${lat.toFixed(2)}, longitude ${lon.toFixed(2)}`);
    picked = { name, admin1: (rev && (rev.admin_context || rev.state)) || "", country: rev && rev.country ? rev.country : "", lat, lon, source: "map" };
    pointMarker = window.L.marker([lat, lon], { icon: pinIcon(fmtTemp(c.temperature_c), "selected"), keyboard: false }).addTo(map);
    lastPoint = { lat, lon, cur, full, label, sup };
    paintPointPanel(lastPoint);
    if (!keepView) map.setView([lat, lon], Math.max(map.getZoom(), 7));
  } catch (err) { if (!isAbort(err) && mine === seq) showError(panel, err, () => showPoint(lat, lon, { label })); }
}

function ensureMap(loc) {
  if (map) return;
  const box = $("#map");
  if (!window.L) { setHtml(box, emptyState("map", "Map unavailable", "The map library didn't load. Check your connection and reload the page.")); return; }
  map = createMap(box, { lat: loc.lat, lon: loc.lon, zoom: 6 });
  map.on("click", (e) => showPoint(r3(e.latlng.lat), r3(wrapLon(e.latlng.lng))));
  map.on("popupopen", (e) => {
    const b = e.popup.getElement() && e.popup.getElement().querySelector("[data-use]"); if (!b) return;
    b.addEventListener("click", () => {
      const m = markers.find((x) => x.slug === b.dataset.use); if (!m) return;
      map.closePopup(); setLocation({ name: m.name, admin1: m.state, country: m.country, lat: m.latitude, lon: m.longitude, timezone: m.timezone, source: "search" });
    }, { once: true });
  });
  setTimeout(() => map.invalidateSize(), 150);
}

await boot(async (loc, ctx) => {
  ensureMap(loc); if (!map) return;
  map.setView([loc.lat, loc.lon], Math.max(map.getZoom(), 6), { animate: false });
  try {
    if (!config) { config = await api("/api/config", { signal: ctx.signal }); renderLayers(); }
    const d = await api("/api/weather/map-markers", { params: { refresh: ctx.force || undefined }, signal: ctx.signal });
    markers = d.markers; ctx.report({ meta: d.meta }); drawCities();
  } catch (err) { if (!isAbort(err)) toast(err.message || "Couldn't load city temperatures.", "warn", 6000); }
  await showPoint(loc.lat, loc.lon, { label: loc.source === "geo" ? "Your detected location" : placeLabel(loc) });
});
on("units", () => { drawCities(); paintPointPanel(lastPoint); });
icons();
