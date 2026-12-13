import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { on } from "../core/store.js";
import { esc, fmtDelta, fmtTemp, isNum, modelLabel, tempUnit, toTempDelta } from "../core/format.js";
import { $, banner, emptyState, icons, setBusy, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { alpha, axis, chartBox, makeChart, palette } from "../core/charts.js";
import { MODEL_ORDER, modelColor } from "../core/evalview.js";

const byModel = chartBox("#acc-chart-model"), byHorizon = chartBox("#acc-chart-horizon");
let cfg = null, data = null;
const stamp = (iso) => (iso ? new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso)) : "—");
const err = (v) => (isNum(v) ? `${toTempDelta(v).toFixed(2)}${tempUnit()}` : "—");

function filters() {
  return { city: $("#ac-city").value || undefined, model: $("#ac-model").value || undefined, horizon: $("#ac-horizon").value || undefined, status: $("#ac-status").value || undefined, limit: 500 };
}

function renderStorage() {
  const el = $("#acc-storage");
  if (!data.available) { setHtml(el, banner("info", "<b>Tracking is switched off on this server.</b> Predictions are not being saved, so there is nothing to verify.")); return; }
  const st = data.storage || {};
  if (st.state && st.state !== "ok") setHtml(el, banner("bad", `<b>Prediction storage is unavailable</b> (${esc(st.state)}). New predictions cannot be saved right now.`));
  else if (st.persistent === false) setHtml(el, banner("warn", `<b>Temporary storage.</b> ${esc(st.note || "Saved predictions may be lost when this server restarts.")}`));
  else setHtml(el, "");
}

function renderKpis() {
  const s = data.summary, kpi = (l, v, n = "") => `<div class="kpi"><div class="k-label">${esc(l)}</div><div class="k-value num">${v}</div>${n ? `<div class="k-note">${n}</div>` : ""}</div>`;
  const diff = isNum(s.mae_c) && isNum(s.provider_mae_c) ? s.mae_c - s.provider_mae_c : null;
  setHtml($("#acc-kpis"), `<div class="kpis">${kpi("Verified", s.verified.toLocaleString(), "Checked against reference data")}${kpi("Waiting for reference data", s.pending.toLocaleString(), "Target time is too recent")}
    ${kpi("SkyCast ML error (MAE)", err(s.mae_c), s.verified ? `${s.verified} prediction${s.verified === 1 ? "" : "s"}` : "No verified predictions yet")}
    ${kpi("Provider forecast error", err(s.provider_mae_c), "Same hours, same reference")}
    ${kpi("Lowest error so far", s.best_model ? `<span class="k-text">${esc(modelLabel(s.best_model))}</span>` : "—", diff === null ? "" : diff <= 0 ? "ML is closer on average" : "Provider is closer on average")}</div>
    <p class="xs faint" style="margin-top:10px">${esc(s.reference_note)} Reference data is published about ${cfg ? cfg.limits.archive_delay_days : 6} days after the target time, so recent predictions stay pending until then.</p>`);
}

function renderCharts() {
  const s = data.summary, p = palette();
  if (!s.verified) {
    const msg = ["bar-chart", "No verified predictions yet", "Save predictions from the ML Prediction Lab, then check back after their target time passes and reference data is published."];
    byModel.empty("badge-check", msg[1], msg[2]); byHorizon.empty("badge-check", msg[1], msg[2]); return;
  }
  const rows = [...s.by_model].sort((a, b) => MODEL_ORDER.indexOf(a.key) - MODEL_ORDER.indexOf(b.key)), labels = rows.map((r) => modelLabel(r.key)), vals = rows.map((r) => +toTempDelta(r.mae_c).toFixed(3));
  const cols = rows.map((r) => alpha(modelColor(r.key, p), 0.8));
  if (isNum(s.provider_mae_c)) { labels.push("External provider"); vals.push(+toTempDelta(s.provider_mae_c).toFixed(3)); cols.push(alpha(p.provider, 0.8)); }
  makeChart(byModel.canvas(), { type: "bar", data: { labels, datasets: [{ label: `MAE (${tempUnit()})`, data: vals, backgroundColor: cols, borderRadius: 5 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { afterLabel: (c) => (rows[c.dataIndex] ? `${rows[c.dataIndex].n} verified predictions` : "") } } }, scales: { y: axis(`Mean absolute error (${tempUnit()})`, { beginAtZero: true }) } } });
  const hs = [...s.by_horizon].sort((a, b) => a.key - b.key);
  makeChart(byHorizon.canvas(), { type: "bar", data: { labels: hs.map((r) => `${r.key} h`), datasets: [{ label: `MAE (${tempUnit()})`, data: hs.map((r) => +toTempDelta(r.mae_c).toFixed(3)), backgroundColor: alpha(p.ml, 0.8), borderRadius: 5 }] },
    options: { plugins: { legend: { display: false }, tooltip: { callbacks: { afterLabel: (c) => `${hs[c.dataIndex].n} verified predictions` } } }, scales: { x: { title: { display: true, text: "Forecast horizon" } }, y: axis(`Mean absolute error (${tempUnit()})`, { beginAtZero: true }) } } });
}

function renderTable() {
  const items = data.items;
  $("#acc-count").textContent = items.length ? `${items.length} shown, newest first` : "";
  if (!items.length) { setHtml($("#acc-table"), emptyState("database", data.available ? "No stored predictions" : "Tracking is off", data.available ? "Generate predictions in the ML Prediction Lab with “Save these predictions” switched on." : "")); return; }
  setHtml($("#acc-table"), `<div class="table-wrap tall-scroll"><table class="data"><caption class="visually-hidden">Stored predictions and their verification status</caption><thead><tr>
    <th class="left" scope="col">Status</th><th class="left" scope="col">City</th><th class="left" scope="col">Model</th><th scope="col">Horizon</th><th class="left" scope="col">Made (your time)</th><th class="left" scope="col">Target (your time)</th>
    <th scope="col">ML prediction</th><th scope="col">Provider</th><th scope="col">Reference (ERA5)</th><th scope="col">ML error</th><th scope="col">Provider error</th></tr></thead><tbody>
    ${items.map((r) => `<tr><td class="left"><span class="badge ${r.status === "verified" ? "ok" : ""}">${r.status === "verified" ? "Verified" : "Pending"}</span></td><td class="left">${esc(r.city)}</td><td class="left">${esc(r.model_label)}</td><td>${r.horizon_h} h</td>
      <td class="left">${esc(stamp(r.generated_at))}</td><td class="left">${esc(stamp(r.target_time))}</td><td>${fmtTemp(r.predicted_temp_c, 1)}</td><td>${fmtTemp(r.provider_temp_c, 1)}</td><td>${fmtTemp(r.reference_temp_c, 1)}</td><td>${err(r.abs_error_c)}</td><td>${err(r.provider_abs_error_c)}</td></tr>`).join("")}</tbody></table></div>`);
}

async function load() {
  setHtml($("#acc-kpis"), skeleton.tiles(5)); setHtml($("#acc-table"), skeleton.lines(5));
  try {
    data = await api("/api/predictions/history", { params: filters() });
    renderStorage(); renderKpis(); renderCharts(); renderTable();
  } catch (e) { if (isAbort(e)) return; showError($("#acc-kpis"), e, load); $("#acc-table").innerHTML = ""; byModel.empty("triangle-alert", "Couldn't load", ""); byHorizon.empty("triangle-alert", "Couldn't load", ""); }
}

async function verifyNow() {
  const btn = $("#acc-verify"); setBusy(btn, true);
  try {
    const r = await api("/api/predictions/reconcile", { method: "POST", timeoutMs: 60000 });
    if (r.errors && r.errors.length) toast(`Verified ${r.verified}, but some lookups failed: ${r.errors[0]}`, "warn", 8000);
    else if (r.verified) toast(`Verified ${r.verified} prediction${r.verified === 1 ? "" : "s"}. ${r.pending} still waiting for reference data.`, "ok", 6000);
    else toast(r.pending ? `Nothing to verify yet. ${r.pending} prediction${r.pending === 1 ? " is" : "s are"} waiting for reference data, which arrives about ${cfg ? cfg.limits.archive_delay_days : 6} days after the target time.` : "There are no pending predictions.", "info", 7000);
    await load();
  } catch (e) { toast(e.message || "Couldn't verify predictions.", "error"); } finally { setBusy(btn, false); icons(btn); }
}

for (const id of ["#ac-city", "#ac-model", "#ac-horizon", "#ac-status"]) $(id).addEventListener("change", load);
$("#acc-verify").addEventListener("click", verifyNow);

await boot(async () => {
  try {
    const [c, cities] = await Promise.all([api("/api/config"), api("/api/cities/supported")]);
    cfg = c;
    $("#ac-city").innerHTML = `<option value="">All cities</option>${cities.cities.filter((x) => x.ml_enabled).map((x) => `<option value="${esc(x.slug)}">${esc(x.name)}</option>`).join("")}`;
    $("#ac-model").innerHTML = `<option value="">All models</option>${MODEL_ORDER.map((m) => `<option value="${m}">${esc(modelLabel(m))}</option>`).join("")}`;
    $("#ac-horizon").innerHTML = `<option value="">All horizons</option>${[1, 3, 6, 12, 24].map((h) => `<option value="${h}">${h} h</option>`).join("")}`;
  } catch (e) { if (!isAbort(e)) toast("Couldn't load filter options.", "warn"); }
  await load();
}, { needsLocation: false });
on("units", () => { if (data) { renderKpis(); renderCharts(); renderTable(); } });
on("theme", () => { if (data) renderCharts(); });
icons();
