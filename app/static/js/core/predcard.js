/* One ML prediction rendered as a card. Amber = SkyCast ML, blue = external provider (same meaning everywhere). */
import { esc, fmtClock, fmtDelta, fmtTemp, fmtTempUnit, isNum } from "./format.js";

export function predCard(p, { compact = false } = {}) {
  const diff = isNum(p.provider_forecast_temp_c) ? p.predicted_temp_c - p.provider_forecast_temp_c : null;
  return `<article class="pred-card">
    <div class="p-head"><span>${p.horizon_h === 1 ? "In 1 hour" : `In ${p.horizon_h} hours`}</span><span class="badge ml">${esc(p.model_label)}</span></div>
    <div class="p-temp num">${fmtTempUnit(p.predicted_temp_c, 1)}</div>
    <div class="p-range">Likely ${fmtTemp(p.interval.lower_c, 1)} to ${fmtTemp(p.interval.upper_c, 1)} <span class="faint">(${Math.round(p.interval.level * 100)}% range)</span></div>
    <div class="p-vs"><span class="vs-dot provider"></span>Provider ${fmtTempUnit(p.provider_forecast_temp_c, 1)}${diff === null ? "" : `<span class="faint">${diff >= 0 ? "+" : "−"}${fmtDelta(Math.abs(diff), 1)}</span>`}</div>
    <dl>
      <dt>For</dt><dd>${esc(fmtClock(p.target_time_local))} local</dd>
      <dt>Typical test error</dt><dd>±${fmtDelta(p.evaluation.mae_c, 2)}</dd>
      ${compact ? "" : `<dt>Persistence error</dt><dd>±${fmtDelta(p.evaluation.persistence_mae_c, 2)}</dd><dt>Model version</dt><dd>${esc(p.model_version)}</dd>`}
    </dl></article>`;
}
