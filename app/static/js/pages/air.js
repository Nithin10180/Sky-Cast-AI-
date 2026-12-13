import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on } from "../core/store.js";
import { esc, fmtClock, fmtHour, fmtWeekday, isNum } from "../core/format.js";
import { $, emptyState, ico, icons, setHtml, showError, skeleton } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";

const chart = chartBox("#aq-chart");
let data = null;

/* Shaded US AQI category bands behind the line, so the number reads as a category at a glance. */
const BANDS = [[0, 50, "#00e400"], [51, 100, "#ffff00"], [101, 150, "#ff7e00"], [151, 200, "#ff0000"], [201, 300, "#8f3f97"], [301, 500, "#7e0023"]];
const bandPlugin = {
  id: "aqiBands",
  beforeDatasetsDraw(c) {
    const { ctx, chartArea: a, scales: { y } } = c; if (!y) return;
    ctx.save();
    for (const [lo, hi, col] of BANDS) {
      const top = Math.max(y.getPixelForValue(Math.min(hi, y.max)), a.top), bot = Math.min(y.getPixelForValue(Math.max(lo, y.min)), a.bottom);
      if (bot <= top) continue;
      ctx.fillStyle = alpha(col, 0.13); ctx.fillRect(a.left, top, a.right - a.left, bot - top);
    }
    ctx.restore();
  },
};

function renderHero() {
  const d = data;
  if (!d.available) { setHtml($("#aq-hero"), emptyState("waves", "Air quality unavailable", "The data provider has no air quality estimate for this location.")); setHtml($("#aq-pollutants"), ""); return; }
  const pos = Math.min(100, (d.us_aqi / 500) * 100);
  setHtml($("#aq-hero"), `<div class="aqi-gauge"><div class="aqi-num num" style="font-size:3.4rem">${Math.round(d.us_aqi)}</div>
    <div><div style="font-weight:600;font-size:var(--fs-lg)"><span class="vs-dot" style="background:${esc(d.color)}"></span> ${esc(d.category)}</div><div class="small muted">US AQI at ${esc(fmtClock(d.time))} local time</div></div></div>
    <div class="aqi-bar" aria-hidden="true"><i style="left:${pos}%"></i></div>
    <p style="margin-top:16px">${esc(d.guidance)}</p>
    <p class="xs faint" style="margin-top:10px">${esc(d.meta.source)}. ${esc(d.meta.standard)}.</p>`);
  setHtml($("#aq-pollutants"), `<div class="pollutants" style="margin-top:0">${d.pollutants.map((p) => `<div class="tile ${isNum(p.value) ? "" : "unavailable"}"><div class="t-label">${esc(p.label)}</div>
      <div class="t-value num">${isNum(p.value) ? p.value.toFixed(p.value < 10 ? 1 : 0) : "Unavailable"}</div><div class="t-note">${esc(p.unit)}</div></div>`).join("")}</div>
    <p class="xs faint" style="margin-top:12px">PM2.5 and PM10 are fine particles; NO₂, SO₂, CO and O₃ are gases. Values are CAMS model estimates for a roughly 11 km grid cell.</p>`);
}

function renderTrend() {
  const d = data; if (!d.available || !d.trend || !d.trend.length) { if (d.available) chart.empty("chart-line", "No trend data", "The provider returned no hourly air quality values."); return; }
  const p = palette(), rows = d.trend;
  const labels = rows.map((r, i) => (i === 0 || r.time.slice(11, 13) === "00" ? `${fmtWeekday(r.time)} ${fmtHour(r.time)}` : fmtHour(r.time)));
  const nowIdx = rows.findIndex((r) => r.time === d.time);
  const set = lineDataset("US AQI", rows.map((r) => (isNum(r.us_aqi) ? r.us_aqi : null)), p.provider, { borderWidth: 2.4, fill: false,
    pointRadius: (c) => (c.dataIndex === nowIdx ? 5 : 0), pointBackgroundColor: p.fg });
  const max = Math.max(...rows.map((r) => r.us_aqi || 0));
  makeChart(chart.canvas(), { type: "line", plugins: [bandPlugin], data: { labels, datasets: [set] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `US AQI ${Math.round(c.parsed.y)}` } } },
      scales: { x: { ticks: { maxTicksLimit: 10, autoSkip: true } }, y: axis("US AQI", { min: 0, suggestedMax: Math.max(100, Math.ceil(max / 50) * 50) }) } } });
}

await boot(async (loc, ctx) => {
  setHtml($("#aq-hero"), skeleton.lines(5)); setHtml($("#aq-pollutants"), skeleton.tiles(6));
  try {
    data = await api("/api/air-quality", { params: { lat: loc.lat, lon: loc.lon, refresh: ctx.force || undefined }, signal: ctx.signal });
    ctx.report({ meta: data.meta }); renderHero(); renderTrend();
  } catch (err) {
    if (isAbort(err)) return;
    showError($("#aq-hero"), err, ctx.retry); $("#aq-pollutants").innerHTML = ""; chart.fail(err, ctx.retry);
  }
});
on("theme", () => { if (data) renderTrend(); });
icons();
