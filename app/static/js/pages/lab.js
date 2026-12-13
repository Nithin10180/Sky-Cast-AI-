import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on, state } from "../core/store.js";
import { esc, fmtClock, fmtTempUnit, isNum, modelLabel, tempUnit, toTemp } from "../core/format.js";
import { $, banner, emptyState, icons, segmented, setBusy, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { alpha, axis, chartBox, lineDataset, makeChart, palette } from "../core/charts.js";
import { predCard } from "../core/predcard.js";
import { MODEL_ORDER, metricsTable, modelColor, orderedModels, renderImportanceChart, renderResidualChart, renderSampleChart, splitSummary } from "../core/evalview.js";

const S = { cities: [], catalogue: [], city: null, meta: null, samples: null, result: null, ev: { view: "metrics", h: null, model: null } };
const resultBox = chartBox("#lab-chart");

const km = (a, b) => { const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };

/* ---------- controls ---------- */
function fillCities(radius) {
  const sel = $("#lab-city"), loc = state.location;
  sel.innerHTML = S.cities.filter((c) => c.ml_enabled).map((c) => `<option value="${esc(c.slug)}" ${c.ml_trained ? "" : "disabled"}>${esc(c.name)}${c.ml_trained ? "" : " (model not trained)"}</option>`).join("");
  const trained = S.cities.filter((c) => c.ml_trained);
  if (!trained.length) return null;
  const near = loc ? trained.map((c) => ({ c, d: km(loc, { lat: c.latitude, lon: c.longitude }) })).sort((a, b) => a.d - b.d)[0] : null;
  const pick = near && near.d <= radius ? near.c : trained[0];
  sel.value = pick.slug; return pick;
}

function fillCityOptions(city) {
  const models = MODEL_ORDER.filter((m) => city.ml_models.includes(m));
  $("#lab-models").innerHTML = models.map((m) => `<label class="chip" style="cursor:pointer"><input type="checkbox" value="${esc(m)}" ${m === "random_forest" || (!models.includes("random_forest") && m === models[0]) ? "checked" : ""} style="accent-color:var(--accent-ml)"><span>${esc(modelLabel(m))}</span></label>`).join("");
  $("#lab-horizon").innerHTML = `<option value="">All trained horizons</option>${city.ml_horizons.map((h) => `<option value="${h}">${h === 1 ? "1 hour" : `${h} hours`} ahead</option>`).join("")}`;
}

/* ---------- results ---------- */
const hLabel = (h) => (h === 1 ? "1 hour" : `${h} hours`);

function renderResults() {
  const res = S.result; if (!res) return;
  const p = palette(), preds = [...res.predictions].sort((a, b) => a.horizon_h - b.horizon_h || MODEL_ORDER.indexOf(a.model) - MODEL_ORDER.indexOf(b.model));
  $("#lab-results").hidden = false;
  $("#lab-issued").textContent = `${res.city.name}, issued from the ${fmtClock(res.issued_from.input_time_local)} local reading of ${fmtTempUnit(res.issued_from.temperature_c, 1)}`;
  setHtml($("#lab-cards"), preds.map((x) => predCard(x)).join(""));

  const horizons = [...new Set(preds.map((x) => x.horizon_h))].sort((a, b) => a - b), models = [...new Set(preds.map((x) => x.model))];
  const now = { x: 0, y: +toTemp(res.issued_from.temperature_c).toFixed(2) };
  const first = preds.filter((x) => x.model === models[0]);
  const datasets = [];
  datasets.push({ label: "_lower", data: [now, ...first.map((x) => ({ x: x.horizon_h, y: +toTemp(x.interval.lower_c).toFixed(2) }))], borderWidth: 0, pointRadius: 0, fill: false, order: 9 });
  datasets.push({ label: "_upper", data: [now, ...first.map((x) => ({ x: x.horizon_h, y: +toTemp(x.interval.upper_c).toFixed(2) }))], borderWidth: 0, pointRadius: 0, fill: "-1", backgroundColor: alpha(modelColor(models[0], p), 0.14), order: 9 });
  const provPts = first.filter((x) => isNum(x.provider_forecast_temp_c)).map((x) => ({ x: x.horizon_h, y: +toTemp(x.provider_forecast_temp_c).toFixed(2) }));
  if (provPts.length) datasets.push(lineDataset("External provider forecast", [now, ...provPts], p.provider, { backgroundColor: "transparent", borderDash: [6, 4], pointRadius: 4, order: 3 }));
  for (const m of models) {
    const pts = preds.filter((x) => x.model === m).map((x) => ({ x: x.horizon_h, y: +toTemp(x.predicted_temp_c).toFixed(2) }));
    datasets.push(lineDataset(modelLabel(m), [now, ...pts], modelColor(m, p), { backgroundColor: "transparent", pointRadius: 5, pointHoverRadius: 7, borderWidth: 2.6, order: 1 }));
  }
  makeChart(resultBox.canvas(), { type: "line", data: { datasets }, options: { parsing: false, interaction: { mode: "nearest", axis: "x", intersect: false },
    plugins: { legend: { labels: { filter: (i) => !i.text.startsWith("_") } }, tooltip: { filter: (i) => !i.dataset.label.startsWith("_"), callbacks: { title: (items) => (items[0].parsed.x === 0 ? "Now" : `In ${hLabel(items[0].parsed.x)}`) } } },
    scales: { x: { type: "linear", min: 0, max: Math.max(...horizons) + 1, title: { display: true, text: "Hours ahead" }, ticks: { stepSize: horizons.length > 3 ? 3 : 1, callback: (v) => (Number.isInteger(v) ? v : "") } }, y: axis(`Temperature (${tempUnit()})`) } } });

  const cov = first[0].interval.empirical_test_coverage;
  setHtml($("#lab-legend"), `<span><i style="background:${alpha(modelColor(models[0], p), 0.5)}"></i>Shaded band: ${Math.round(first[0].interval.level * 100)}% range of ${esc(modelLabel(models[0]))}${isNum(cov) ? `. On the test period ${(cov * 100).toFixed(0)}% of hours fell inside it` : ""}</span>`);
  const tr = res.tracking || {}, bits = [];
  if (tr.state === "ok" && tr.stored_new > 0) bits.push(`Saved ${tr.stored_new} prediction${tr.stored_new === 1 ? "" : "s"}. Open <a href="/accuracy">Prediction accuracy</a> to check them once reference data is published.${tr.storage && tr.storage.persistent === false ? " Storage is temporary on this server, so saved predictions may reset when it restarts." : ""}`);
  else if (tr.state === "ok") bits.push("These predictions were already saved earlier, so nothing new was stored.");
  else if (tr.state) bits.push(`Predictions could not be saved (${esc(tr.state)}). The forecast above is unaffected.`);
  setHtml($("#lab-notes"), `${bits.join(" ")}${res.notes && res.notes.length ? `<br>${res.notes.map(esc).join(" ")}` : ""}`);
}

async function run() {
  const city = S.city; if (!city) return;
  const models = [...document.querySelectorAll("#lab-models input:checked")].map((i) => i.value);
  const status = $("#lab-status");
  if (!models.length) { setHtml(status, banner("warn", "Choose at least one model to run.")); return; }
  const h = $("#lab-horizon").value, btn = $("#lab-run");
  setBusy(btn, true); setHtml(status, skeleton.lines(2));
  try {
    const res = await api("/api/predict", { method: "POST", body: { latitude: city.latitude, longitude: city.longitude, models, horizons: h ? [Number(h)] : null, track: $("#lab-track").checked } });
    S.result = res; status.innerHTML = ""; renderResults();
    if (res.tracking && res.tracking.stored_new > 0) toast(`Saved ${res.tracking.stored_new} prediction${res.tracking.stored_new === 1 ? "" : "s"} for later checking.`, "ok", 3500);
  } catch (err) {
    if (isAbort(err)) return;
    showError(status, err, run);
  } finally { setBusy(btn, false); icons(btn); }
}

/* ---------- evaluation ---------- */
async function loadEval() {
  const body = $("#eval-body"); setHtml(body, skeleton.block(220));
  try {
    const meta = await api("/api/models/metrics", { params: { city: S.city.slug, include_samples: true } });
    S.meta = meta; S.samples = meta.samples || null;
    S.ev.h = String(meta.horizons.includes(6) ? 6 : meta.horizons[0]); S.ev.model = orderedModels(meta).includes("random_forest") ? "random_forest" : orderedModels(meta)[0];
    renderEval();
  } catch (err) {
    if (isAbort(err)) return;
    if (err.code === "model_not_trained") setHtml(body, emptyState("flask-conical", "ML model not trained", "No trained model files were found for this city. Train them locally with scripts/train_models.py and deploy the artifacts folder."));
    else showError(body, err, loadEval);
  }
}

const select = (id, label, opts, value) => `<div class="field"><label for="${id}">${esc(label)}</label><select class="select" id="${id}">${opts.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(value) ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></div>`;

function renderEval() {
  const meta = S.meta, body = $("#eval-body"), { view, h, model } = S.ev; if (!meta) return;
  const hOpts = meta.horizons.map((x) => [String(x), `${hLabel(x)} ahead`]), models = orderedModels(meta);
  if (view === "metrics") {
    setHtml(body, `${splitSummary(meta)}<div style="margin-top:16px">${metricsTable(meta)}</div>
      <details class="explain" style="margin-top:16px"><summary>Known limitations of this training run ${`<i data-lucide="chevron-down" class="icon"></i>`}</summary><div class="ex-body"><ul>${(meta.known_limitations || []).map((l) => `<li>${esc(l)}</li>`).join("")}</ul><p>${esc(meta.metric_definitions || "")}</p></div></details>`);
    return;
  }
  if (view === "sample") {
    setHtml(body, `<div class="toolbar" style="margin-bottom:14px">${select("ev-h", "Horizon", hOpts, h)}</div><div class="chart-box tall"><canvas id="ev-chart" role="img" aria-label="Actual versus predicted temperature on the test period"></canvas></div>
      <p class="xs faint" style="margin-top:10px">Held-out test hours the models never saw during training. “Actual” is ERA5 reanalysis, not a station reading.</p>`);
    if (!S.samples || !renderSampleChart($("#ev-chart"), S.samples, models, h)) setHtml($("#ev-chart").parentElement, emptyState("chart-line", "No sample data", "The training run did not save sample predictions."));
    return;
  }
  if (view === "errors") {
    setHtml(body, `<div class="toolbar" style="margin-bottom:14px">${select("ev-h", "Horizon", hOpts, h)}</div><div class="chart-box tall"><canvas id="ev-chart" role="img" aria-label="Distribution of test errors by model"></canvas></div>
      <p class="xs faint" style="margin-top:10px">How many test hours had each error. A narrow curve centred on zero means accurate and unbiased forecasts.</p>`);
    if (!renderResidualChart($("#ev-chart"), meta, models, h)) setHtml($("#ev-chart").parentElement, emptyState("chart-column", "No error data", "The training run did not save error distributions."));
    return;
  }
  setHtml(body, `<div class="toolbar" style="margin-bottom:14px">${select("ev-model", "Model", models.map((m) => [m, modelLabel(m)]), model)}${select("ev-h", "Horizon", hOpts, h)}</div>
    <div class="chart-box tall"><canvas id="ev-chart" role="img" aria-label="Most important input features for the selected model"></canvas></div><p class="xs faint" id="ev-note" style="margin-top:10px"></p>`);
  const kind = renderImportanceChart($("#ev-chart"), meta, model, h);
  if (!kind) setHtml($("#ev-chart").parentElement, emptyState("list-ordered", "No importance data", "This model has no feature importance saved."));
  else $("#ev-note").textContent = `${kind}. Importance shows what the model leaned on, not what causes the weather. Strongly correlated features share credit.`;
}

/* ---------- explanations ---------- */
function renderExplain() {
  const list = S.catalogue.filter((m) => m.id !== "persistence" || true);
  setHtml($("#lab-explain"), list.map((m) => `<details class="explain"><summary><span>${esc(m.label)} <span class="badge">${esc(m.family)}</span>${m.available ? "" : ` <span class="badge warn">Switched off here</span>`}</span><i data-lucide="chevron-down" class="icon"></i></summary>
    <div class="ex-body"><p>${esc(m.summary)}</p><p><b>How it works.</b> ${esc(m.how_it_works)}</p>
      <div class="grid" style="gap:12px"><div class="col-6"><b>Strengths</b><ul>${(m.strengths || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div><div class="col-6"><b>Weaknesses</b><ul>${(m.weaknesses || []).map((s) => `<li>${esc(s)}</li>`).join("")}</ul></div></div>
      <p><b>Settings.</b> ${esc(m.settings || "")}</p>${m.optional ? `<p class="xs faint">Optional model. It only appears when it was trained and enabled.</p>` : ""}
      ${m.trained_in_cities && m.trained_in_cities.length ? `<p class="xs faint">Trained for: ${m.trained_in_cities.map(esc).join(", ")}</p>` : ""}</div></details>`).join(""));
}

/* ---------- wiring ---------- */
async function selectCity(slug) {
  S.city = S.cities.find((c) => c.slug === slug) || null; S.result = null; $("#lab-results").hidden = true; $("#lab-status").innerHTML = "";
  if (!S.city) return;
  fillCityOptions(S.city); await loadEval();
}
$("#lab-city").addEventListener("change", (e) => selectCity(e.target.value));
$("#lab-run").addEventListener("click", run);
segmented($("#eval-seg"), (v) => { S.ev.view = v; renderEval(); });
$("#eval-body").addEventListener("change", (e) => {
  if (e.target.id === "ev-h") S.ev.h = e.target.value; else if (e.target.id === "ev-model") S.ev.model = e.target.value; else return;
  renderEval();
});

await boot(async () => {
  setHtml($("#lab-explain"), skeleton.lines(3)); setHtml($("#eval-body"), skeleton.block(180));
  try {
    const [cities, models] = await Promise.all([api("/api/cities/supported"), api("/api/models")]);
    S.cities = cities.cities; S.catalogue = models.models; renderExplain();
    const pick = fillCities(cities.match_radius_km || 25);
    if (!cities.ml_enabled) { setHtml($("#lab-status"), banner("warn", "ML forecasting is switched off on this server.")); $("#lab-run").disabled = true; setHtml($("#eval-body"), emptyState("brain-circuit", "ML forecasting is switched off", "")); return; }
    if (!pick) {
      $("#lab-run").disabled = true;
      setHtml($("#lab-status"), banner("info", "<b>ML model not trained.</b> Train the models on your computer, then deploy the artifacts folder: <code>python scripts/download_data.py</code>, then <code>python scripts/train_models.py</code>."));
      setHtml($("#eval-body"), emptyState("flask-conical", "ML model not trained", "Measured results appear here after the first offline training run."));
      return;
    }
    await selectCity(pick.slug);
  } catch (err) { showError($("#eval-body"), err, () => location.reload()); }
}, { needsLocation: false });
on("units", () => { renderResults(); if (S.meta) renderEval(); });
on("theme", () => { renderResults(); if (S.meta) renderEval(); });
icons();
