import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, placeLabel, setLocation, state } from "../core/store.js";
import { attachSearch } from "../core/search.js";
import { esc, fmtClock, fmtPrecip, fmtTemp, fmtTempUnit, fmtWind, isNum, precipUnit, windUnit } from "../core/format.js";
import { $, emptyState, ico, icons, setHtml, showError, skeleton, toast } from "../core/ui.js";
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

function summarizeForecast(fc) {
  const days = fc?.daily || [];
  const d0 = days[0];
  if (!d0) return null;
  const hiLo = isNum(d0.temp_max_c) || isNum(d0.temp_min_c) ? `${fmtTemp(d0.temp_max_c)} / ${fmtTemp(d0.temp_min_c)}` : null;
  const pop = isNum(d0.precipitation_probability_max_pct) ? `${Math.round(d0.precipitation_probability_max_pct)}% max rain chance` : null;
  const desc = d0.weather?.description || null;
  return [desc, hiLo ? `High/low ${hiLo}` : null, pop].filter(Boolean).join(" · ") || null;
}

function pointPopupHtml(point) {
  const { cur, full, summary, label } = point;
  const c = cur.current;
  const hum = isNum(c.humidity_pct) ? `${Math.round(c.humidity_pct)}%` : "—";
  const wind = isNum(c.wind_speed_kmh) ? `${fmtWind(c.wind_speed_kmh)} ${windUnit()}` : "—";
  const rain = isNum(c.precipitation_mm) ? `${fmtPrecip(c.precipitation_mm)} ${precipUnit()}` : "—";
  return `<div class="popup-title">${esc(full)}</div>
    <div class="popup-temp num">${fmtTempUnit(c.temperature_c)}</div>
    <div>${esc(c.weather.description)}</div>
    <div class="faint" style="margin-top:4px">Humidity ${hum} · Wind ${esc(wind)} · Rain ${esc(rain)}</div>
    ${summary ? `<div class="faint" style="margin-top:4px">${esc(summary)}</div>` : ""}
    ${label ? "" : `<button class="btn small primary" type="button" id="popup-use-point" style="margin-top:8px">Use on dashboard</button>`}`;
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
  const { cur, full, summary, label, sup } = point;
  const c = cur.current, m = cur.meta || {}, panel = $("#map-panel");
  if (pointMarker) {
    pointMarker.setIcon(pinIcon(fmtTemp(c.temperature_c), "selected"));
    pointMarker.setPopupContent(pointPopupHtml(point));
  }
  setHtml(panel, `<div class="pt-title">${esc(full)}</div><p class="xs faint" style="margin:2px 0 10px">Local time ${esc(fmtClock(c.time))}, ${esc((cur.location.timezone || "").replace(/_/g, " "))} · ${esc(m.fallback ? "MET Norway fallback" : "Open-Meteo")}</p>
    <div class="row" style="align-items:baseline;gap:14px"><span class="pt-temp num">${fmtTempUnit(c.temperature_c)}</span><span>${esc(c.weather.description)}</span></div>
    <dl class="kv" style="margin-top:12px"><dt>Feels like</dt><dd>${fmtTempUnit(c.feels_like_c)}</dd><dt>Humidity</dt><dd>${isNum(c.humidity_pct) ? `${Math.round(c.humidity_pct)}%` : "—"}</dd>
      <dt>Wind</dt><dd>${isNum(c.wind_speed_kmh) ? `${fmtWind(c.wind_speed_kmh)} ${esc(windUnit())} ${esc(c.wind_direction_compass || "")}` : "—"}</dd>
      <dt>Rainfall</dt><dd>${isNum(c.precipitation_mm) ? `${fmtPrecip(c.precipitation_mm)} ${esc(precipUnit())}` : "—"}</dd>
      <dt>Cloud cover</dt><dd>${isNum(c.cloud_cover_pct) ? `${Math.round(c.cloud_cover_pct)}%` : "—"}</dd></dl>
    ${summary ? `<p class="xs muted" style="margin-top:10px"><b>Forecast summary:</b> ${esc(summary)}</p>` : ""}
    <p class="small" style="margin-top:10px">${sup && sup.supported ? `<span class="badge ml">ML forecast available</span> The <a href="/lab">Prediction Lab</a> can forecast this place.` : `<span class="badge">Live weather only</span> ML forecasts exist only for trained cities.`}</p>
    ${label ? `<p class="xs faint" style="margin-top:10px">This is your active location. Click anywhere on the map or search above to explore any point.</p>` : `<div class="row" style="margin-top:12px"><button class="btn primary small" type="button" id="use-point">Use this location</button></div>`}`);
  const use = $("#use-point");
  if (use) use.addEventListener("click", () => { setLocation(picked); toast(`Location set to ${placeLabel(picked)}.`, "ok", 3000); });
}

async function showPoint(lat, lon, { label = null, placeObj = null, keepView = true, openPopup = false, tz = null } = {}) {
  const mine = ++seq; picked = null; lastPoint = null;
  const panel = $("#map-panel"); setHtml(panel, skeleton.lines(5));
  if (pointMarker) { pointMarker.remove(); pointMarker = null; }
  try {
    const [cur, fc, rev, sup] = await Promise.all([
      api("/api/weather/current", { params: { lat, lon, tz: tz || placeObj?.timezone || undefined } }),
      api("/api/weather/forecast", { params: { lat, lon, hours: 24, tz: tz || placeObj?.timezone || undefined } }).catch(() => null),
      label || !(config && config.features.reverse_geocoding) ? Promise.resolve(null) : api("/api/location/reverse", { params: { lat, lon } }).catch(() => null),
      api("/api/predict/support", { params: { lat, lon } }).catch(() => null),
    ]);
    if (mine !== seq) return;
    const c = cur.current;
    const name = placeObj?.name || label || (rev && rev.available && rev.city ? rev.city : null) || `${lat.toFixed(3)}, ${lon.toFixed(3)}`;
    const full = label || (rev && rev.available && rev.label ? rev.label : `Coordinates ${lat.toFixed(3)}, ${lon.toFixed(3)}`);
    picked = placeObj
      ? { ...placeObj, timezone: cur.location?.timezone || placeObj.timezone || null, source: "map" }
      : { name, admin1: (rev && (rev.admin_context || rev.state)) || "", country: rev && rev.country ? rev.country : "", lat, lon, timezone: cur.location?.timezone || null, source: "map" };
    const summary = summarizeForecast(fc);
    lastPoint = { lat, lon, cur, full, summary, label, sup };
    pointMarker = window.L.marker([lat, lon], { icon: pinIcon(fmtTemp(c.temperature_c), "selected"), keyboard: false }).addTo(map);
    pointMarker.bindPopup(pointPopupHtml(lastPoint), { maxWidth: 290 });
    paintPointPanel(lastPoint);
    if (!keepView) map.setView([lat, lon], Math.max(map.getZoom(), 11));
    if (openPopup) pointMarker.openPopup();
  } catch (err) { if (!isAbort(err) && mine === seq) showError(panel, err, () => showPoint(lat, lon, { label, placeObj, keepView, openPopup })); }
}

function ensureMap(loc) {
  if (map) return;
  const box = $("#map");
  if (!window.L) { setHtml(box, emptyState("map", "Map unavailable", "The map library didn't load. Check your connection and reload the page.")); return; }
  map = createMap(box, { lat: loc.lat, lon: loc.lon, zoom: 6 });
  map.on("click", (e) => showPoint(r3(e.latlng.lat), r3(wrapLon(e.latlng.lng)), { openPopup: true }));
  map.on("popupopen", (e) => {
    const root = e.popup.getElement();
    if (!root) return;
    const useCity = root.querySelector("[data-use]");
    if (useCity) {
      useCity.addEventListener("click", () => {
        const m = markers.find((x) => x.slug === useCity.dataset.use); if (!m) return;
        map.closePopup(); setLocation({ name: m.name, admin1: m.state, country: m.country, lat: m.latitude, lon: m.longitude, timezone: m.timezone, source: "search" });
      }, { once: true });
    }
    const usePt = root.querySelector("#popup-use-point");
    if (usePt) {
      usePt.addEventListener("click", () => {
        if (!picked) return;
        map.closePopup();
        setLocation(picked);
        toast(`Location set to ${placeLabel(picked)}.`, "ok", 3000);
      }, { once: true });
    }
  });
  setTimeout(() => map.invalidateSize(), 150);
}

attachSearch({
  input: $("#map-search"),
  list: $("#map-suggest"),
  clear: $("#map-search-clear"),
  onSelect: (chosen) => {
    if (!map) return;
    showPoint(r3(chosen.lat), r3(chosen.lon), { label: placeLabel(chosen), placeObj: chosen, keepView: false, openPopup: true, tz: chosen.timezone });
  },
});

$("#map-recenter")?.addEventListener("click", () => {
  const loc = state.location;
  if (!map || !loc) return;
  map.setView([loc.lat, loc.lon], Math.max(map.getZoom(), 9));
  showPoint(loc.lat, loc.lon, { label: placeLabel(loc) || "Your detected location", tz: loc.timezone, openPopup: true });
});

await boot(async (loc, ctx) => {
  ensureMap(loc); if (!map) return;
  map.setView([loc.lat, loc.lon], Math.max(map.getZoom(), 6), { animate: false });
  try {
    if (!config) { config = await api("/api/config", { signal: ctx.signal }); renderLayers(); }
    const d = await api("/api/weather/map-markers", { params: { refresh: ctx.force || undefined }, signal: ctx.signal });
    markers = d.markers; ctx.report({ meta: d.meta }); drawCities();
  } catch (err) { if (!isAbort(err)) toast(err.message || "Couldn't load city temperatures.", "warn", 6000); }
  await showPoint(loc.lat, loc.lon, { label: placeLabel(loc) || "Your detected location", tz: loc.timezone });
});
on("units", () => { drawCities(); paintPointPanel(lastPoint); });
icons();
