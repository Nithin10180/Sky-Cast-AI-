import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on } from "../core/store.js";
import { esc, fmtClock, fmtHour, fmtPrecip, fmtPressure, fmtTemp, fmtWeekday, fmtWind, isNum, precipUnit, pressureUnit, tempUnit, toPrecip, toPressure, toTemp, toWind, windUnit } from "../core/format.js";
import { $, emptyState, ico, icons, segmented, setHtml, showError, skeleton } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";

let data = null, hours = 24, metric = "temperature";
const mainBox = chartBox("#chart-main");
const val = (v, f) => (isNum(v) ? +f(v).toFixed(2) : null);

const label = (r, i) => (i === 0 || r.time.slice(11, 13) === "00" ? `${fmtWeekday(r.time)} ${fmtHour(r.time)}` : fmtHour(r.time));

function metricConfig(rows, p) {
  const labels = rows.map(label);
  const pick = (k, f = (v) => v) => rows.map((r) => val(r[k], f));
  switch (metric) {
    case "humidity": return { labels, y: axis("Relative humidity (%)", { min: 0, max: 100 }), sets: [lineDataset("Humidity (%)", pick("humidity_pct"), p.provider, { fill: true })] };
    case "rain": return { labels, y: axis("Chance of rain (%)", { min: 0, max: 100 }), y2: axis(`Rain (${precipUnit()})`, { position: "right", min: 0, grid: { display: false } }),
      sets: [{ type: "bar", label: "Chance of rain (%)", data: pick("precipitation_probability_pct"), backgroundColor: alpha(p.provider, 0.35), borderRadius: 4, yAxisID: "y", order: 2 },
        { ...lineDataset(`Rain (${precipUnit()})`, pick("precipitation_mm", toPrecip), p.series[5], { yAxisID: "y2", stepped: true, borderWidth: 2 }), order: 1 }] };
    case "wind": return { labels, y: axis(`Wind (${windUnit()})`, { min: 0 }), sets: [lineDataset(`Wind speed (${windUnit()})`, pick("wind_speed_kmh", toWind), p.provider, { fill: true }), lineDataset(`Gusts (${windUnit()})`, pick("wind_gusts_kmh", toWind), p.series[5], { borderDash: [5, 4], backgroundColor: "transparent" })] };
    case "pressure": return { labels, y: axis(`Pressure (${pressureUnit()})`), sets: [lineDataset(`Sea-level pressure (${pressureUnit()})`, pick("pressure_hpa", toPressure), p.provider, { fill: false })] };
    default: return { labels, y: axis(`Temperature (${tempUnit()})`), sets: [lineDataset(`Temperature (${tempUnit()})`, pick("temperature_c", toTemp), p.provider, { fill: true }), lineDataset(`Feels like (${tempUnit()})`, pick("feels_like_c", toTemp), p.series[5], { borderDash: [5, 4], backgroundColor: "transparent" })] };
  }
}

function renderChart() {
  const rows = data.hourly.slice(0, hours), p = palette();
  const cfg = metricConfig(rows, p);
  const scales = { x: { ticks: { maxTicksLimit: hours > 24 ? 10 : 9, autoSkip: true } }, y: cfg.y };
  if (cfg.y2) scales.y2 = cfg.y2;
  makeChart(mainBox.canvas(), { type: cfg.sets.some((s) => s.type === "bar") ? "bar" : "line", data: { labels: cfg.labels, datasets: cfg.sets }, options: { scales, plugins: { legend: { display: cfg.sets.length > 1 } } } });
}

function renderStrip() {
  const rows = data.hourly.slice(0, hours);
  setHtml($("#hour-strip"), rows.map((r, i) => `<div class="hour-cell ${i === 0 ? "now" : ""}"><span class="h-time">${i === 0 ? "Now" : esc(label(r, i))}</span>${ico(r.weather.icon)}<span class="h-temp num">${fmtTemp(r.temperature_c)}</span><span class="h-rain num">${isNum(r.precipitation_probability_pct) && r.precipitation_probability_pct >= 5 ? `${Math.round(r.precipitation_probability_pct)}%` : ""}</span></div>`).join(""));
}

function renderTable() {
  const rows = data.hourly.slice(0, hours), c = (v, d = 0) => (isNum(v) ? v.toFixed(d) : "—");
  setHtml($("#hour-table"), `<div class="table-wrap tall-scroll"><table class="data"><caption class="visually-hidden">Hourly forecast details</caption><thead><tr>
    <th class="left" scope="col">Time</th><th class="left" scope="col">Sky</th><th scope="col">Temp (${esc(tempUnit())})</th><th scope="col">Feels (${esc(tempUnit())})</th><th scope="col">Humidity (%)</th><th scope="col">Rain chance (%)</th><th scope="col">Rain (${esc(precipUnit())})</th>
    <th scope="col">Wind (${esc(windUnit())})</th><th scope="col">Gusts (${esc(windUnit())})</th><th scope="col">Pressure (${esc(pressureUnit())})</th><th scope="col">Cloud (%)</th><th scope="col">UV</th></tr></thead><tbody>
    ${rows.map((r, i) => `<tr><td class="left">${esc(fmtWeekday(r.time))} ${esc(fmtClock(r.time))}</td><td class="left">${ico(r.weather.icon)} ${esc(r.weather.description)}</td>
      <td>${c(toTemp(r.temperature_c))}</td><td>${c(toTemp(r.feels_like_c))}</td><td>${c(r.humidity_pct)}</td><td>${c(r.precipitation_probability_pct)}</td><td>${fmtPrecip(r.precipitation_mm)}</td>
      <td>${fmtWind(r.wind_speed_kmh)}</td><td>${fmtWind(r.wind_gusts_kmh)}</td><td>${fmtPressure(r.pressure_hpa)}</td><td>${c(r.cloud_cover_pct)}</td><td>${c(r.uv_index, 1)}</td></tr>`).join("")}</tbody></table></div>`);
}

function renderAll() {
  if (!data) return;
  if (!data.hourly.length) { mainBox.empty("clock", "No hourly data", "The provider returned no hourly values for this place."); return; }
  renderChart(); renderStrip(); renderTable();
}

segmented($("#range-seg"), (v) => { hours = Number(v); renderAll(); });
segmented($("#metric-seg"), (v) => { metric = v; if (data) renderChart(); });

await boot(async (loc, ctx) => {
  setHtml($("#hour-strip"), skeleton.lines(2)); setHtml($("#hour-table"), skeleton.lines(6));
  try {
    const d = await api("/api/weather/forecast", { params: { lat: loc.lat, lon: loc.lon, hours: 48, refresh: ctx.force || undefined, tz: loc.timezone || undefined }, signal: ctx.signal });
    data = d; const h0 = d.hourly && d.hourly[0]; ctx.report({ meta: d.meta, location: d.location, scene: h0?.scene, weather: h0 });
    const fb = !!d.meta?.fallback;
    const sub = document.querySelector(".page-head p");
    if (sub) sub.textContent = fb ? "External weather-provider forecast via MET Norway (CC BY 4.0 fallback while Open-Meteo quota is paused), in the place's local time. Not ML output." : "External weather-provider forecast from Open-Meteo, in the place's local time. This is not output from the SkyCast ML models.";
    const bdg = document.querySelector(".page-head .badge");
    if (bdg) { bdg.className = `badge ${fb ? "warn" : "provider"}`; bdg.textContent = fb ? "Fallback provider" : "Provider forecast"; }
    renderAll();
  } catch (err) {
    if (isAbort(err)) return;
    mainBox.fail(err, ctx.retry); showError($("#hour-strip"), err); $("#hour-table").innerHTML = "";
  }
});
on("units", renderAll);
icons();
