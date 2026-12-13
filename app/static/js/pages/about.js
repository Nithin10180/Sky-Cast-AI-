import { api, isAbort } from "../core/api.js";
import { boot } from "../core/shell.js";
import { esc, fmtDate, fmtDelta, isNum, modelLabel } from "../core/format.js";
import { $, emptyState, icons, setHtml, showError, skeleton } from "../core/ui.js";
import { MODEL_ORDER } from "../core/evalview.js";

function renderCities(d) {
  const mlCities = d.cities.filter((c) => c.ml_enabled), others = d.cities.filter((c) => !c.ml_enabled);
  const row = (c) => `<li class="between row" style="justify-content:space-between;padding:8px 0;border-bottom:1px solid var(--border)"><span>${esc(c.name)} <span class="faint small">${esc(c.state)}</span></span>
    ${c.ml_trained ? `<span class="badge ml">ML trained</span>` : c.ml_enabled ? `<span class="badge warn">Model not trained</span>` : `<span class="badge">Live weather only</span>`}</li>`;
  setHtml($("#about-cities"), `<ul>${mlCities.map(row).join("")}${others.map(row).join("")}</ul><p class="xs faint" style="margin-top:10px">${esc(d.note)} Live weather, forecasts, air quality and history work for any place on Earth.</p>`);
}

function renderResults(m) {
  if (!m.trained) { setHtml($("#about-results"), emptyState("flask-conical", "ML model not trained", m.message || "Measured results appear after the first offline training run.")); return; }
  const slugs = [...new Set(m.rows.map((r) => r.city))];
  const lines = slugs.map((slug) => {
    const rows = m.rows.filter((r) => r.city === slug && r.horizon_h === 6), pool = rows.length ? rows : m.rows.filter((r) => r.city === slug && r.horizon_h === Math.min(...m.rows.filter((x) => x.city === slug).map((x) => x.horizon_h)));
    const best = pool.reduce((a, b) => (b.mae < a.mae ? b : a), pool[0]);
    return `<tr><td class="left">${esc(slug.charAt(0).toUpperCase() + slug.slice(1))}</td><td class="left">${esc(modelLabel(best.model))}</td><td>${best.horizon_h} h</td><td>${fmtDelta(best.mae)}</td><td>${fmtDelta(best.persistence_mae)}</td></tr>`;
  }).join("");
  setHtml($("#about-results"), `<div class="table-wrap"><table class="data"><thead><tr><th class="left" scope="col">City</th><th class="left" scope="col">Best model</th><th scope="col">Horizon</th><th scope="col">MAE</th><th scope="col">Persistence</th></tr></thead><tbody>${lines}</tbody></table></div>
    <p class="xs faint" style="margin-top:10px">Lowest test-set MAE at the 6 hour horizon (or the shortest trained horizon). Measured on a chronological test period. <a href="/performance">See every metric</a>.</p>`);
}

await boot(async () => {
  setHtml($("#about-cities"), skeleton.lines(5)); setHtml($("#about-results"), skeleton.lines(3));
  const [c, m] = await Promise.allSettled([api("/api/cities/supported"), api("/api/models/metrics")]);
  if (c.status === "fulfilled") renderCities(c.value); else if (!isAbort(c.reason)) showError($("#about-cities"), c.reason, () => location.reload());
  if (m.status === "fulfilled") renderResults(m.value);
  else if (!isAbort(m.reason)) setHtml($("#about-results"), m.reason.code === "ml_disabled" ? emptyState("brain-circuit", "ML forecasting is switched off", "") : emptyState("triangle-alert", "Couldn't load results", m.reason.message));
}, { needsLocation: false });
icons();
