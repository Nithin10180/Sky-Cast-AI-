import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on } from "../core/store.js";
import { esc, fmtDate, fmtDelta, isNum, modelLabel, tempUnit, toTempDelta } from "../core/format.js";
import { $, emptyState, icons, setHtml, showError, skeleton } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";
import { MODEL_ORDER, metricsTable, modelColor, orderedModels, renderImportanceChart, renderResidualChart, renderSampleChart, splitSummary } from "../core/evalview.js";

const boxes = { h: chartBox("#pf-chart-h"), city: chartBox("#pf-chart-city"), sample: chartBox("#pf-chart-sample"), resid: chartBox("#pf-chart-resid"), fi: chartBox("#pf-chart-fi") };
const S = { all: null, cities: [], city: null, h: null, meta: {}, };
const hLabel = (h) => (Number(h) === 1 ? "1 hour" : `${h} hours`);
const cityName = (slug) => (S.cities.find((c) => c.slug === slug) || {}).name || slug;
const cur = () => S.meta[S.city];

function notTrained(message) {
  const html = emptyState("flask-conical", "ML model not trained", message || "Train the models locally with scripts/train_models.py and deploy the artifacts folder. Measured results then appear here.");
  setHtml($("#pf-kpis"), `<section class="glass">${html}</section>`);
  setHtml($("#pf-table"), ""); setHtml($("#pf-method"), "");
  for (const b of Object.values(boxes)) b.empty("flask-conical", "Not trained yet", "");
}

function renderKpis(meta) {
  const h = String(S.h), rows = orderedModels(meta).map((m) => ({ m, x: meta.models[m].horizons[h] })).filter((r) => r.x);
  if (!rows.length) { setHtml($("#pf-kpis"), ""); return; }
  const best = rows.reduce((a, b) => (b.x.metrics.test.mae < a.x.metrics.test.mae ? b : a)), t = best.x.metrics.test, base = meta.baselines[h].persistence;
  const kpi = (l, v, n = "") => `<div class="kpi"><div class="k-label">${esc(l)}</div><div class="k-value num">${v}</div>${n ? `<div class="k-note">${n}</div>` : ""}</div>`;
  setHtml($("#pf-kpis"), `<div class="kpis">${kpi("Lowest error", `<span class="k-text">${esc(modelLabel(best.m))}</span>`, `${esc(hLabel(h))} ahead, ${esc(cityName(S.city))}`)}
    ${kpi("Its typical error (MAE)", fmtDelta(t.mae), "On held-out test hours")}
    ${kpi("Persistence baseline", fmtDelta(base.mae), "Assuming temperature stays the same")}
    ${kpi("Error cut vs persistence", isNum(best.x.skill_vs_persistence_mae_pct) ? `${best.x.skill_vs_persistence_mae_pct > 0 ? "+" : ""}${best.x.skill_vs_persistence_mae_pct.toFixed(0)}%` : "n/a", "Higher is better")}
    ${kpi("R² on test", isNum(t.r2) ? t.r2.toFixed(3) : "—", "Share of variation explained")}
    ${kpi("Test hours", t.n.toLocaleString(), esc(fmtDate(meta.splits.test.start, { day: "numeric", month: "short", year: "numeric" })) + " onward")}</div>`);
}

function renderHorizonChart(meta) {
  const p = palette(), hs = meta.horizons.map(String), sets = [];
  for (const m of orderedModels(meta)) sets.push(lineDataset(modelLabel(m), hs.map((h) => (meta.models[m].horizons[h] ? +toTempDelta(meta.models[m].horizons[h].metrics.test.mae).toFixed(3) : null)), modelColor(m, p), { pointRadius: 4, backgroundColor: "transparent" }));
  sets.push(lineDataset("Persistence baseline", hs.map((h) => +toTempDelta(meta.baselines[h].persistence.mae).toFixed(3)), p.text, { borderDash: [6, 4], pointRadius: 3, backgroundColor: "transparent" }));
  if (hs.every((h) => meta.baselines[h].diurnal_persistence)) sets.push(lineDataset("Same hour yesterday", hs.map((h) => +toTempDelta(meta.baselines[h].diurnal_persistence.mae).toFixed(3)), p.series[0], { borderDash: [2, 4], pointRadius: 0, backgroundColor: "transparent" }));
  makeChart(boxes.h.canvas(), { type: "line", data: { labels: hs.map((h) => `${h} h`), datasets: sets }, options: { scales: { x: { title: { display: true, text: "Forecast horizon" } }, y: axis(`Test MAE (${tempUnit()})`, { beginAtZero: true }) } } });
}

function renderCityChart() {
  const p = palette(), rows = S.all.rows.filter((r) => r.horizon_h === Number(S.h)), cities = [...new Set(rows.map((r) => r.city))];
  const models = MODEL_ORDER.filter((m) => rows.some((r) => r.model === m));
  if (!cities.length) { boxes.city.empty("map-pin", "No data", "No trained city has this horizon."); return; }
  const sets = models.map((m) => ({ label: modelLabel(m), data: cities.map((c) => { const r = rows.find((x) => x.city === c && x.model === m); return r ? +toTempDelta(r.mae).toFixed(3) : null; }), backgroundColor: alpha(modelColor(m, p), 0.8), borderRadius: 4 }));
  sets.push({ label: "Persistence baseline", data: cities.map((c) => { const r = rows.find((x) => x.city === c); return r ? +toTempDelta(r.persistence_mae).toFixed(3) : null; }), backgroundColor: alpha(p.text, 0.4), borderRadius: 4 });
  makeChart(boxes.city.canvas(), { type: "bar", data: { labels: cities.map(cityName), datasets: sets }, options: { scales: { y: axis(`Test MAE (${tempUnit()}), ${hLabel(S.h)} ahead`, { beginAtZero: true }) } } });
}

function renderMethod(meta) {
  const h = String(S.h), models = orderedModels(meta);
  const cv = models.map((m) => ({ m, w: meta.models[m].horizons[h] && meta.models[m].horizons[h].walk_forward_cv })).filter((r) => r.w);
  setHtml($("#pf-method"), `${splitSummary(meta)}
    ${cv.length ? `<h3 style="margin:16px 0 8px;font-size:var(--fs-md)">Walk-forward cross-validation, ${esc(hLabel(h))} ahead</h3><div class="table-wrap"><table class="data"><thead><tr><th class="left" scope="col">Model</th><th scope="col">Mean MAE</th><th scope="col">Spread between folds</th><th scope="col">Folds</th></tr></thead><tbody>
      ${cv.map(({ m, w }) => `<tr><td class="left">${esc(modelLabel(m))}</td><td>${fmtDelta(w.mae_mean)}</td><td>±${fmtDelta(w.mae_std)}</td><td>${w.folds}</td></tr>`).join("")}</tbody></table></div>
      <p class="xs faint" style="margin-top:8px">Each fold trains on earlier data and validates on a later block, so the score reflects forecasting the future. A large spread means performance depends on the season.</p>` : ""}
    <p class="xs faint" style="margin-top:12px">Trained ${esc(fmtDate(meta.trained_at.slice(0, 10), { day: "numeric", month: "short", year: "numeric" }))} · version ${esc(meta.model_version)} · ${meta.features.length} features.</p>
    <ul class="small muted" style="list-style:disc;padding-left:20px;margin-top:8px;display:grid;gap:4px">${(meta.known_limitations || []).map((l) => `<li>${esc(l)}</li>`).join("")}</ul>`);
}

function renderCharts() {
  const meta = cur(); if (!meta) return;
  const h = String(S.h), models = orderedModels(meta);
  renderKpis(meta); renderHorizonChart(meta); renderCityChart(); renderMethod(meta);
  $("#pf-tab-sub").textContent = `${cityName(S.city)}, all horizons`; setHtml($("#pf-table"), metricsTable(meta));
  $("#pf-sample-sub").textContent = `${hLabel(h)} ahead`;
  if (!meta.samples || !renderSampleChart(boxes.sample.canvas(), meta.samples, models, h)) boxes.sample.empty("chart-line", "No sample data", "The training run did not save sample predictions.");
  if (!renderResidualChart(boxes.resid.canvas(), meta, models, h)) boxes.resid.empty("chart-column", "No error data", "");
  const fiModel = models.includes("random_forest") ? "random_forest" : models[0];
  const kind = renderImportanceChart(boxes.fi.canvas(), meta, fiModel, h);
  if (!kind) boxes.fi.empty("list-ordered", "No importance data", ""); else $("#pf-fi-sub").textContent = `${modelLabel(fiModel)}, ${hLabel(h)} ahead`;
}

async function loadCity(slug) {
  S.city = slug;
  if (!S.meta[slug]) {
    setHtml($("#pf-kpis"), skeleton.tiles(6));
    try { S.meta[slug] = await api("/api/models/metrics", { params: { city: slug, include_samples: true } }); }
    catch (err) { if (isAbort(err)) return; showError($("#pf-kpis"), err, () => loadCity(slug)); return; }
  }
  const hs = S.meta[slug].horizons, sel = $("#pf-horizon");
  if (!hs.includes(Number(S.h))) S.h = hs.includes(6) ? 6 : hs[0];
  sel.innerHTML = hs.map((h) => `<option value="${h}" ${h === Number(S.h) ? "selected" : ""}>${hLabel(h)} ahead</option>`).join("");
  renderCharts();
}

$("#pf-city").addEventListener("change", (e) => loadCity(e.target.value));
$("#pf-horizon").addEventListener("change", (e) => { S.h = Number(e.target.value); renderCharts(); });

await boot(async () => {
  setHtml($("#pf-kpis"), skeleton.tiles(6));
  try {
    const [all, cities] = await Promise.all([api("/api/models/metrics"), api("/api/cities/supported")]);
    S.all = all; S.cities = cities.cities;
    if (!all.trained) return notTrained(all.message);
    const slugs = [...new Set(all.rows.map((r) => r.city))];
    $("#pf-city").innerHTML = slugs.map((s) => `<option value="${esc(s)}">${esc(cityName(s))}</option>`).join("");
    await loadCity(slugs[0]);
  } catch (err) {
    if (isAbort(err)) return;
    if (err.code === "ml_disabled") return notTrained("ML forecasting is switched off on this server.");
    showError($("#pf-kpis"), err, () => location.reload());
  }
}, { needsLocation: false });
on("units", () => renderCharts());
on("theme", () => renderCharts());
icons();
