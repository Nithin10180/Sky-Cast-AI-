import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on } from "../core/store.js";
import { esc, fmtClock, fmtDate, fmtDuration, fmtPrecip, fmtTemp, fmtWeekday, fmtWind, isNum, precipUnit, tempUnit, toPrecip, toTemp, toWind, windUnit } from "../core/format.js";
import { $, emptyState, ico, icons, segmented, setHtml, showError, skeleton } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";

let data = null, metric = "temperature";
const mainBox = chartBox("#chart-main");
const val = (v, f = (x) => x) => (isNum(v) ? +f(v).toFixed(2) : null);
const dayName = (d, i) => (i === 0 ? "Today" : i === 1 ? "Tomorrow" : fmtWeekday(d.date));

function renderChart() {
  const days = data.daily, p = palette(), labels = days.map((d, i) => `${dayName(d, i)} ${fmtDate(d.date)}`);
  const col = (k, f) => days.map((d) => val(d[k], f));
  let datasets, scales = { x: { ticks: { autoSkip: false, maxRotation: 0 } } }, type = "line";
  if (metric === "rain") {
    type = "bar";
    datasets = [{ type: "bar", label: `Rain total (${precipUnit()})`, data: col("precipitation_sum_mm", toPrecip), backgroundColor: alpha(p.series[5], 0.6), borderRadius: 5, yAxisID: "y" },
      { ...lineDataset("Highest chance of rain (%)", col("precipitation_probability_max_pct"), p.provider, { yAxisID: "y2" }), type: "line" }];
    scales.y = axis(`Rain (${precipUnit()})`, { min: 0 }); scales.y2 = axis("Chance of rain (%)", { position: "right", min: 0, max: 100, grid: { display: false } });
  } else if (metric === "wind") {
    datasets = [lineDataset(`Max wind (${windUnit()})`, col("wind_speed_max_kmh", toWind), p.provider, { fill: true }), lineDataset(`Max gusts (${windUnit()})`, col("wind_gusts_max_kmh", toWind), p.series[5], { borderDash: [5, 4], backgroundColor: "transparent" })];
    scales.y = axis(`Wind (${windUnit()})`, { min: 0 });
  } else if (metric === "uv") {
    type = "bar";
    datasets = [{ label: "Highest UV index", data: col("uv_index_max"), backgroundColor: alpha(p.provider, 0.6), borderRadius: 6 }];
    scales.y = axis("UV index", { min: 0 });
  } else {
    datasets = [lineDataset(`High (${tempUnit()})`, col("temp_max_c", toTemp), p.series[4], { borderWidth: 2.6, pointRadius: 3 }),
      lineDataset(`Low (${tempUnit()})`, col("temp_min_c", toTemp), p.provider, { borderWidth: 2.6, pointRadius: 3, fill: "-1", backgroundColor: alpha(p.provider, 0.12) })];
    scales.y = axis(`Temperature (${tempUnit()})`);
  }
  makeChart(mainBox.canvas(), { type, data: { labels, datasets }, options: { scales, plugins: { legend: { display: datasets.length > 1 } } } });
}

function renderTable() {
  const c = (v, d = 0) => (isNum(v) ? v.toFixed(d) : "—");
  setHtml($("#day-table"), `<div class="table-wrap"><table class="data"><caption class="visually-hidden">Daily forecast details</caption><thead><tr>
    <th class="left" scope="col">Day</th><th class="left" scope="col">Sky</th><th scope="col">High (${esc(tempUnit())})</th><th scope="col">Low (${esc(tempUnit())})</th><th scope="col">Rain chance (%)</th><th scope="col">Rain (${esc(precipUnit())})</th>
    <th scope="col">Wind (${esc(windUnit())})</th><th scope="col">Gusts (${esc(windUnit())})</th><th scope="col">UV</th><th scope="col">Sunrise</th><th scope="col">Sunset</th><th scope="col">Daylight</th></tr></thead><tbody>
    ${data.daily.map((d, i) => `<tr><th class="left" scope="row">${esc(dayName(d, i))}<br><small class="faint">${esc(fmtDate(d.date))}</small></th><td class="left">${ico(d.weather.icon)} ${esc(d.weather.description)}</td>
      <td>${c(toTemp(d.temp_max_c))}</td><td>${c(toTemp(d.temp_min_c))}</td><td>${c(d.precipitation_probability_max_pct)}</td><td>${fmtPrecip(d.precipitation_sum_mm)}</td>
      <td>${fmtWind(d.wind_speed_max_kmh)}</td><td>${fmtWind(d.wind_gusts_max_kmh)}</td><td>${c(d.uv_index_max, 1)}</td>
      <td>${d.sunrise ? esc(fmtClock(d.sunrise)) : "—"}</td><td>${d.sunset ? esc(fmtClock(d.sunset)) : "—"}</td><td>${esc(fmtDuration(d.daylight_hours))}</td></tr>`).join("")}</tbody></table></div>`);
}

function renderAll() {
  if (!data) return;
  if (!data.daily.length) { mainBox.empty("calendar-days", "No daily data", "The provider returned no daily values for this place."); return; }
  renderChart(); renderTable();
}

segmented($("#metric-seg"), (v) => { metric = v; if (data) renderChart(); });

await boot(async (loc, ctx) => {
  setHtml($("#day-table"), skeleton.lines(7));
  try {
    const d = await api("/api/weather/forecast", { params: { lat: loc.lat, lon: loc.lon, hours: 24, refresh: ctx.force || undefined, tz: loc.timezone || undefined }, signal: ctx.signal });
    data = d; const h0 = d.hourly && d.hourly[0]; ctx.report({ meta: d.meta, location: d.location, scene: h0?.scene, weather: h0 });
    const fb = !!d.meta?.fallback;
    const sub = document.querySelector(".page-head p");
    if (sub) sub.textContent = fb ? "External weather-provider forecast via MET Norway (CC BY 4.0 fallback while Open-Meteo quota is paused), in the place's local time. Not ML output." : "External weather-provider forecast from Open-Meteo, in the place's local time. This is not output from the SkyCast ML models.";
    const bdg = document.querySelector(".page-head .badge");
    if (bdg) { bdg.className = `badge ${fb ? "warn" : "provider"}`; bdg.textContent = fb ? "Fallback provider" : "Provider forecast"; }
    renderAll();
  } catch (err) {
    if (isAbort(err)) return;
    mainBox.fail(err, ctx.retry); $("#day-table").innerHTML = "";
  }
});
on("units", renderAll);
icons();
