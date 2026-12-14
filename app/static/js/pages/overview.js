import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, placeLabel, state } from "../core/store.js";
import { esc, fmtClock, fmtDelta, fmtDuration, fmtFullLocal, fmtHour, fmtNum, fmtPct, fmtPrecip, fmtPressure, fmtTemp, fmtTempUnit, fmtVisibility, fmtWeekday, fmtWind, isNum,
  modelLabel, precipUnit, pressureUnit, tempUnit, toPrecip, toTemp, windUnit } from "../core/format.js";
import { $, banner, emptyState, ico, icons, setHtml, showError, skeleton } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";
import { createMap, pinIcon } from "../core/mapkit.js";
import { predCard } from "../core/predcard.js";

let last = {}; // latest payloads, so unit changes can re-render without refetching
let mapState = null, mapPin = null;
const hourlyBox = chartBox("#chart-hourly");

/* ---------- hero + tiles ---------- */
const UV = (v) => (v < 3 ? "Low" : v < 6 ? "Moderate" : v < 8 ? "High" : v < 11 ? "Very high" : "Extreme");

function renderHero(d) {
  const c = d.current, w = c.weather, el = $("#hero"), m = d.meta || {};
  const temp = isNum(c.temperature_c) ? Math.round(toTemp(c.temperature_c)) : null;
  const badge = m.stale ? `<span class="badge warn">Cached copy</span>`
    : m.fallback ? `<span class="badge warn">Fallback provider</span>`
      : `<span class="badge provider">Live provider data</span>`;
  const srcText = m.fallback ? "MET Norway (CC BY 4.0 fallback; Open-Meteo quota paused)" : "Open-Meteo";
  setHtml(el, `
    <div class="hero-main">
      <div class="hero-place"><h1>${esc(placeLabel(state.location))}</h1><p class="hero-time">${esc(fmtFullLocal(c.time))}</p></div>
      <div class="hero-temp">${temp === null ? `<span class="temp-big" style="font-size:2.6rem">Unavailable</span>` : `<span class="temp-big num" id="hero-temp">${temp}</span><span class="temp-unit">${tempUnit()}</span>`}</div>
      <p class="hero-cond">${ico(w.icon)}<span>${esc(w.description)}</span><span class="feels">Feels like ${fmtTempUnit(c.feels_like_c)}</span></p>
      <div class="hero-facts">
        <div class="fact">${ico("thermometer")}<div><b class="num">${fmtTemp(c.temp_max_c)} / ${fmtTemp(c.temp_min_c)}</b><span>Today's high and low</span></div></div>
        <div class="fact">${ico("sunrise")}<div><b class="num">${c.sunrise ? fmtClock(c.sunrise) : "Unavailable"}</b><span>Sunrise</span></div></div>
        <div class="fact">${ico("sunset")}<div><b class="num">${c.sunset ? fmtClock(c.sunset) : "Unavailable"}</b><span>Sunset</span></div></div>
        <div class="fact">${ico("sun-moon")}<div><b class="num">${fmtDuration(c.daylight_hours)}</b><span>Daylight</span></div></div>
      </div>
      <div class="hero-sources">${badge}<span>Observed ${esc(fmtClock(c.time))} local time. Source: ${esc(srcText)}.</span></div>
    </div>
    <div class="hero-art" aria-hidden="true">${ico(w.icon, "big-icon")}</div>`);
}

function tile(icon, label, value, unit, note) {
  const ok = value !== null && value !== undefined && value !== "—";
  return `<div class="tile ${ok ? "" : "unavailable"}"><div class="t-label">${ico(icon)}${esc(label)}</div>
    <div class="t-value num">${ok ? esc(value) : "Unavailable"}${ok && unit ? `<small>${esc(unit)}</small>` : ""}</div>${note ? `<div class="t-note">${note}</div>` : ""}</div>`;
}
function renderTiles(d) {
  const c = d.current, vis = fmtVisibility(c.visibility_m);
  const arrow = isNum(c.wind_direction_deg) ? `<i data-lucide="arrow-up" class="icon wind-arrow" style="transform:rotate(${c.wind_direction_deg + 180}deg)"></i> from ${esc(c.wind_direction_compass || "")} (${Math.round(c.wind_direction_deg)}°)` : "";
  setHtml($("#tiles"), [
    tile("droplets", "Humidity", isNum(c.humidity_pct) ? Math.round(c.humidity_pct) : null, "%", ""),
    tile("gauge", "Pressure", isNum(c.pressure_hpa) ? fmtPressure(c.pressure_hpa) : null, pressureUnit(), "Sea level"),
    tile("wind", "Wind", isNum(c.wind_speed_kmh) ? fmtWind(c.wind_speed_kmh) : null, windUnit(), arrow),
    tile("wind", "Wind gusts", isNum(c.wind_gusts_kmh) ? fmtWind(c.wind_gusts_kmh) : null, windUnit(), ""),
    tile("cloud", "Cloud cover", isNum(c.cloud_cover_pct) ? Math.round(c.cloud_cover_pct) : null, "%", ""),
    tile("cloud-rain", "Precipitation", isNum(c.precipitation_mm) ? fmtPrecip(c.precipitation_mm) : null, precipUnit(), "Current hour"),
    tile("eye", "Visibility", isNum(c.visibility_m) ? vis.value : null, vis.unit, ""),
    tile("thermometer", "Dew point", isNum(c.dew_point_c) ? fmtTemp(c.dew_point_c, 0).replace("°", "") : null, tempUnit(), ""),
    tile("sun", "UV index", isNum(c.uv_index) ? c.uv_index.toFixed(1) : null, "", isNum(c.uv_index) ? UV(c.uv_index) : ""),
  ].join(""));
}

/* ---------- forecast panels ---------- */
function renderHourly(fc) {
  const rows = fc.hourly.slice(0, 25), p = palette();
  if (!rows.length) { return hourlyBox.empty("clock", "No hourly data", "The provider returned no hourly values for this place."); }
  const labels = rows.map((r) => fmtHour(r.time));
  makeChart(hourlyBox.canvas(), {
    type: "bar",
    data: { labels, datasets: [
      { ...lineDataset(`Temperature (${tempUnit()})`, rows.map((r) => (isNum(r.temperature_c) ? +toTemp(r.temperature_c).toFixed(1) : null)), p.provider, { fill: true, yAxisID: "y" }), type: "line" },
      { label: "Rain probability (%)", data: rows.map((r) => r.precipitation_probability_pct), backgroundColor: alpha(p.provider, 0.28), borderRadius: 4, yAxisID: "y2", barPercentage: 0.7 },
    ] },
    options: { scales: { x: { ticks: { maxTicksLimit: 9, autoSkip: true } }, y: axis(`Temperature (${tempUnit()})`, { position: "left" }), y2: { position: "right", min: 0, max: 100, grid: { display: false }, title: { display: true, text: "Rain probability (%)" } } },
      plugins: { legend: { display: false } } },
  });
  $("#legend-hourly").innerHTML = `<span><i style="background:${p.provider}"></i>Temperature, external provider forecast</span><span><i style="background:${alpha(p.provider, 0.5)}"></i>Chance of rain</span>`;
}

function renderDaily(fc) {
  const days = fc.daily; if (!days.length) return setHtml($("#daily-list"), emptyState("calendar-days", "No daily data", ""));
  const mins = days.map((d) => d.temp_min_c).filter(isNum), maxs = days.map((d) => d.temp_max_c).filter(isNum);
  const lo = Math.min(...mins), hi = Math.max(...maxs), span = Math.max(1, hi - lo);
  setHtml($("#daily-list"), days.map((d, i) => {
    const left = isNum(d.temp_min_c) ? ((d.temp_min_c - lo) / span) * 100 : 0, width = isNum(d.temp_min_c) && isNum(d.temp_max_c) ? ((d.temp_max_c - d.temp_min_c) / span) * 100 : 0;
    const name = i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmtWeekday(d.date);
    return `<div class="day-row"><div class="d-name">${name}<small>${esc(d.weather.description)}</small></div>${ico(d.weather.icon)}
      <div class="range-wrap"><span class="lo num">${fmtTemp(d.temp_min_c)}</span><div class="range"><i style="left:${left}%;width:${Math.max(width, 4)}%"></i></div><span class="num">${fmtTemp(d.temp_max_c)}</span></div>
      <div class="d-rain num">${isNum(d.precipitation_probability_max_pct) ? `${ico("droplet")}${Math.round(d.precipitation_probability_max_pct)}%` : ""}</div></div>`;
  }).join(""));
}

/* ---------- ML card ---------- */
async function loadML(loc, ctx, curPromise = null) {
  const el = $("#ml-card"); setHtml(el, skeleton.block(190));
  try {
    const sup = await api("/api/predict/support", { params: { lat: loc.lat, lon: loc.lon }, signal: ctx.signal });
    last.support = sup;
    if (!sup.ml_enabled) return setHtml(el, emptyState("brain-circuit", "ML forecasting is switched off", "This server has ML forecasting disabled. The live weather features keep working."));
    if (!sup.supported) {
      const trained = await api("/api/cities/supported", { signal: ctx.signal });
      const names = trained.cities.filter((c) => c.ml_trained).map((c) => c.name);
      const notTrained = sup.code === "model_not_trained";
      return setHtml(el, `${emptyState(notTrained ? "flask-conical" : "map-pin", notTrained ? "ML model not trained" : "ML forecast not available here",
        notTrained ? "No trained model files were found for this city. Train them locally with scripts/train_models.py and deploy the artifacts folder." : "SkyCast's ML models are trained for specific cities and are not used anywhere else. Live weather and the provider forecast still work for this place.")}
        ${names.length ? `<p class="small muted" style="text-align:center">ML forecasts are available for: ${esc(names.join(", "))}.</p>` : ""}`);
    }
    const res = await api("/api/predict", { method: "POST", signal: ctx.signal, body: { latitude: loc.lat, longitude: loc.lon, models: ["random_forest"], track: false } });
    last.ml = res; renderML(res);
  } catch (err) {
    const curOk = last.current || (curPromise ? await curPromise.catch(() => null) : null);
    if (err && err.code === "upstream_quota_exceeded" && curOk) {
      setHtml(el, `<div class="state">${ico("triangle-alert")}<h3>Live ML inputs rate limited</h3>
        <p>Live ML temperature predictions need Open-Meteo's 168 h hourly history, whose free quota is temporarily paused on this host. Live weather continues above via fallback/cache; <a href="/performance">saved model benchmarks</a> remain available.</p>
        <button class="btn small" type="button" data-action="retry-ml">Try again</button></div>`);
      $('[data-action="retry-ml"]', el)?.addEventListener("click", () => loadML(loc, ctx), { once: true });
      return;
    }
    showError(el, err, () => loadML(loc, ctx));
  }
}
function renderML(res) {
  const el = $("#ml-card");
  const curName = (state.location?.name || "").trim();
  const separateNote = curName && curName.toLowerCase() !== res.city.name.toLowerCase()
    ? `Weather location: <b>${esc(curName)}</b> · Matched ML city: <b>${esc(res.city.name)}</b> (within 25 km coverage). `
    : "";
  setHtml(el, `<div class="ml-grid">${res.predictions.map((p) => predCard(p, { compact: true })).join("")}</div>
    <p class="small muted" style="margin-top:14px">${separateNote}Random Forest trained offline on ERA5 reanalysis for ${esc(res.city.name)} (${esc(res.predictions[0].model_version)}). Issued from the ${esc(fmtClock(res.issued_from.input_time_local))} local reading of ${fmtTempUnit(res.issued_from.temperature_c, 1)}.
    Typical error is the measured MAE on held-out test data, not a guarantee. <a href="/lab">Open the ML Prediction Lab</a>.</p>`);
}

/* ---------- insights, air quality, performance ---------- */
async function loadInsights(loc, ctx) {
  const el = $("#insights-card"); setHtml(el, skeleton.lines(5));
  try {
    const d = await api("/api/insights", { params: { lat: loc.lat, lon: loc.lon, refresh: ctx.force || undefined, tz: loc.timezone || undefined }, signal: ctx.signal });
    setHtml(el, d.insights.length ? `<div class="insights">${d.insights.slice(0, 6).map((i) => `<div class="insight ${i.severity}" data-cat="${esc(i.category)}">${ico(i.icon)}<p>${esc(i.text)}</p></div>`).join("")}</div>
      <p class="xs faint" style="margin-top:12px">${esc(d.disclaimer)}</p>` : emptyState("sparkles", "Nothing notable right now", "Conditions look unremarkable. Insights appear when the data shows something worth mentioning."));
  } catch (err) { showError(el, err, () => loadInsights(loc, ctx)); }
}
async function loadAir(loc, ctx) {
  const el = $("#aq-card"); setHtml(el, skeleton.lines(4));
  try {
    const d = await api("/api/air-quality", { params: { lat: loc.lat, lon: loc.lon, refresh: ctx.force || undefined }, signal: ctx.signal });
    if (!d.available) return setHtml(el, emptyState("waves", "Air quality unavailable", "The data provider has no air quality estimate for this location."));
    const pos = Math.min(100, (d.us_aqi / 500) * 100), pm = d.pollutants.find((p) => p.key === "pm2_5");
    setHtml(el, `<div class="aqi-gauge"><div class="aqi-num num">${Math.round(d.us_aqi)}</div><div><div style="font-weight:600"><span class="vs-dot" style="background:${esc(d.color)}"></span> ${esc(d.category)}</div><div class="small muted">US AQI</div></div></div>
      <div class="aqi-bar" aria-hidden="true"><i style="left:${pos}%"></i></div>
      <p class="small muted" style="margin-top:14px">${esc(d.guidance)}</p>
      ${pm && isNum(pm.value) ? `<p class="small" style="margin-top:8px">PM2.5: <b class="num">${pm.value.toFixed(1)}</b> µg/m³</p>` : ""}
      <p class="xs faint" style="margin-top:8px">Model estimate from CAMS via Open-Meteo, not a ground-station reading.</p>`);
  } catch (err) { showError(el, err, () => loadAir(loc, ctx)); }
}
async function loadPerf(ctx) {
  const el = $("#perf-card"); setHtml(el, skeleton.lines(5));
  try {
    const d = await api("/api/models/metrics", { signal: ctx.signal });
    if (!d.trained) return setHtml(el, emptyState("flask-conical", "ML model not trained", d.message || "Train models locally and deploy the artifacts folder to see measured results here."));
    const slug = last.support?.city?.slug, rows = d.rows.filter((r) => r.model === "random_forest" && (slug ? r.city === slug : true));
    const hs = slug ? rows : rows.filter((r) => r.horizon_h === 6);
    const body = hs.sort((a, b) => a.city.localeCompare(b.city) || a.horizon_h - b.horizon_h).map((r) => `<tr><td class="left">${slug ? `${r.horizon_h} h` : esc(r.city)}</td><td>${fmtDelta(r.mae, 2)}</td><td>${fmtDelta(r.persistence_mae, 2)}</td><td class="${r.skill_vs_persistence_pct >= 0 ? "pos" : "neg"}">${r.skill_vs_persistence_pct === null ? "n/a" : `${r.skill_vs_persistence_pct > 0 ? "+" : ""}${r.skill_vs_persistence_pct.toFixed(0)}%`}</td></tr>`).join("");
    setHtml(el, `<p class="small muted" style="margin-bottom:10px">${slug ? "Random Forest on held-out test data" : "Random Forest, 6-hour horizon, all trained cities"}. Lower error is better.</p>
      <div class="table-wrap"><table class="data"><thead><tr><th class="left">${slug ? "Horizon" : "City"}</th><th>MAE</th><th>Persistence</th><th>Skill</th></tr></thead><tbody>${body}</tbody></table></div>
      <p class="xs faint" style="margin-top:10px">Skill is the MAE reduction versus assuming the temperature stays unchanged. Measured on a chronological test split.</p>`);
  } catch (err) { showError(el, err, () => loadPerf(ctx)); }
}

/* ---------- map preview ---------- */
function renderMap(loc) {
  const box = $("#map-preview"); if (!window.L) return setHtml(box, emptyState("map", "Map unavailable", "The map library didn't load."));
  if (mapState) { mapState.remove(); mapState = null; mapPin = null; }
  const map = createMap(box, { lat: loc.lat, lon: loc.lon, zoom: 9, scroll: false });
  const t = last.current?.current?.temperature_c;
  mapPin = window.L.marker([loc.lat, loc.lon], { icon: pinIcon(isNum(t) ? fmtTemp(t) : "•", loc.source === "geo" ? "here" : "selected"), keyboard: false }).addTo(map);
  mapState = map; setTimeout(() => map.invalidateSize(), 200);
}
function refreshMapPin() {
  if (!mapPin) return;
  const t = last.current?.current?.temperature_c;
  mapPin.setIcon(pinIcon(isNum(t) ? fmtTemp(t) : "•", state.location?.source === "geo" ? "here" : "selected"));
}

/* ---------- orchestration ---------- */
await boot(async (loc, ctx) => {
  last = {};
  for (const id of ["#tiles"]) setHtml($(id), skeleton.tiles(9));
  setHtml($("#hero"), `<div style="grid-column:1/-1">${skeleton.lines(4)}${skeleton.block(110)}</div>`);
  setHtml($("#daily-list"), skeleton.lines(7));
  const params = { lat: loc.lat, lon: loc.lon, refresh: ctx.force || undefined, tz: loc.timezone || undefined };
  const cur = api("/api/weather/current", { params, signal: ctx.signal });
  const fc = api("/api/weather/forecast", { params: { ...params, hours: 48 }, signal: ctx.signal });
  const mlDone = loadML(loc, ctx, cur);
  loadAir(loc, ctx);
  const [c, f] = await Promise.allSettled([cur, fc]);
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  if (c.status === "fulfilled") { last.current = c.value; ctx.report({ meta: c.value.meta, location: c.value.location, scene: c.value.scene, weather: c.value.current }); renderHero(c.value); renderTiles(c.value); }
  else { showError($("#hero"), c.reason, () => ctx.retry?.()); showError($("#tiles"), c.reason); }
  if (f.status === "fulfilled") { last.forecast = f.value; ctx.report({ location: f.value.location }); renderHourly(f.value); renderDaily(f.value); }
  else { if (!isAbort(f.reason)) { showError($("#daily-list"), f.reason); hourlyBox.fail(f.reason, () => ctx.retry?.()); } }
  renderMap(loc);
  await mlDone;
  if (ctx.isCurrent && !ctx.isCurrent()) return;
  if (c.status === "fulfilled" || f.status === "fulfilled") loadInsights(loc, ctx);
  else if (!isAbort(c.reason)) showError($("#insights-card"), c.reason);
  await loadPerf(ctx);
}, { providesScene: true });

on("units", () => { if (last.current) { renderHero(last.current); renderTiles(last.current); refreshMapPin(); } if (last.forecast) { renderHourly(last.forecast); renderDaily(last.forecast); } if (last.ml) renderML(last.ml); });
icons();
