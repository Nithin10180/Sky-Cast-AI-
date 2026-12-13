import { api, apiUrl, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, state } from "../core/store.js";
import { addDays, esc, fmtDate, fmtNum, isNum, isoDate, precipUnit, pressureUnit, tempUnit, toPrecip, toPressure, toTemp, toWind, windUnit } from "../core/format.js";
import { $, $$, banner, download, emptyState, icons, segmented, setBusy, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";

const trend = chartBox("#an-chart"), season = chartBox("#an-season"), dist = chartBox("#an-dist");
let cfg = null, data = null, param = "temperature_2m", kind = "line", agg = "daily", runSeq = 0, loadAbort = null;

/* conversion + unit label for each API parameter (the API is always metric) */
const PARAMS = {
  temperature_2m: { conv: toTemp, unit: () => tempUnit() },
  relative_humidity_2m: { conv: (v) => v, unit: () => "%" },
  precipitation: { conv: toPrecip, unit: () => precipUnit() },
  wind_speed_10m: { conv: toWind, unit: () => windUnit() },
  pressure_msl: { conv: toPressure, unit: () => pressureUnit() },
  cloud_cover: { conv: (v) => v, unit: () => "%" },
};
const SHORT = { temperature_2m: "Temp", relative_humidity_2m: "Humidity", precipitation: "Rain", wind_speed_10m: "Wind", pressure_msl: "Pressure", cloud_cover: "Cloud" };
const round = (v, d = 2) => (isNum(v) ? +v.toFixed(d) : null);

/* ---------- date controls ---------- */
const maxEnd = () => isoDate(addDays(new Date(), -(cfg ? cfg.limits.archive_delay_days : 6)));
function setRange(days) { const end = maxEnd(); $("#an-end").value = end; $("#an-start").value = isoDate(addDays(new Date(`${end}T00:00:00Z`), -(days - 1))); }
function readRange() {
  const start = $("#an-start").value, end = $("#an-end").value;
  if (!start || !end) return { error: "Choose a start and end date." };
  if (start > end) return { error: "The start date must be on or before the end date." };
  if (end > maxEnd()) return { error: `Reanalysis data is published about ${cfg.limits.archive_delay_days} days late. The latest available end date is ${maxEnd()}.` };
  if (start < cfg.limits.analytics_earliest_date) return { error: `The earliest available date is ${cfg.limits.analytics_earliest_date}.` };
  const days = Math.round((Date.parse(end) - Date.parse(start)) / 86400000) + 1;
  if (days > cfg.limits.analytics_max_days) return { error: `Choose at most ${cfg.limits.analytics_max_days} days at a time. This range is ${days} days.` };
  return { start, end, days };
}
function initControls() {
  const sel = $("#an-param");
  sel.innerHTML = Object.entries(data ? data.params : defaultParams()).map(([k, v]) => `<option value="${esc(k)}" ${k === param ? "selected" : ""}>${esc(v.label)}</option>`).join("");
  $("#an-end").max = maxEnd(); $("#an-start").max = maxEnd(); $("#an-start").min = cfg.limits.analytics_earliest_date; $("#an-end").min = cfg.limits.analytics_earliest_date;
  $("#an-hint").textContent = `Reanalysis is published about ${cfg.limits.archive_delay_days} days after the fact, so the latest date is ${maxEnd()}. Pick up to ${cfg.limits.analytics_max_days} days. Timestamps are UTC.`;
}
const defaultParams = () => ({ temperature_2m: { label: "Temperature" }, relative_humidity_2m: { label: "Relative humidity" }, precipitation: { label: "Precipitation" }, wind_speed_10m: { label: "Wind speed" }, pressure_msl: { label: "Sea-level pressure" }, cloud_cover: { label: "Cloud cover" } });

/* ---------- rendering ---------- */
const kpi = (label, value, note = "") => `<div class="kpi"><div class="k-label">${esc(label)}</div><div class="k-value num">${value}</div>${note ? `<div class="k-note">${note}</div>` : ""}</div>`;

function renderSummary() {
  const s = data.summary, t = (v) => (isNum(v) ? `${toTemp(v).toFixed(1)}<small style="font-size:.5em">${esc(tempUnit())}</small>` : "—");
  setHtml($("#an-summary"), `<div class="kpis">
    ${kpi("Average temperature", t(s.mean_temperature_c), `${s.days} days, ${s.hours.toLocaleString()} hours`)}
    ${kpi("Hottest hour", t(s.max_temperature_c), s.max_temperature_time_utc ? `${esc(fmtDate(s.max_temperature_time_utc))} (UTC)` : "")}
    ${kpi("Coolest hour", t(s.min_temperature_c), s.min_temperature_time_utc ? `${esc(fmtDate(s.min_temperature_time_utc))} (UTC)` : "")}
    ${kpi("Total rainfall", isNum(s.total_precipitation_mm) ? `${toPrecip(s.total_precipitation_mm).toFixed(state.units.precip === "in" ? 2 : 0)}<small style="font-size:.5em">${esc(precipUnit())}</small>` : "—", `${s.rainy_days} rainy day${s.rainy_days === 1 ? "" : "s"}`)}
    ${kpi("Wettest day", s.wettest_day && s.wettest_day.precipitation_mm > 0 ? esc(fmtDate(s.wettest_day.date)) : "None", s.wettest_day && s.wettest_day.precipitation_mm > 0 ? `${toPrecip(s.wettest_day.precipitation_mm).toFixed(1)} ${esc(precipUnit())}` : "No rain in this range")}
    ${kpi("Average humidity", isNum(s.mean_humidity_pct) ? `${s.mean_humidity_pct.toFixed(0)}%` : "—")}
    ${kpi("Average wind", isNum(s.mean_wind_kmh) ? `${toWind(s.mean_wind_kmh).toFixed(1)}<small style="font-size:.5em"> ${esc(windUnit())}</small>` : "—")}</div>`);
}

function renderTrend() {
  const rows = agg === "monthly" ? data.monthly : data.daily, pm = PARAMS[param], p = palette();
  if (!rows.length) { trend.empty("chart-line", "No data in this range", "Try a different date range."); return; }
  const labels = rows.map((r) => (agg === "monthly" ? fmtDate(`${r.date}-01`, { month: "short", year: "numeric" }) : fmtDate(r.date)));
  const label = data.params[param].label, u = pm.unit();
  const main = rows.map((r) => round(pm.conv(r[param])));
  const sets = [];
  const asBar = kind === "bar";
  if (param === "temperature_2m" && !asBar) {
    sets.push(lineDataset(`Daily low (${u})`, rows.map((r) => round(toTemp(r.temperature_min))), p.series[5], { borderWidth: 1, backgroundColor: alpha(p.provider, 0.1), fill: false, borderDash: [3, 3] }));
    sets.push(lineDataset(`Daily high (${u})`, rows.map((r) => round(toTemp(r.temperature_max))), p.series[4], { borderWidth: 1, fill: "-1", backgroundColor: alpha(p.provider, 0.1), borderDash: [3, 3] }));
    if (agg === "monthly") { sets[0].label = `Lowest (${u})`; sets[1].label = `Highest (${u})`; }
  }
  const meanLabel = param === "precipitation" ? `${label}, ${agg === "monthly" ? "monthly" : "daily"} total (${u})` : param === "temperature_2m" ? `Mean temperature (${u})` : `${label}, ${agg} mean (${u})`;
  sets.push(asBar ? { type: "bar", label: meanLabel, data: main, backgroundColor: alpha(p.provider, 0.7), borderRadius: 3 }
    : lineDataset(meanLabel, main, p.provider, { fill: kind === "area", borderWidth: 2.4 }));
  makeChart(trend.canvas(), { type: asBar ? "bar" : "line", data: { labels, datasets: sets }, options: { scales: { x: { ticks: { maxTicksLimit: 12, autoSkip: true } }, y: axis(`${label} (${u})`, { beginAtZero: param === "precipitation" }) } } });
  $("#an-main-sub").textContent = `${agg === "monthly" ? "Monthly" : "Daily"}, ${rows.length} ${agg === "monthly" ? "months" : "days"}`;
}

function renderSeason() {
  const rows = data.seasonal; if (!rows || rows.length < 2) { season.empty("calendar-days", "Range too short", "Choose at least two calendar months to see a seasonal pattern."); $("#an-season-note").textContent = ""; return; }
  const p = palette(), name = (m) => new Intl.DateTimeFormat(undefined, { month: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2000, m - 1, 1)));
  makeChart(season.canvas(), { type: "bar", data: { labels: rows.map((r) => name(r.month)), datasets: [
    { type: "bar", label: `Rain (${precipUnit()}/day)`, data: rows.map((r) => round(toPrecip(r.precipitation_mm_per_day))), backgroundColor: alpha(p.series[5], 0.55), borderRadius: 4, yAxisID: "y2" },
    { ...lineDataset(`Mean temperature (${tempUnit()})`, rows.map((r) => round(toTemp(r.temperature_c))), p.series[4], { pointRadius: 3, borderWidth: 2.4 }), type: "line", yAxisID: "y" }] },
    options: { scales: { y: axis(`Temperature (${tempUnit()})`, { position: "left" }), y2: axis(`Rain (${precipUnit()}/day)`, { position: "right", min: 0, grid: { display: false } }) } } });
  const yrs = Object.values(data.seasonal_years_per_month || {}), most = yrs.length ? Math.max(...yrs) : 1;
  $("#an-season-note").textContent = `Built from this range only (at most ${most} year${most === 1 ? "" : "s"} per month), so it shows this period's pattern and not a long-term climate average.`;
}

function renderDist() {
  const d = data.distribution; if (!d || !d.counts.length) { dist.empty("chart-column", "No distribution", ""); return; }
  const p = palette(), mids = d.counts.map((_, i) => toTemp((d.bin_edges[i] + d.bin_edges[i + 1]) / 2));
  makeChart(dist.canvas(), { type: "bar", data: { labels: mids.map((m) => m.toFixed(1)), datasets: [{ label: "Hours", data: d.counts, backgroundColor: alpha(p.series[4], 0.65), borderRadius: 3, barPercentage: 1, categoryPercentage: 0.96 }] },
    options: { plugins: { legend: { display: false } }, scales: { x: { ticks: { maxTicksLimit: 8 }, title: { display: true, text: `Temperature (${tempUnit()})` } }, y: axis("Hours") } } });
}

const heat = (r) => (!isNum(r) ? "hsl(215 12% 30%)" : r >= 0 ? `hsl(215 ${35 + 35 * r}% ${44 - 20 * r}%)` : `hsl(28 ${35 + 45 * -r}% ${40 - 14 * -r}%)`);
function renderCorr() {
  const c = data.correlation; if (!c) { setHtml($("#an-corr"), ""); return; }
  const n = c.columns.length;
  setHtml($("#an-corr"), `<div class="heatmap" role="table" aria-label="Correlation between daily weather values" style="grid-template-columns:minmax(64px,.9fr) repeat(${n}, minmax(0,1fr))">
    <div role="row" style="display:contents"><div></div>${c.columns.map((k) => `<div class="hm-label" role="columnheader">${esc(SHORT[k] || k)}</div>`).join("")}</div>
    ${c.matrix.map((row, i) => `<div role="row" style="display:contents"><div class="hm-label" role="rowheader">${esc(SHORT[c.columns[i]] || c.columns[i])}</div>${row.map((v) => `<div class="hm-cell" role="cell" style="background:${heat(v)}">${isNum(v) ? v.toFixed(2) : "—"}</div>`).join("")}</div>`).join("")}</div>
    <p class="xs faint" style="margin-top:10px">Pearson correlation of daily values: +1 means two values rise together (blue), −1 means one rises as the other falls (orange). Correlation is not causation, and short ranges give noisy numbers.</p>`);
}

function renderAnom() {
  const a = data.anomalies || [];
  if (data.summary.days < 30) { setHtml($("#an-anom"), emptyState("activity", "Range too short", "Unusual-day detection needs at least 30 days of data.")); return; }
  if (!a.length) { setHtml($("#an-anom"), emptyState("thermometer", "No unusual days", "No day's average temperature was far from the usual for its month in this range.")); return; }
  const rows = [...a].sort((x, y) => Math.abs(y.z_score) - Math.abs(x.z_score)).slice(0, 12);
  setHtml($("#an-anom"), `<div class="table-wrap"><table class="data"><caption class="visually-hidden">Days with unusual average temperature</caption><thead><tr><th class="left" scope="col">Date</th><th scope="col">Average (${esc(tempUnit())})</th><th scope="col">Usual for month (${esc(tempUnit())})</th><th class="left" scope="col">Compared with usual</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td class="left">${esc(fmtDate(r.date, { day: "numeric", month: "short", year: "numeric" }))}</td><td>${toTemp(r.temperature_c).toFixed(1)}</td><td>${toTemp(r.month_mean_c).toFixed(1)}</td><td class="left ${r.z_score > 0 ? "neg" : "pos"}">${r.z_score > 0 ? "Warmer" : "Cooler"} (${r.z_score > 0 ? "+" : "−"}${Math.abs(r.z_score).toFixed(1)} standard deviations)</td></tr>`).join("")}</tbody></table></div>
    <p class="xs faint" style="margin-top:10px">${esc(data.anomaly_method)}. Showing the ${rows.length} largest.</p>`);
}

function renderAll() {
  if (!data) return;
  if (!data.available) { for (const b of [trend, season, dist]) b.empty("chart-line", "No data", data.note || "No data was returned for this range."); setHtml($("#an-summary"), banner("warn", esc(data.note || "No data was returned for this range."))); return; }
  renderSummary(); renderTrend(); renderSeason(); renderDist(); renderCorr(); renderAnom();
}

/* ---------- loading ---------- */
async function analyse(loc, signal) {
  const r = readRange();
  if (r.error) { setHtml($("#an-summary"), banner("warn", esc(r.error))); return; }
  const mine = ++runSeq; setHtml($("#an-summary"), skeleton.tiles(7));
  try {
    const d = await api("/api/weather/historical", { params: { lat: loc.lat, lon: loc.lon, start: r.start, end: r.end }, signal, timeoutMs: 45000 });
    if (mine !== runSeq) return;
    data = d; $("#an-param").innerHTML = Object.entries(d.params || defaultParams()).map(([k, v]) => `<option value="${esc(k)}" ${k === param ? "selected" : ""}>${esc(v.label)}</option>`).join(""); renderAll();
  } catch (err) {
    if (isAbort(err) || mine !== runSeq) return;
    for (const b of [trend, season, dist]) b.empty("chart-line", "No data to show", ""); showError($("#an-summary"), err, () => analyse(state.location, loadAbort && loadAbort.signal));
  }
}

async function exportCsv() {
  const r = readRange(); if (r.error) { toast(r.error, "warn"); return; }
  const btn = $("#an-csv"), loc = state.location; setBusy(btn, true);
  try {
    const res = await fetch(apiUrl("/api/weather/historical", { lat: loc.lat, lon: loc.lon, start: r.start, end: r.end, format: "csv" }));
    if (!res.ok) { let m = "Couldn't export the data."; try { m = (await res.json()).error.message || m; } catch { /* keep default */ } throw new Error(m); }
    const name = `skycast_hourly_${loc.lat.toFixed(2)}_${loc.lon.toFixed(2)}_${r.start}_${r.end}.csv`;
    download(name, await res.text()); toast("Exported hourly ERA5 data as CSV (UTC timestamps).", "ok", 4000);
  } catch (err) { toast(err.message || "Couldn't export the data.", "error"); } finally { setBusy(btn, false); icons(btn); }
}

segmented($("#preset-seg"), (v) => { setRange(Number(v)); analyse(state.location, loadAbort && loadAbort.signal); });
for (const id of ["#an-start", "#an-end"]) $(id).addEventListener("change", () => $$("#preset-seg button").forEach((b) => b.setAttribute("aria-pressed", "false")));
$("#an-param").addEventListener("change", (e) => { param = e.target.value; if (param === "precipitation" && kind === "line") { kind = "bar"; $("#an-type").value = "bar"; } else if (param !== "precipitation" && kind === "bar") { kind = "line"; $("#an-type").value = "line"; } if (data) renderTrend(); });
$("#an-type").addEventListener("change", (e) => { kind = e.target.value; if (data) renderTrend(); });
$("#an-agg").addEventListener("change", (e) => { agg = e.target.value; if (data) renderTrend(); });
$("#an-load").addEventListener("click", () => analyse(state.location, loadAbort && loadAbort.signal));
$("#an-csv").addEventListener("click", exportCsv);

await boot(async (loc, ctx) => {
  loadAbort = { signal: ctx.signal };
  if (!cfg) { try { cfg = await api("/api/config", { signal: ctx.signal }); } catch (err) { if (!isAbort(err)) showError($("#an-summary"), err, ctx.retry); return; } initControls(); setRange(90); }
  await analyse(loc, ctx.signal);
});
on("units", () => renderAll());
on("theme", () => renderAll());
icons();
