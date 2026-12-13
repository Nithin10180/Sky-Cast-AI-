/* Shared views over the evaluation metadata written by the offline training run (artifacts/<city>/metadata.json + samples.json).
   Used by the ML Prediction Lab and the Model Performance page. Everything shown comes from those files; nothing is estimated here. */
import { state } from "./store.js";
import { esc, fmtDate, fmtDelta, fmtHour, isNum, modelLabel, tempUnit, toTemp, toTempDelta } from "./format.js";
import { alpha, axis, lineDataset, makeChart, palette } from "./charts.js";

export const MODEL_ORDER = ["linear_regression", "decision_tree", "random_forest", "gradient_boosting", "xgboost"];

/** Random Forest (the default model) is amber like every other ML output; other algorithms get distinct non-blue hues. */
export function modelColor(model, p = palette()) {
  return ({ random_forest: p.ml, gradient_boosting: p.series[3], decision_tree: p.series[2], linear_regression: p.series[5], xgboost: p.series[4],
    persistence: p.text, provider: p.provider })[model] || p.series[1];
}
export const orderedModels = (meta) => MODEL_ORDER.filter((m) => meta.models && meta.models[m]);

const fmtMse = (v) => (isNum(v) ? (state.units.temp === "f" ? v * 3.24 : v).toFixed(2) : "—");
const fmtR2 = (v) => (isNum(v) ? v.toFixed(3) : "—");

/** Comparison table: one block per horizon, persistence baseline first, best model (lowest test MAE) highlighted. */
export function metricsTable(meta, { horizons } = {}) {
  const hs = (horizons || meta.horizons).map(String);
  const models = orderedModels(meta);
  const blocks = hs.map((h) => {
    const base = meta.baselines[h]; const rows = models.map((m) => ({ m, x: meta.models[m].horizons[h] })).filter((r) => r.x);
    if (!rows.length) return "";
    const best = rows.reduce((a, b) => (b.x.metrics.test.mae < a.x.metrics.test.mae ? b : a)).m;
    const baseRow = base && base.persistence ? `<tr class="row-base"><td class="left">Persistence baseline<br><small class="faint">temperature stays unchanged</small></td><td>${fmtDelta(base.persistence.mae)}</td><td>${fmtDelta(base.persistence.rmse)}</td><td>${fmtMse(base.persistence.mse)}</td><td>${fmtR2(base.persistence.r2)}</td><td>—</td><td>—</td></tr>` : "";
    const diurnal = base && base.diurnal_persistence ? `<tr class="row-base"><td class="left">Same hour yesterday<br><small class="faint">stronger baseline: repeats the daily cycle</small></td><td>${fmtDelta(base.diurnal_persistence.mae)}</td><td>${fmtDelta(base.diurnal_persistence.rmse)}</td><td>${fmtMse(base.diurnal_persistence.mse)}</td><td>${fmtR2(base.diurnal_persistence.r2)}</td><td>—</td><td>—</td></tr>` : "";
    const body = rows.map(({ m, x }) => {
      const t = x.metrics.test, sk = x.skill_vs_persistence_mae_pct, cov = x.interval && x.interval.empirical_test_coverage;
      return `<tr class="${m === best ? "row-best" : ""}"><td class="left">${esc(modelLabel(m))}${m === best ? ` <span class="badge ml">Lowest error</span>` : ""}</td>
        <td>${fmtDelta(t.mae)}</td><td>${fmtDelta(t.rmse)}</td><td>${fmtMse(t.mse)}</td><td>${fmtR2(t.r2)}</td>
        <td class="${isNum(sk) ? (sk >= 0 ? "pos" : "neg") : ""}">${isNum(sk) ? `${sk > 0 ? "+" : ""}${sk.toFixed(0)}%` : "n/a"}</td>
        <td>${isNum(cov) ? `${(cov * 100).toFixed(0)}% <small class="faint">of ${Math.round(x.interval.level * 100)}%</small>` : "—"}</td></tr>`;
    }).join("");
    return `<tr class="grp"><th class="left" colspan="7" scope="colgroup">${h === "1" ? "1 hour ahead" : `${esc(h)} hours ahead`} <span class="faint">· ${rows[0].x.metrics.test.n.toLocaleString()} test hours</span></th></tr>${baseRow}${diurnal}${body}`;
  }).join("");
  return `<div class="table-wrap"><table class="data metrics"><caption class="visually-hidden">Test-set metrics by model and forecast horizon</caption>
    <thead><tr><th class="left" scope="col">Model</th><th scope="col">MAE</th><th scope="col">RMSE</th><th scope="col">MSE (${esc(tempUnit())}²)</th><th scope="col">R²</th><th scope="col">Error cut vs persistence</th><th scope="col">Range coverage</th></tr></thead>
    <tbody>${blocks}</tbody></table></div>
    <p class="xs faint" style="margin-top:10px">MAE and RMSE are in ${esc(tempUnit())}. Lower is better. “Error cut” is how much smaller the model's MAE is than the persistence baseline's. “Range coverage” is the share of test hours that actually fell inside the model's stated range, which should be close to the stated level.</p>`;
}

export function splitSummary(meta) {
  const s = meta.splits, d = meta.data;
  if (!s) return "";
  const rng = (r) => `${fmtDate(r.start, { day: "numeric", month: "short", year: "numeric" })} to ${fmtDate(r.end, { day: "numeric", month: "short", year: "numeric" })}`;
  return `<ul class="split-list small muted"><li><b>Training</b> ${rng(s.train)} (${s.train.n.toLocaleString()} hours)</li><li><b>Validation</b> ${rng(s.validation)} (${s.validation.n.toLocaleString()} hours), used only to choose settings</li><li><b>Test</b> ${rng(s.test)} (${s.test.n.toLocaleString()} hours), used once for the final scores</li></ul>
    <p class="xs faint" style="margin-top:8px">Splits are chronological, never random. A ${s.embargo_hours} hour gap separates them so no test hour overlaps with training targets. Data: ${esc(d.source)}.</p>`;
}

/** Actual vs predicted over the held-out test week stored with the artifacts. */
export function renderSampleChart(canvas, samples, models, h) {
  const p = palette();
  const first = models.map((m) => samples && samples[m] && samples[m][String(h)]).find(Boolean);
  if (!first) return null;
  const labels = first.time_utc.map((t) => `${fmtDate(t)}, ${fmtHour(t)}`);
  const conv = (arr) => arr.map((v) => (isNum(v) ? +toTemp(v).toFixed(2) : null));
  const datasets = [
    lineDataset("Actual (ERA5)", conv(first.actual), p.fg, { borderWidth: 2.6 }),
    lineDataset("Persistence baseline", conv(first.persistence), p.text, { borderDash: [5, 4], borderWidth: 1.6, backgroundColor: "transparent" }),
  ];
  for (const m of models) { const s = samples[m] && samples[m][String(h)]; if (s) datasets.push(lineDataset(modelLabel(m), conv(s.predicted), modelColor(m, p), { backgroundColor: "transparent" })); }
  return makeChart(canvas, { type: "line", data: { labels, datasets }, options: { scales: { x: { ticks: { maxTicksLimit: 8 }, title: { display: true, text: "Target time (UTC), last week of the test period" } }, y: axis(`Temperature (${tempUnit()})`) } } });
}

export function renderImportanceChart(canvas, meta, model, h) {
  const fi = meta.models[model] && meta.models[model].horizons[String(h)] && meta.models[model].horizons[String(h)].feature_importance;
  if (!fi) return null;
  const p = palette(), items = fi.items.slice(0, 12);
  makeChart(canvas, { type: "bar", data: { labels: items.map((i) => i.feature), datasets: [{ label: "Share of importance", data: items.map((i) => +(i.importance * 100).toFixed(1)), backgroundColor: alpha(modelColor(model, p), 0.78), borderRadius: 5 }] },
    options: { indexAxis: "y", interaction: { mode: "nearest", intersect: true }, plugins: { legend: { display: false } }, scales: { x: axis("Relative importance (%)", { grid: { display: true } }), y: { grid: { display: false } } } } });
  return fi.kind;
}

/** Distribution of test-set errors (actual − predicted) for each model. */
export function renderResidualChart(canvas, meta, models, h) {
  const p = palette(), datasets = [];
  for (const m of models) {
    const rh = meta.models[m] && meta.models[m].horizons[String(h)] && meta.models[m].horizons[String(h)].residual_histogram;
    if (!rh) continue;
    const pts = rh.counts.map((c, i) => ({ x: +toTempDelta((rh.bin_edges[i] + rh.bin_edges[i + 1]) / 2).toFixed(2), y: c }));
    datasets.push(lineDataset(modelLabel(m), pts, modelColor(m, p), { backgroundColor: alpha(modelColor(m, p), 0.1), fill: true, tension: 0.25 }));
  }
  if (!datasets.length) return null;
  return makeChart(canvas, { type: "line", data: { datasets }, options: { interaction: { mode: "nearest", axis: "x", intersect: false }, parsing: false,
    scales: { x: { type: "linear", title: { display: true, text: `Error: actual − predicted (${tempUnit()})` } }, y: axis("Test hours") } } });
}
