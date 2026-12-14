import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, state } from "../core/store.js";
import { esc, fmtClock, fmtDelta, fmtPrecip, fmtTemp, fmtTempUnit, fmtWind, isNum, modelLabel, precipUnit, tempUnit, toTemp, windUnit } from "../core/format.js";
import { $, banner, ico, icons, setBusy, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { alpha, axis, destroyChart, makeChart, palette } from "../core/charts.js";
import { attachSearch } from "../core/search.js";
import { MODEL_ORDER } from "../core/evalview.js";

const MAX = 4;
let picked = [], configured = [], last = null, seq = 0, cities = [];
const sameSpot = (a, b) => Math.abs(a.lat - b.lat) < 0.05 && Math.abs(a.lon - b.lon) < 0.05;
const label = (c) => [c.name, c.admin1 && c.admin1 !== c.name ? c.admin1 : null].filter(Boolean).join(", ");

/* ---------- selection ---------- */
function renderChips() {
  $("#cmp-count").textContent = `${picked.length} of ${MAX} cities chosen${picked.length < 2 ? ", add at least 2" : ""}`;
  setHtml($("#cmp-chips"), picked.length ? picked.map((c, i) => `<span class="chip">${esc(label(c))}<button type="button" data-remove="${i}" aria-label="Remove ${esc(c.name)}"><i data-lucide="x" class="icon"></i></button></span>`).join("")
    : `<span class="small muted">No cities chosen yet. Search above or pick a quick add.</span>`);
  setHtml($("#cmp-quick"), `<span class="xs faint">Quick add:</span>${configured.map((c) => `<button type="button" class="chip" data-add="${esc(c.slug)}" ${picked.length >= MAX || picked.some((p) => sameSpot(p, { lat: c.latitude, lon: c.longitude })) ? "disabled" : ""}>${esc(c.name)}</button>`).join("")}`);
  $("#cmp-run").disabled = picked.length < 2;
}
function addCity(c) {
  if (picked.length >= MAX) { toast(`You can compare up to ${MAX} cities. Remove one first.`, "warn", 4000); return; }
  if (picked.some((p) => sameSpot(p, c))) { toast(`${c.name} is already in the list.`, "info", 3000); return; }
  picked.push({ name: c.name, admin1: c.admin1 || "", country: c.country || "", lat: c.lat, lon: c.lon }); renderChips();
}
$("#cmp-chips").addEventListener("click", (e) => { const b = e.target.closest("[data-remove]"); if (b) { picked.splice(Number(b.dataset.remove), 1); renderChips(); } });
$("#cmp-quick").addEventListener("click", (e) => { const b = e.target.closest("[data-add]"); if (!b) return; const c = configured.find((x) => x.slug === b.dataset.add); if (c) addCity({ name: c.name, admin1: c.state, country: c.country, lat: c.latitude, lon: c.longitude }); });
attachSearch({ input: $("#cmp-search"), list: $("#cmp-suggest"), clear: null, onSelect: addCity });

/* ---------- results ---------- */
const ROWS = [
  ["Local time", (c) => esc(fmtClock(c.local_time))],
  ["Conditions", (c) => `${ico(c.weather.icon)} ${esc(c.weather.description)}`],
  ["Temperature now", (c) => `<b class="num">${fmtTempUnit(c.temperature_c, 1)}</b>`],
  ["Feels like", (c) => fmtTempUnit(c.feels_like_c, 1)],
  ["Today's high and low", (c) => `${fmtTemp(c.temp_max_c)} / ${fmtTemp(c.temp_min_c)}`],
  ["Humidity", (c) => (isNum(c.humidity_pct) ? `${Math.round(c.humidity_pct)}%` : "—")],
  ["Wind", (c) => (isNum(c.wind_speed_kmh) ? `${fmtWind(c.wind_speed_kmh)} ${esc(windUnit())}` : "—")],
  ["Rain this hour", (c) => (isNum(c.precipitation_mm) ? `${fmtPrecip(c.precipitation_mm)} ${esc(precipUnit())}` : "—")],
  ["Chance of rain today", (c) => (isNum(c.precipitation_probability_max_pct) ? `${Math.round(c.precipitation_probability_max_pct)}%` : "—")],
  ["Air quality (US AQI)", (c) => (c.aqi && isNum(c.aqi.us_aqi) ? `<span class="vs-dot" style="background:${esc(c.aqi.color)}"></span> <b class="num">${Math.round(c.aqi.us_aqi)}</b> <small class="faint">${esc(c.aqi.category)}</small>` : "Unavailable")],
];
function mlCell(c) {
  const m = c.ml; if (!m) return "—";
  if (!m.available) return `<span class="badge">Not available</span><br><small class="faint" style="white-space:normal">${esc(m.reason || "")}</small>`;
  return `<span class="badge ml">${esc(m.model)}</span><br><b class="num">${fmtTempUnit(m.predicted_temp_c, 1)}</b> <small class="faint">at ${esc(fmtClock(m.target_time_local))}</small><br><small class="faint">${fmtTemp(m.interval.lower_c, 1)} to ${fmtTemp(m.interval.upper_c, 1)}, typical error ±${fmtDelta(m.mae_c)}</small>`;
}

function render() {
  if (!last) return;
  const list = last.cities, p = palette();
  for (const cv of document.querySelectorAll("#cmp-results canvas")) destroyChart(cv);
  const temps = list.filter((c) => isNum(c.temperature_c)), hot = temps.length ? temps.reduce((a, b) => (b.temperature_c > a.temperature_c ? b : a)) : null, cold = temps.length ? temps.reduce((a, b) => (b.temperature_c < a.temperature_c ? b : a)) : null;
  const mlHead = list.find((c) => c.ml && c.ml.available), mlTitle = mlHead ? `${mlHead.ml.horizon_h === 1 ? "1 hour" : `${mlHead.ml.horizon_h} hours`} ahead` : `${$("#cmp-horizon").value} hours ahead`;
  const m = last.meta || {};
  const srcBadge = m.fallback ? `<span class="badge warn">MET Norway fallback</span>` : `<span class="badge provider">Open-Meteo</span>`;
  setHtml($("#cmp-results"), `<div class="stack">
    ${hot && cold && hot !== cold ? `<p class="small muted">Warmest right now: <b>${esc(hot.name)}</b> at ${fmtTempUnit(hot.temperature_c, 1)}. Coolest: <b>${esc(cold.name)}</b> at ${fmtTempUnit(cold.temperature_c, 1)}.</p>` : ""}
    <section class="glass" aria-labelledby="h-cmp-t"><div class="panel-head"><h2 id="h-cmp-t">Side by side</h2><div class="row">${srcBadge}<span class="sub">Each city in its own local time</span></div></div>
      <div class="table-wrap"><table class="data cmp-table"><caption class="visually-hidden">Weather comparison between the chosen cities</caption>
        <thead><tr><th class="left" scope="col"><span class="visually-hidden">Measure</span></th>${list.map((c) => `<th scope="col">${esc(c.name)}</th>`).join("")}</tr></thead><tbody>
        ${ROWS.map(([name, fn]) => `<tr><th scope="row">${esc(name)}</th>${list.map((c) => `<td>${fn(c)}</td>`).join("")}</tr>`).join("")}
        <tr class="row-best"><th scope="row">SkyCast ML forecast, ${esc(mlTitle)}</th>${list.map((c) => `<td>${mlCell(c)}</td>`).join("")}</tr></tbody></table></div>
      <p class="xs faint" style="margin-top:10px">${esc(last.note)} ML forecasts appear only for cities with trained models; other cities show live weather only.</p></section>
    <div class="grid"><section class="glass col-6" aria-labelledby="h-cmp-c1"><div class="panel-head"><h2 id="h-cmp-c1">Temperature</h2></div><div class="chart-box"><canvas id="cmp-chart-temp" role="img" aria-label="Current temperature, today's high and low for each city"></canvas></div></section>
      <section class="glass col-6" aria-labelledby="h-cmp-c2"><div class="panel-head"><h2 id="h-cmp-c2">Air quality</h2></div><div class="chart-box"><canvas id="cmp-chart-aqi" role="img" aria-label="US AQI for each city"></canvas></div></section></div></div>`);
  const names = list.map((c) => c.name);
  makeChart($("#cmp-chart-temp"), { type: "bar", data: { labels: names, datasets: [
    { label: "Now", data: list.map((c) => (isNum(c.temperature_c) ? +toTemp(c.temperature_c).toFixed(1) : null)), backgroundColor: alpha(p.provider, 0.85), borderRadius: 5 },
    { label: "Today's high", data: list.map((c) => (isNum(c.temp_max_c) ? +toTemp(c.temp_max_c).toFixed(1) : null)), backgroundColor: alpha(p.series[4], 0.6), borderRadius: 5 },
    { label: "Today's low", data: list.map((c) => (isNum(c.temp_min_c) ? +toTemp(c.temp_min_c).toFixed(1) : null)), backgroundColor: alpha(p.series[5], 0.6), borderRadius: 5 }] },
    options: { scales: { y: axis(`Temperature (${tempUnit()})`) } } });
  const aq = list.map((c) => (c.aqi && isNum(c.aqi.us_aqi) ? c.aqi.us_aqi : null));
  if (aq.every((v) => v === null)) setHtml($("#cmp-chart-aqi").parentElement, `<div class="state"><h3>Air quality unavailable</h3><p>The provider returned no air quality values for these cities.</p></div>`);
  else makeChart($("#cmp-chart-aqi"), { type: "bar", data: { labels: names, datasets: [{ label: "US AQI", data: aq, backgroundColor: list.map((c) => alpha(c.aqi ? c.aqi.color : "#888888", 0.85)), borderRadius: 5 }] }, options: { plugins: { legend: { display: false } }, scales: { y: axis("US AQI", { beginAtZero: true }) } } });
}

async function run() {
  if (picked.length < 2) { toast("Choose at least 2 cities to compare.", "warn"); return; }
  const mine = ++seq, btn = $("#cmp-run"); setBusy(btn, true); setHtml($("#cmp-results"), `<div class="glass">${skeleton.block(260)}</div>`);
  try {
    const res = await api("/api/compare", { method: "POST", timeoutMs: 40000, body: { cities: picked.map((c) => ({ name: c.name, latitude: c.lat, longitude: c.lon })), include_ml: true, ml_model: $("#cmp-model").value, ml_horizon: Number($("#cmp-horizon").value) } });
    if (mine !== seq) return;
    last = res; render();
  } catch (err) { if (!isAbort(err) && mine === seq) showError($("#cmp-results"), err, run); } finally { setBusy(btn, false); icons(btn); }
}
$("#cmp-run").addEventListener("click", run);
$("#cmp-model").addEventListener("change", () => picked.length >= 2 && run());
$("#cmp-horizon").addEventListener("change", () => picked.length >= 2 && run());

await boot(async () => {
  try {
    const d = await api("/api/cities/supported");
    configured = d.cities; cities = d.cities.filter((c) => c.ml_trained);
    const models = MODEL_ORDER.filter((m) => cities.some((c) => c.ml_models.includes(m))), horizons = [...new Set(cities.flatMap((c) => c.ml_horizons))].sort((a, b) => a - b);
    $("#cmp-model").innerHTML = (models.length ? models : ["random_forest"]).map((m) => `<option value="${m}" ${m === "random_forest" ? "selected" : ""}>${esc(modelLabel(m))}</option>`).join("");
    $("#cmp-horizon").innerHTML = (horizons.length ? horizons : [6]).map((h) => `<option value="${h}" ${h === 6 ? "selected" : ""}>${h} h</option>`).join("");
    if (!cities.length) { $("#cmp-model").disabled = true; $("#cmp-horizon").disabled = true; $("#cmp-quick").insertAdjacentHTML("afterend", banner("info", "<b>ML model not trained.</b> The comparison shows live weather only until models are trained.")); }
    const here = state.location; if (here) addCity({ name: here.name, admin1: here.admin1, country: here.country, lat: here.lat, lon: here.lon });
    for (const c of configured) { if (picked.length >= 3) break; if (!picked.some((p) => sameSpot(p, { lat: c.latitude, lon: c.longitude }))) addCity({ name: c.name, admin1: c.state, country: c.country, lat: c.latitude, lon: c.longitude }); }
    renderChips(); await run();
  } catch (err) { if (!isAbort(err)) { renderChips(); showError($("#cmp-results"), err, () => location.reload()); } }
}, { needsLocation: false });
on("units", () => render());
on("theme", () => render());
icons();
