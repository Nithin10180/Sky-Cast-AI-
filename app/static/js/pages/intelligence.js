/* SkyCast Intelligence Hub & Dedicated Feature Views controller.
   Supports /intelligence (discovery hub + category tabs) and 12 dedicated routes:
   /intelligence/{adaptive-ai,trust,explainable-ai,scoreboard,planner,assistant,comfort,
                 packing,future-replay,time-machine,anomalies,immersive}. */
import { api, isAbort } from "../core/api.js";
import { boot, closeImmersiveOverlay, openImmersiveOverlay, syncImmersiveOverlayData } from "../core/shell.js";
import { locKey, on, placeLabel, setPreviewScene, state, storage } from "../core/store.js";
import {
  addDays, esc, fmtClock, fmtDate, fmtDateTime, fmtDelta, fmtHour, fmtNum,
  fmtPrecip, fmtTemp, fmtTempUnit, fmtWind, isNum, isoDate, modelLabel,
  precipUnit, windUnit,
} from "../core/format.js";
import { $, $$, banner, download, emptyState, ico, icons, setHtml, showError, skeleton, toast } from "../core/ui.js";
import { alpha, axis, destroyChart, makeChart, palette } from "../core/charts.js";
import { attachSearch } from "../core/search.js";
import {
  ASSISTANT_PROMPTS, COMFORT_NOTE, DEFAULT_COMFORT_PREFS, answerWeatherQuestion,
  computeComfortScore, recommendPacking, scoreActivities,
} from "../core/intelligence_rules.js";

const ROUTE_META = {
  hub: { slug: "hub", path: "/intelligence", category: null, title: "SkyCast Intelligence", sub: "Experience the weather. Understand the prediction. Plan your day.", link: null, linkLabel: null, sourceNote: "Combines live Open-Meteo weather, offline ERA5-trained ML artifacts, and deterministic planning rules (zero LLM APIs).", limitNote: "ML forecasts apply within 25 km of the 5 trained Indian cities; global weather & planning cover worldwide coordinates." },
  "adaptive-ai": { slug: "adaptive-ai", path: "/intelligence/adaptive-ai", category: "Predict & Understand", group: "predict", title: "Adaptive AI", sub: "Automatically chooses the model with the lowest validation MAE for this city and horizon.", link: "/lab", linkLabel: "Open ML Lab", sourceNote: "Offline-trained scikit-learn models evaluated on chronological ERA5 splits; live inputs from Open-Meteo UTC forecast history.", limitNote: "Difference between SkyCast ML and Open-Meteo is forecast divergence, not ground-truth error." },
  trust: { slug: "trust", path: "/intelligence/trust", category: "Predict & Understand", group: "predict", title: "SkyCast Trust", sub: "Calibrated 80% empirical prediction intervals from out-of-sample validation residuals.", link: "/lab", linkLabel: "Open ML Lab", sourceNote: "10th/90th residual quantiles from chronological validation sets; empirical coverage measured once on held-out test splits.", limitNote: "Intervals reflect historical validation spread over 2024–2026 ERA5 data, not guaranteed confidence percentages." },
  "explainable-ai": { slug: "explainable-ai", path: "/intelligence/explainable-ai", category: "Predict & Understand", group: "predict", title: "Explainable AI", sub: "Inspect global feature importances alongside live forecast issuance drivers.", link: "/performance", linkLabel: "Open Model Performance", sourceNote: "Feature importance weights stored during offline training in artifacts/*/metadata.json + live UTC issuance snapshot.", limitNote: "Global importances reflect dataset-wide model structure rather than Shapley attributions per individual hour." },
  scoreboard: { slug: "scoreboard", path: "/intelligence/scoreboard", category: "Predict & Understand", group: "predict", title: "Forecast Scoreboard", sub: "Filter verified and pending ML forecasts, persistence baselines, and test metrics.", link: "/accuracy", linkLabel: "Open Accuracy Log", sourceNote: "Held-out test metrics from artifacts metadata + SQLite/PostgreSQL logged predictions reconciled against ERA5 UTC.", limitNote: "ERA5 verification lags ~5 days. Comparisons containing pending forecasts never show a Verified badge." },
  planner: { slug: "planner", path: "/intelligence/planner", category: "Plan Your Day", group: "plan", title: "Activity Planner", sub: "Recommended & alternative continuous weather windows across 9 outdoor and daily activities.", link: "/hourly", linkLabel: "Open Hourly Forecast", sourceNote: "Deterministic weighted scoring rules evaluated over Open-Meteo 48-hour forecast parameters and sun schedule.", limitNote: "Informational planning guidance only; does not guarantee outdoor safety or replace official weather alerts." },
  assistant: { slug: "assistant", path: "/intelligence/assistant", category: "Plan Your Day", group: "plan", title: "Weather Assistant", sub: "Deterministic rule-based Q&A grounded in live forecasts, planner windows, and ML metadata.", link: "/", linkLabel: "Open Overview", sourceNote: "100% client-side rule engine over live Open-Meteo data and trained model metadata (zero paid LLM APIs).", limitNote: "Supports weather, timing, packing, and ML model questions only; unsupported topics return an explicit notice." },
  comfort: { slug: "comfort", path: "/intelligence/comfort", category: "Plan Your Day", group: "plan", title: "Personal Comfort Score", sub: "Weighted suitability match against customizable temperature, humidity, rain, wind, and daylight bounds.", link: "/settings", linkLabel: "Open Settings", sourceNote: "Weighted user preference scoring stored strictly in browser localStorage['skycast.comfort'].", limitNote: COMFORT_NOTE },
  packing: { slug: "packing", path: "/intelligence/packing", category: "Plan Your Day", group: "plan", title: "Smart Packing Assistant", sub: "Destination weather summary and gear recommendations within Open-Meteo's 7-day horizon.", link: "/daily", linkLabel: "Open 7-Day Forecast", sourceNote: "Open-Meteo Geocoding autocomplete and 7-day daily forecast extremes for chosen travel dates.", limitNote: "Recommendations cover only dates inside Open-Meteo's actual 7-day forecast range." },
  "future-replay": { slug: "future-replay", path: "/intelligence/future-replay", category: "Explore Weather", group: "explore", title: "Future Weather Replay", sub: "Interactive 168-hour forecast timeline playback driving live sky visuals and optional ambience.", link: "/hourly", linkLabel: "Open Hourly Forecast", sourceNote: "One cached Open-Meteo 168h forecast fetch played back strictly inside the browser (zero slider API calls).", limitNote: "Simulated forecast preview only — does not overwrite current conditions, location, or stored predictions." },
  "time-machine": { slug: "time-machine", path: "/intelligence/time-machine", category: "Explore Weather", group: "explore", title: "Weather Time Machine", sub: "Replay historical 24-hour ERA5 reanalysis weather for any past date without modifying live state.", link: "/analytics", linkLabel: "Open Historical Analytics", sourceNote: "Open-Meteo Historical Archive (ERA5 reanalysis, UTC grid; ~5-day publication lag).", limitNote: "ERA5 reanalysis is model-reconstructed atmospheric history, not direct weather station measurements." },
  anomalies: { slug: "anomalies", path: "/intelligence/anomalies", category: "Explore Weather", group: "explore", title: "Weather Anomaly Detection", sub: "Compare recent weather against ERA5 historical distributions, z-scores, and rainfall totals.", link: "/analytics", linkLabel: "Open Historical Analytics", sourceNote: "Open-Meteo Historical Archive (ERA5 UTC) analyzed server-side via pandas/numpy.", limitNote: "Short 90–720 day windows are recent seasonal references only, never 30-year WMO climatological normals." },
  immersive: { slug: "immersive", path: "/intelligence/immersive", category: "Explore Weather", group: "explore", title: "Immersive Weather Mode", sub: "Distraction-free full-viewport atmospheric canvas with live clock, temperature, and audio control.", link: "/", linkLabel: "Open Overview", sourceNote: "Procedural Canvas 2D sky renderer + bundled local open-licensed Web Audio ambience (zero video streams).", limitNote: "Browser fullscreen permission requires user interaction; CSS viewport overlay always remains accessible." },
};

const PATH_TO_VIEW = Object.fromEntries(Object.values(ROUTE_META).map((m) => [m.path, m.slug]));
const HORIZONS = [1, 3, 6, 12, 24];

const appCtx = {
  view: "hub",
  hubCat: "all",
  loc: null,
  current: null,
  forecast: null,
  support: null,
  metricsAll: null,
  modelsCatalog: null,
  config: null,
  cityMetaCache: new Map(),
  livePredict: null,
  livePredictError: null,
  historySummary: null,
  comfortPrefs: loadComfortPrefs(),
  horizon: 6,
  adaptiveMetric: "val_mae",
  explainCity: null,
  explainModel: "random_forest",
  explainHorizon: 6,
  sbCity: "all",
  sbModel: "all",
  sbHorizon: "all",
  plannerAct: "all",
  plannerDuration: 0, // 0 = activity default
  activities: [],
  adaptive: null,
  assistantReply: null,
  packingPlace: null,
  packingDaily: null,
  packingStart: null,
  packingEnd: null,
  replayTimer: null,
  replayIndex: 0,
  replaySpeedMs: 1200,
  replayMode: null,
  tmFrames: [],
  tmDate: null,
  anomalyDays: 90,
  lastAnomalyData: null,
  chartIds: ["intel-adaptive-chart", "intel-trust-chart", "intel-xai-chart", "intel-anom-chart"],
};

function currentSample() {
  const cur = appCtx.current?.current;
  const h0 = appCtx.forecast?.hourly?.[0];
  if (!cur && !h0) return null;
  return { ...(h0 || {}), ...(cur || {}) };
}

function loadComfortPrefs() {
  const saved = storage.ls.get("skycast.comfort", null);
  return saved && typeof saved === "object" ? { ...DEFAULT_COMFORT_PREFS, ...saved } : { ...DEFAULT_COMFORT_PREFS };
}

function saveComfortPrefs(prefs) {
  appCtx.comfortPrefs = { ...DEFAULT_COMFORT_PREFS, ...prefs };
  storage.ls.set("skycast.comfort", appCtx.comfortPrefs);
  if (appCtx.forecast) {
    appCtx.activities = scoreActivities(appCtx.forecast.hourly, appCtx.forecast.daily, appCtx.comfortPrefs, appCtx.plannerDuration || null);
  }
}

function stopPlayback() {
  if (appCtx.replayTimer) {
    clearInterval(appCtx.replayTimer);
    appCtx.replayTimer = null;
  }
}

function destroyAllCharts() {
  for (const id of appCtx.chartIds) {
    const c = document.getElementById(id);
    if (c) destroyChart(c);
  }
}

function archiveMaxDate() {
  const delay = Math.max(Number(appCtx.config?.limits?.archive_delay_days ?? 6), 6);
  return isoDate(addDays(new Date(), -delay));
}

function archiveMinDate() {
  return appCtx.config?.limits?.analytics_earliest_date || "2024-01-01";
}

function resolveViewFromLocation() {
  const clean = window.location.pathname.replace(/\/+$/, "") || "/intelligence";
  if (PATH_TO_VIEW[clean]) return PATH_TO_VIEW[clean];
  const rootView = $("#intel-root")?.dataset?.view;
  return ROUTE_META[rootView] ? rootView : "hub";
}

/* ---------- Lazy Backend Fetchers (only load what active view needs) ---------- */

async function ensureMetricsAll() {
  if (appCtx.metricsAll) return appCtx.metricsAll;
  try {
    appCtx.metricsAll = await api("/api/models/metrics");
  } catch {
    appCtx.metricsAll = { trained: false, rows: [], summary: null };
  }
  return appCtx.metricsAll;
}

async function ensureModelsCatalog() {
  if (appCtx.modelsCatalog) return appCtx.modelsCatalog;
  try {
    appCtx.modelsCatalog = await api("/api/models");
  } catch {
    appCtx.modelsCatalog = { models: [] };
  }
  return appCtx.modelsCatalog;
}

async function ensureConfig() {
  if (appCtx.config) return appCtx.config;
  try {
    appCtx.config = await api("/api/config");
  } catch {
    appCtx.config = { limits: { archive_delay_days: 6, analytics_earliest_date: "2024-01-01" } };
  }
  return appCtx.config;
}

async function ensureCityMeta(slug) {
  if (!slug) return null;
  if (appCtx.cityMetaCache.has(slug)) return appCtx.cityMetaCache.get(slug);
  try {
    const res = await api("/api/models/metrics", { params: { city: slug } });
    appCtx.cityMetaCache.set(slug, res);
    return res;
  } catch {
    return null;
  }
}

async function ensureLivePredict(citySlug) {
  if (!appCtx.loc || !appCtx.support?.supported) return null;
  if (appCtx.livePredict && appCtx.livePredict.city?.slug === citySlug) return appCtx.livePredict;
  try {
    appCtx.livePredict = await api("/api/predict", {
      method: "POST",
      body: {
        latitude: appCtx.loc.lat,
        longitude: appCtx.loc.lon,
        models: ["linear_regression", "decision_tree", "random_forest", "gradient_boosting"],
        horizons: HORIZONS,
        track: false,
      },
    });
    return appCtx.livePredict;
  } catch (err) {
    appCtx.livePredictError = err?.message || "Live ML prediction inputs temporarily unavailable.";
    return null;
  }
}

function renderPlatformStats() {
  const sum = appCtx.metricsAll?.trained ? appCtx.metricsAll.summary : null;
  const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  if (!sum) {
    setTxt("#stat-models", "Unavailable");
    setTxt("#stat-cities", "0");
    setTxt("#stat-rows", "Unavailable");
    setTxt("#stat-horizons", "Unavailable");
    return;
  }
  setTxt("#stat-models", Number(sum.trained_models_count || 0).toLocaleString());
  setTxt("#stat-cities", String(sum.supported_cities_count ?? 0));
  setTxt("#stat-rows", Number(sum.historical_training_records || 0).toLocaleString());
  setTxt("#stat-horizons", Array.isArray(sum.horizons) ? String(sum.horizons.length) : "—");
  const hLbl = $("#stat-horizons")?.nextElementSibling;
  if (hLbl && Array.isArray(sum.horizons)) {
    hLbl.textContent = `Forecast Horizons (${sum.horizons.join("/")}h)`;
  }
}

function computeAdaptive(horizon = appCtx.horizon) {
  const sup = appCtx.support;
  const all = appCtx.metricsAll;
  if (!sup?.supported || !all?.trained) {
    return { supported: false, reason: sup?.reason || "ML predictions unavailable for this coordinate.", horizon_h: horizon, best: null, ranked: [] };
  }
  const slug = sup.city.slug;
  const ranked = (all.rows || [])
    .filter((r) => r.city === slug && r.horizon_h === horizon)
    .sort((a, b) => (a.val_mae ?? a.mae) - (b.val_mae ?? b.mae));
  const best = ranked[0] || null;
  if (!best) {
    return { supported: false, reason: `No trained horizon +${horizon}h metrics found for ${sup.city.name}.`, horizon_h: horizon, best: null, ranked: [] };
  }
  const second = ranked[1];
  const valStr = isNum(best.val_mae) ? `${best.val_mae.toFixed(2)} °C` : `${best.mae.toFixed(2)} °C`;
  const cmpStr = second ? ` (ahead of ${modelLabel(second.model)} at ${(second.val_mae ?? second.mae).toFixed(2)} °C)` : "";
  const rationale = `${modelLabel(best.model)} achieved the lowest chronological validation MAE (${valStr}${isNum(best.n_val) ? ` across ${best.n_val.toLocaleString()} validation hours` : ""})${cmpStr} for ${sup.city.name} at +${horizon}h.`;
  const livePred = appCtx.livePredict?.predictions?.find((p) => p.model === best.model && p.horizon_h === horizon) || null;

  return {
    supported: true,
    citySlug: slug,
    cityName: sup.city.name,
    horizon_h: horizon,
    best,
    ranked,
    rationale,
    livePred,
    issuedFrom: appCtx.livePredict?.issued_from || null,
  };
}

/* ---------- 1. Adaptive AI View ---------- */

async function renderAdaptive() {
  const body = $("#ws-body");
  await Promise.all([ensureMetricsAll(), appCtx.support?.supported ? ensureLivePredict(appCtx.support.city.slug) : Promise.resolve()]);
  if (!appCtx.support?.supported) {
    setHtml(body, `
      ${banner("info", `<strong>Outside trained ML coverage:</strong> ${esc(appCtx.support?.reason || "ML forecasting covers Bengaluru, Hyderabad, Mumbai, Kurnool, and Vijayawada within 25 km.")} Global live weather and Open-Meteo forecasts remain fully active.`)}
      <div class="row" style="margin-top:14px"><a class="btn small primary" href="/lab">Open ML Lab</a></div>`);
    return;
  }
  appCtx.adaptive = computeAdaptive(appCtx.horizon);
  const ad = appCtx.adaptive;
  if (!ad.best) {
    setHtml(body, emptyState("cpu", "Adaptive selection unavailable", ad.reason || "No trained model metrics found."));
    return;
  }
  const lp = ad.livePred;
  const diff = lp && isNum(lp.provider_forecast_temp_c) ? lp.predicted_temp_c - lp.provider_forecast_temp_c : null;
  const issued = ad.issuedFrom;
  const persistenceMae = ad.best.persistence_mae;

  // Include Persistence alongside trained algorithms in comparison table & bar chart
  const chartRows = [
    ...ad.ranked.map((r) => ({
      id: r.model,
      label: modelLabel(r.model),
      isBest: r.model === ad.best.model,
      val_mae: r.val_mae ?? r.mae,
      mae: r.mae,
      rmse: r.rmse,
      skill: r.skill_vs_persistence_pct,
      n_val: r.n_val,
    })),
    {
      id: "persistence",
      label: "Persistence baseline",
      isBest: false,
      val_mae: null,
      mae: persistenceMae,
      rmse: null,
      skill: 0,
      n_val: null,
    },
  ];

  const hSegs = HORIZONS.map((h) => `<button type="button" data-h="${h}" aria-pressed="${h === appCtx.horizon}">+${h}h</button>`).join("");
  const metricBtns = [
    ["val_mae", "Validation MAE"],
    ["mae", "Held-out Test MAE"],
    ["rmse", "Test RMSE"],
    ["skill", "Skill vs Persistence (%)"],
  ].map(([k, lbl]) => `<button type="button" class="chip" data-am="${k}" aria-pressed="${appCtx.adaptiveMetric === k}">${lbl}</button>`).join("");

  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div class="seg" role="group" aria-label="Forecast horizon">${hSegs}</div>
        <span class="badge ml">${appCtx.loc?.name && appCtx.loc.name.toLowerCase() !== ad.cityName.toLowerCase() ? `${esc(appCtx.loc.name)} · ML model: ${esc(ad.cityName)}` : esc(ad.cityName)} · +${ad.horizon_h}h horizon</span>
      </div>
      <div class="replay-meta-grid">
        <div class="intel-stat-card">
          <div class="k">Auto-Selected Model</div>
          <div class="v">${esc(modelLabel(ad.best.model))}</div>
          <div class="xs muted">Issue: ${issued ? fmtDateTime(issued.input_time_local) : "—"} (${issued ? fmtTempUnit(issued.temperature_c, 1) : "—"})</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">SkyCast ML Forecast (Amber)</div>
          <div class="v num" style="color:var(--accent-ml)">${lp ? fmtTempUnit(lp.predicted_temp_c, 1) : "Unavailable"}</div>
          <div class="xs muted">${lp ? `Target: ${fmtDateTime(lp.target_time_local)}` : esc(appCtx.livePredictError || "Stale input")}</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">${appCtx.forecast?.meta?.fallback ? "Provider Forecast (MET Norway Fallback)" : "Open-Meteo Forecast (Blue)"}</div>
          <div class="v num" style="color:var(--accent-provider)">${lp && isNum(lp.provider_forecast_temp_c) ? fmtTempUnit(lp.provider_forecast_temp_c, 1) : "—"}</div>
          <div class="xs muted">${diff !== null ? `ML vs Provider Difference: ${diff >= 0 ? "+" : ""}${fmtDelta(diff, 2)}` : "External provider comparison"}</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Validation &amp; Test Accuracy Error</div>
          <div class="v num">${isNum(ad.best.val_mae) ? fmtDelta(ad.best.val_mae, 2) : fmtDelta(ad.best.mae, 2)} <span class="xs muted">val MAE</span></div>
          <div class="xs muted">Test MAE ${fmtDelta(ad.best.mae, 2)} · RMSE ${fmtDelta(ad.best.rmse, 2)} · Val N=${ad.best.n_val ? Number(ad.best.n_val).toLocaleString() : "—"}</div>
        </div>
      </div>
      ${!lp && appCtx.livePredictError ? banner("warn", `<strong>Live ML inputs unavailable:</strong> ${esc(appCtx.livePredictError)} Offline benchmark metrics and model-selection rationale remain active below.`) : ""}
      ${banner("info", `<strong>Model Selection Rationale:</strong> ${esc(ad.rationale)} · Skill vs persistence: <strong>+${ad.best.skill_vs_persistence_pct.toFixed(1)}%</strong>.`)}
      <div class="row between">
        <div class="row">${metricBtns}</div>
        <span class="xs muted">Amber = Auto-selected model · Blue = benchmark peers</span>
      </div>
      <div class="chart-box" style="height:260px"><canvas id="intel-adaptive-chart" role="img" aria-label="Adaptive AI model metric comparison bar chart"></canvas></div>
      <div style="overflow:auto">
        <table class="data">
          <thead><tr><th>Model (+Persistence)</th><th>Val MAE</th><th>Val N</th><th>Held-out Test MAE</th><th>Test RMSE</th><th>Skill vs Persistence</th></tr></thead>
          <tbody>
            ${chartRows.map((r) => `
              <tr class="${r.isBest ? "row-best" : r.id === "persistence" ? "row-base" : ""}">
                <td><strong>${esc(r.label)}</strong> ${r.isBest ? `<span class="badge ml">Selected</span>` : ""}</td>
                <td class="num">${isNum(r.val_mae) ? `${r.val_mae.toFixed(2)} °C` : "—"}</td>
                <td class="num">${r.n_val ? Number(r.n_val).toLocaleString() : "—"}</td>
                <td class="num">${isNum(r.mae) ? `${r.mae.toFixed(2)} °C` : "—"}</td>
                <td class="num">${isNum(r.rmse) ? `${r.rmse.toFixed(2)} °C` : "—"}</td>
                <td class="num">${r.id === "persistence" ? "0.0% (base)" : `${r.skill >= 0 ? "+" : ""}${r.skill.toFixed(1)}%`}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>`);

  $$("[data-h]", body).forEach((b) => b.addEventListener("click", () => { appCtx.horizon = Number(b.dataset.h); renderAdaptive(); }));
  $$("[data-am]", body).forEach((b) => b.addEventListener("click", () => { appCtx.adaptiveMetric = b.dataset.am; renderAdaptive(); }));

  const p = palette();
  const metric = appCtx.adaptiveMetric;
  const rowsForChart = chartRows.filter((r) => isNum(r[metric]));
  makeChart(document.getElementById("intel-adaptive-chart"), {
    type: "bar",
    data: {
      labels: rowsForChart.map((r) => r.label),
      datasets: [{
        label: { val_mae: "Validation MAE (°C)", mae: "Held-out Test MAE (°C)", rmse: "Test RMSE (°C)", skill: "Skill vs Persistence (%)" }[metric],
        data: rowsForChart.map((r) => +Number(r[metric]).toFixed(3)),
        backgroundColor: rowsForChart.map((r) => (r.isBest ? alpha(p.ml, 0.85) : r.id === "persistence" ? alpha(p.text, 0.35) : alpha(p.provider, 0.7))),
        borderColor: rowsForChart.map((r) => (r.isBest ? p.ml : r.id === "persistence" ? p.text : p.provider)),
        borderWidth: 1,
        borderRadius: 6,
      }],
    },
    options: {
      plugins: { legend: { display: false } },
      scales: { x: { grid: { display: false } }, y: axis(metric === "skill" ? "Skill (%)" : "Error (°C)", { beginAtZero: true }) },
    },
  });
}

/* ---------- 2. SkyCast Trust View ---------- */

async function renderTrust() {
  const body = $("#ws-body");
  await ensureMetricsAll();
  const slug = appCtx.support?.supported ? appCtx.support.city.slug : "bengaluru";
  const isLocal = !!appCtx.support?.supported;
  if (isLocal) await ensureLivePredict(slug);
  const meta = await ensureCityMeta(slug);
  if (!meta) {
    setHtml(body, emptyState("shield-off", "Trust intervals unavailable", "Trained model artifacts were not found."));
    return;
  }
  const ad = isLocal ? computeAdaptive(appCtx.horizon) : null;
  const targetModel = ad?.best?.model || "random_forest";
  const hm = meta.models?.[targetModel]?.horizons?.[String(appCtx.horizon)];
  const iv = hm?.interval;
  const lp = ad?.livePred;
  const testSplit = meta.splits?.test;
  const evalPeriod = testSplit ? `${testSplit.start.slice(0, 10)} to ${testSplit.end.slice(0, 10)}` : "Chronological test split";

  const hasLiveBands = isLocal && !!(appCtx.livePredict?.predictions?.length);
  const horizonBands = meta.horizons.map((h) => {
    const info = meta.models?.[targetModel]?.horizons?.[String(h)];
    const liveH = hasLiveBands ? appCtx.livePredict?.predictions?.find((x) => x.model === targetModel && x.horizon_h === h) : null;
    if (!info) return null;
    if (liveH) {
      return { h, lo: liveH.interval.lower_c, hi: liveH.interval.upper_c, pred: liveH.predicted_temp_c, isOffset: false, info };
    }
    return {
      h,
      lo: +info.interval.lower_offset.toFixed(2),
      hi: +info.interval.upper_offset.toFixed(2),
      pred: null,
      isOffset: true,
      info,
    };
  }).filter(Boolean);
  const offsetMode = !horizonBands.some((b) => !b.isOffset);

  setHtml(body, `
    <div class="stack">
      ${!isLocal
        ? banner("warn", `Location is outside the 25 km trained ML radius — displaying calibrated empirical offset spans for <strong>${esc(meta.city.name)} (${esc(modelLabel(targetModel))})</strong> instead of fabricating a local prediction.`)
        : !lp
          ? banner("warn", `${esc(appCtx.livePredictError || "Live ML point predictions are temporarily unavailable")} — showing calibrated empirical validation-residual offset spans for <strong>${esc(meta.city.name)} (${esc(modelLabel(targetModel))})</strong>.`)
          : ""}
      <div class="row between">
        <div class="seg" role="group" aria-label="Horizon">${HORIZONS.map((h) => `<button type="button" data-th="${h}" aria-pressed="${h === appCtx.horizon}">+${h}h</button>`).join("")}</div>
        <span class="badge provider">${esc(meta.city.name)} · ${esc(modelLabel(targetModel))}</span>
      </div>
      <div class="replay-meta-grid">
        <div class="intel-stat-card">
          <div class="k">Predicted Temp &amp; 80% Range</div>
          <div class="v num" style="color:var(--accent-ml)">${lp ? `${fmtTempUnit(lp.predicted_temp_c, 1)}` : "Residual Offset"}</div>
          <div class="xs muted">Bounds: ${lp ? `${fmtTempUnit(lp.interval.lower_c, 1)} to ${fmtTempUnit(lp.interval.upper_c, 1)}` : iv ? `[${iv.lower_offset.toFixed(2)}, +${iv.upper_offset.toFixed(2)}] °C` : "—"}</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Nominal vs Actual Historical Coverage</div>
          <div class="v num">${iv ? `${(iv.empirical_test_coverage * 100).toFixed(1)}%` : "—"} <span class="xs muted">(target 80.0%)</span></div>
          <div class="xs muted">Measured on held-out test observations</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Sample Count &amp; Eval Period</div>
          <div class="v num">${iv ? Number(iv.n_calibration).toLocaleString() : "—"} <span class="xs muted">val rows</span></div>
          <div class="xs muted">${esc(evalPeriod)} (${hm ? Number(hm.metrics.test.n).toLocaleString() : "—"} test)</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Historical Test MAE</div>
          <div class="v num">${hm ? `${hm.metrics.test.mae.toFixed(2)} °C` : "—"}</div>
          <div class="xs muted">RMSE: ${hm ? `${hm.metrics.test.rmse.toFixed(2)} °C` : "—"} · R²: ${hm ? hm.metrics.test.r2.toFixed(3) : "—"}</div>
        </div>
      </div>
      <div>
        <div class="panel-head"><h3>${offsetMode ? "Calibrated Validation-Residual Offset Span (°C around point forecast)" : "Horizontal Temperature Interval Range (°C across horizons)"}</h3><span class="sub">10th–90th empirical validation-residual span</span></div>
        <div class="chart-box" style="height:240px"><canvas id="intel-trust-chart" role="img" aria-label="Horizontal temperature prediction range visualization"></canvas></div>
      </div>
      ${banner("info", "<strong>Interval vs Error vs Accuracy:</strong> A <em>prediction interval</em> estimates where 80% of future outcomes typically land around a point forecast; <em>historical MAE</em> is average past error in °C; regression tasks report MAE/RMSE/R² and skill vs persistence rather than an invented confidence %.")}
      <div style="overflow:auto">
        <table class="data">
          <thead><tr><th>Horizon</th><th>${offsetMode ? "Lower Offset" : "Lower Bound"}</th><th>Predicted Point</th><th>${offsetMode ? "Upper Offset" : "Upper Bound"}</th><th>Actual Test Coverage</th><th>Calibration N</th><th>Test MAE</th></tr></thead>
          <tbody>
            ${horizonBands.map((b) => `
              <tr class="${b.h === appCtx.horizon ? "row-best" : ""}">
                <td class="num">+${b.h}h</td>
                <td class="num">${b.isOffset ? `${b.lo >= 0 ? "+" : ""}${fmtDelta(b.lo, 2)}` : fmtTempUnit(b.lo, 1)}</td>
                <td class="num" style="color:var(--accent-ml)">${b.pred !== null ? fmtTempUnit(b.pred, 1) : "—"}</td>
                <td class="num">${b.isOffset ? `${b.hi >= 0 ? "+" : ""}${fmtDelta(b.hi, 2)}` : fmtTempUnit(b.hi, 1)}</td>
                <td class="num">${(b.info.interval.empirical_test_coverage * 100).toFixed(1)}%</td>
                <td class="num">${Number(b.info.interval.n_calibration || 0).toLocaleString()}</td>
                <td class="num">${b.info.metrics.test.mae.toFixed(2)} °C</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
    </div>`);

  $$("[data-th]", body).forEach((b) => b.addEventListener("click", () => { appCtx.horizon = Number(b.dataset.th); renderTrust(); }));

  const p = palette();
  makeChart(document.getElementById("intel-trust-chart"), {
    type: "bar",
    data: {
      labels: horizonBands.map((b) => `+${b.h}h`),
      datasets: [{
        label: offsetMode ? "80% Empirical Offset Span (°C)" : "80% Empirical Temperature Range (°C)",
        data: horizonBands.map((b) => [b.lo, b.hi]),
        backgroundColor: horizonBands.map((b) => (b.h === appCtx.horizon ? alpha(p.ml, 0.72) : alpha(p.provider, 0.45))),
        borderColor: horizonBands.map((b) => (b.h === appCtx.horizon ? p.ml : p.provider)),
        borderWidth: 1.5,
        borderRadius: 6,
        borderSkipped: false,
      }],
    },
    options: {
      indexAxis: "y",
      plugins: { legend: { display: false } },
      scales: {
        x: axis(offsetMode ? "Validation Residual Offset (°C)" : "Temperature Range (°C)"),
        y: { grid: { display: false } },
      },
    },
  });
}

/* ---------- 3. Explainable AI View ---------- */

async function renderExplainable() {
  const body = $("#ws-body");
  await Promise.all([ensureMetricsAll(), ensureModelsCatalog(), appCtx.support?.supported ? ensureLivePredict(appCtx.support.city.slug) : Promise.resolve()]);
  const availCities = Object.keys(appCtx.metricsAll?.model_versions || { bengaluru: "1" });
  if (!appCtx.explainCity || !availCities.includes(appCtx.explainCity)) {
    appCtx.explainCity = appCtx.support?.supported ? appCtx.support.city.slug : availCities[0] || "bengaluru";
  }
  const meta = await ensureCityMeta(appCtx.explainCity);
  if (!meta) {
    setHtml(body, emptyState("bar-chart-3", "Feature importance unavailable", "Model metadata could not be loaded."));
    return;
  }
  const models = Object.keys(meta.models || {});
  if (!models.includes(appCtx.explainModel)) appCtx.explainModel = models.includes("random_forest") ? "random_forest" : models[0];
  const hm = meta.models?.[appCtx.explainModel]?.horizons?.[String(appCtx.explainHorizon)];
  const fi = hm?.feature_importance?.items?.slice(0, 12) || [];
  const issued = appCtx.support?.supported && appCtx.livePredict?.issued_from ? appCtx.livePredict.issued_from : null;
  const catInfo = (appCtx.modelsCatalog?.models || []).find((m) => m.id === appCtx.explainModel);
  const cur = currentSample();

  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div class="row">
          <select id="xai-city" aria-label="Trained city">
            ${availCities.map((c) => `<option value="${esc(c)}" ${c === appCtx.explainCity ? "selected" : ""}>${esc(c[0].toUpperCase() + c.slice(1))}</option>`).join("")}
          </select>
          <select id="xai-model" aria-label="Algorithm">
            ${models.map((m) => `<option value="${esc(m)}" ${m === appCtx.explainModel ? "selected" : ""}>${esc(modelLabel(m))}</option>`).join("")}
          </select>
          <select id="xai-horizon" aria-label="Horizon">
            ${meta.horizons.map((h) => `<option value="${h}" ${h === appCtx.explainHorizon ? "selected" : ""}>+${h}h ahead</option>`).join("")}
          </select>
        </div>
        <span class="badge ml">${esc(hm?.feature_importance?.method || "Global feature importance")}</span>
      </div>

      <div class="chart-box" style="height:310px"><canvas id="intel-xai-chart" role="img" aria-label="Top feature importances bar chart"></canvas></div>

      <div class="replay-meta-grid">
        <div class="intel-stat-card">
          <div class="k">Global Feature Importance (Trained Model)</div>
          <p class="small">${esc(catInfo?.summary || "Dataset-wide ranking of the lag, rolling mean/std, pressure tendency, and diurnal cyclical inputs driving temperature-change predictions.")}</p>
        </div>
        <div class="intel-stat-card">
          <div class="k">Individual Forecast Issuance Context (Live Inputs)</div>
          <p class="small">${issued
            ? `Anchor T = <strong>${fmtTempUnit(issued.temperature_c, 1)}</strong> at ${fmtDateTime(issued.input_time_local)}. Model adds predicted <em>ΔT</em> onto this anchor using recent 1h–168h UTC lags.`
            : "Current city is outside the 5 ML cities; global feature structure is shown above."}</p>
          ${cur ? `<div class="xs muted" style="margin-top:4px">Live conditions: ${fmtTempUnit(cur.temperature_c, 1)} · Humidity ${cur.humidity_pct ?? "—"}% · Pressure ${cur.pressure_hpa ?? "—"} hPa · Wind ${fmtWind(cur.wind_speed_kmh)} ${windUnit()} · Cloud ${cur.cloud_cover_pct ?? "—"}%</div>` : ""}
        </div>
      </div>

      <details class="explain">
        <summary>For Everyday Users: How to read these model drivers <i data-lucide="chevron-down" class="icon"></i></summary>
        <div class="ex-body">
          <p><strong>Hour of day (<code>hour_sin</code> / <code>hour_cos</code>) &amp; lags (<code>temp_lag_*</code>):</strong> Daily heating and cooling follow the sun and recent momentum. Predicting how many degrees temperatures change over +${appCtx.explainHorizon}h works better than memorizing absolute temperature alone.</p>
        </div>
      </details>
      <details class="explain">
        <summary>For Technical Reviewers: Leakage control, 37-feature schema &amp; artifacts <i data-lucide="chevron-down" class="icon"></i></summary>
        <div class="ex-body">
          <p><strong>Methodology:</strong> Models are trained offline on 2 years of hourly ERA5 UTC reanalysis (<strong>${(meta.features || []).length}</strong> strictly causal features computed at issue time only, 24h purged chronological splits, walk-forward CV, SHA-256 manifest verification). All figures reflect precomputed metadata with zero expensive SHAP/permutation runtime overhead.</p>
          <p><a href="/performance">Inspect full evaluation charts &amp; SHAP-free metrics tables in Model Performance</a></p>
        </div>
      </details>
    </div>`);

  $("#xai-city")?.addEventListener("change", (e) => { appCtx.explainCity = e.target.value; renderExplainable(); });
  $("#xai-model")?.addEventListener("change", (e) => { appCtx.explainModel = e.target.value; renderExplainable(); });
  $("#xai-horizon")?.addEventListener("change", (e) => { appCtx.explainHorizon = Number(e.target.value); renderExplainable(); });

  const p = palette();
  makeChart(document.getElementById("intel-xai-chart"), {
    type: "bar",
    data: {
      labels: fi.map((x) => x.feature),
      datasets: [{
        label: hm?.feature_importance?.method === "standardized_coefficient_abs" ? "|Standardized coeff.|" : "Relative importance",
        data: fi.map((x) => +Number(x.importance).toFixed(4)),
        backgroundColor: alpha(p.ml, 0.74),
        borderColor: p.ml,
        borderWidth: 1,
        borderRadius: 6,
      }],
    },
    options: {
      indexAxis: "y",
      scales: { x: axis("Importance weight", { beginAtZero: true }), y: { grid: { display: false } } },
      plugins: { legend: { display: false } },
    },
  });
}

/* ---------- 4. Forecast Scoreboard View ---------- */

async function renderScoreboard() {
  const body = $("#ws-body");
  await ensureMetricsAll();
  if (!appCtx.historySummary) {
    try {
      appCtx.historySummary = await api("/api/predictions/history", { params: { limit: 200 } });
    } catch {
      appCtx.historySummary = { items: [], summary: null };
    }
  }
  const allRows = appCtx.metricsAll?.rows || [];
  const cities = Array.from(new Set(allRows.map((r) => r.city))).sort();
  const models = Array.from(new Set(allRows.map((r) => r.model)));

  const filtered = allRows.filter((r) =>
    (appCtx.sbCity === "all" || r.city === appCtx.sbCity)
    && (appCtx.sbModel === "all" || r.model === appCtx.sbModel)
    && (appCtx.sbHorizon === "all" || r.horizon_h === Number(appCtx.sbHorizon)),
  );

  const allTracked = appCtx.historySummary?.items || [];
  const filteredTracked = allTracked.filter((x) =>
    (appCtx.sbCity === "all" || x.city === appCtx.sbCity)
    && (appCtx.sbModel === "all" || x.model === appCtx.sbModel)
    && (appCtx.sbHorizon === "all" || x.horizon_h === Number(appCtx.sbHorizon)),
  );
  const verifiedTracked = filteredTracked.filter((r) => r.status === "verified");
  const pendingTracked = filteredTracked.filter((r) => r.status === "pending");

  const refCityMeta = appCtx.sbCity !== "all" ? await ensureCityMeta(appCtx.sbCity) : await ensureCityMeta(cities[0]);
  const evalRange = refCityMeta?.splits?.test ? `${refCityMeta.splits.test.start.slice(0, 10)} to ${refCityMeta.splits.test.end.slice(0, 10)}` : "2026-08-20 to 2026-12-06";
  const allTrackedVerified = verifiedTracked.length > 0 && pendingTracked.length === 0;

  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div class="row">
          <select id="sb-city" aria-label="Filter city">
            <option value="all" ${appCtx.sbCity === "all" ? "selected" : ""}>All ML cities (${cities.length})</option>
            ${cities.map((c) => `<option value="${esc(c)}" ${appCtx.sbCity === c ? "selected" : ""}>${esc(c[0].toUpperCase() + c.slice(1))}</option>`).join("")}
          </select>
          <select id="sb-model" aria-label="Filter model">
            <option value="all" ${appCtx.sbModel === "all" ? "selected" : ""}>All models</option>
            ${models.map((m) => `<option value="${esc(m)}" ${appCtx.sbModel === m ? "selected" : ""}>${esc(modelLabel(m))}</option>`).join("")}
          </select>
          <select id="sb-horizon" aria-label="Filter horizon">
            <option value="all" ${appCtx.sbHorizon === "all" ? "selected" : ""}>All horizons</option>
            ${HORIZONS.map((h) => `<option value="${h}" ${String(appCtx.sbHorizon) === String(h) ? "selected" : ""}>+${h}h</option>`).join("")}
          </select>
        </div>
        <span class="badge ${allTrackedVerified ? "ok" : "warn"}">${allTrackedVerified ? "Live Subset Reconciled" : pendingTracked.length ? `Live Tracking: ${pendingTracked.length} Pending` : "Held-Out Test Benchmark"}</span>
      </div>

      <div class="replay-meta-grid">
        <div class="intel-stat-card">
          <div class="k">Matched Live Tracked Records</div>
          <div class="v num">${filteredTracked.length}</div>
          <div class="xs muted">${verifiedTracked.length} ERA5-verified · ${pendingTracked.length} pending</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Live Tracked Reconciliation Status</div>
          <div class="v" style="font-size:1.15rem">${verifiedTracked.length ? `Verified MAE available (${verifiedTracked.length})` : "Insufficient verified live records"}</div>
          <div class="xs muted">${verifiedTracked.length ? "Scored against delayed ERA5 target" : "Wait for target time + 5d archive lag & reconcile"}</div>
        </div>
        <div class="intel-stat-card">
          <div class="k">Held-Out Test Eval Period</div>
          <div class="v" style="font-size:1.12rem">${esc(evalRange)}</div>
          <div class="xs muted">Reference: Open-Meteo ERA5 UTC reanalysis</div>
        </div>
      </div>

      ${!verifiedTracked.length ? banner("info", `No verified live-tracked records match this filter yet (${pendingTracked.length} pending target verification). Showing verified offline chronological test-set metrics (${filtered.length} model-horizon evaluations).`) : ""}

      <div style="overflow:auto">
        <table class="data">
          <thead><tr><th>City</th><th>Model</th><th>Horizon</th><th>MAE</th><th>MSE</th><th>RMSE</th><th>Persistence MAE</th><th>Skill %</th></tr></thead>
          <tbody>
            ${filtered.slice(0, 40).map((r) => `
              <tr>
                <td>${esc(r.city[0].toUpperCase() + r.city.slice(1))}</td>
                <td>${esc(r.model_label)}</td>
                <td class="num">+${r.horizon_h}h</td>
                <td class="num" style="color:var(--accent-ml)">${r.mae.toFixed(2)} °C</td>
                <td class="num">${r.mse.toFixed(2)} °C²</td>
                <td class="num">${r.rmse.toFixed(2)} °C</td>
                <td class="num">${r.persistence_mae.toFixed(2)} °C</td>
                <td class="num">${r.skill_vs_persistence_pct >= 0 ? "+" : ""}${r.skill_vs_persistence_pct.toFixed(1)}%</td>
              </tr>`).join("") || `<tr><td colspan="8" class="muted">No test rows match the selected filters.</td></tr>`}
          </tbody>
        </table>
      </div>
    </div>`);

  $("#sb-city")?.addEventListener("change", (e) => { appCtx.sbCity = e.target.value; renderScoreboard(); });
  $("#sb-model")?.addEventListener("change", (e) => { appCtx.sbModel = e.target.value; renderScoreboard(); });
  $("#sb-horizon")?.addEventListener("change", (e) => { appCtx.sbHorizon = e.target.value; renderScoreboard(); });
}

/* ---------- 5. Activity Planner View ---------- */

function renderPlanner() {
  const body = $("#ws-body");
  if (!appCtx.forecast?.hourly?.length) {
    setHtml(body, emptyState("compass", "Hourly forecast unavailable", "Load forecast data to compute recommended activity windows."));
    return;
  }
  appCtx.activities = scoreActivities(appCtx.forecast.hourly, appCtx.forecast.daily, appCtx.comfortPrefs, appCtx.plannerDuration || null);
  const items = appCtx.activities;
  const focused = appCtx.plannerAct === "all" ? items[0] : (items.find((a) => a.id === appCtx.plannerAct) || items[0]);
  const actButtons = [
    `<button type="button" class="chip" data-pact="all" aria-pressed="${appCtx.plannerAct === "all"}">All 9 Activities</button>`,
    ...items.map((a) => `<button type="button" class="chip" data-pact="${esc(a.id)}" aria-pressed="${appCtx.plannerAct === a.id}">${ico(a.icon)} ${esc(a.label)}</button>`),
  ].join("");
  const durBtns = [
    [0, "Default"],
    [1, "1h"],
    [2, "2h"],
    [3, "3h"],
  ].map(([d, lbl]) => `<button type="button" data-pdur="${d}" aria-pressed="${appCtx.plannerDuration === d}">${lbl}</button>`).join("");

  const spotlightHtml = focused ? `
    <div class="glass tight" style="border-color:color-mix(in srgb, var(--good) 40%, var(--border))">
      <div class="row between" style="margin-bottom:8px">
        <div>
          <strong>${ico(focused.icon)} ${esc(focused.label)} Spotlight</strong>
          <span class="xs muted" style="margin-left:8px">Duration: ${appCtx.plannerDuration ? `${appCtx.plannerDuration}h` : esc(focused.durationLabel)} · Ideal: ${esc(focused.preferredDesc)}</span>
        </div>
        <span class="badge ${focused.statusTone} num">${focused.score}/100 · ${esc(focused.status)}</span>
      </div>
      <div class="replay-meta-grid">
        <div class="intel-stat-card"><div class="k">Recommended Window</div><div class="v" style="font-size:1.08rem">${esc(focused.windowLabel)}</div><div class="xs muted">${esc(focused.reason)}</div></div>
        <div class="intel-stat-card"><div class="k">Alternative Windows</div>
          ${focused.altWindows?.length ? focused.altWindows.map((w) => `<div class="xs">• <strong>${esc(w.windowLabel)}</strong> (${w.score}/100)</div>`).join("") : `<div class="xs muted">None needed within 48h</div>`}
        </div>
      </div>
      <div style="margin-top:12px">
        <div class="xs muted" style="margin-bottom:6px">Next 24h Hourly Suitability Strip (${esc(focused.label)})</div>
        <div class="hourly-suit-strip">
          ${(focused.hourlyScores || []).slice(0, 12).map((h) => `
            <div class="hourly-suit-cell">
              <span class="muted">${esc(fmtHour(h.time))}</span>
              <strong class="num" style="color:${h.score >= 78 ? "var(--good)" : h.score >= 58 ? "var(--warn)" : "var(--bad)"}">${h.score}</strong>
              <span class="xs muted num">${fmtTemp(h.temp_c, 0)} · ${Math.round(h.pop_pct || 0)}%</span>
            </div>`).join("")}
        </div>
      </div>
    </div>` : "";

  const visibleCards = appCtx.plannerAct === "all" ? items : items.filter((a) => a.id === appCtx.plannerAct);

  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div class="row">${actButtons}</div>
        <div class="row">
          <span class="xs muted">Window duration:</span>
          <div class="seg" role="group" aria-label="Activity duration">${durBtns}</div>
        </div>
      </div>
      ${spotlightHtml}
      <div class="activity-grid">
        ${visibleCards.map((a) => `
          <div class="activity-card">
            <div class="row between">
              <strong>${ico(a.icon)} ${esc(a.label)}</strong>
              <span class="badge ${a.statusTone} num">${a.score}/100 · ${esc(a.status)}</span>
            </div>
            <div class="xs muted">Duration: ${appCtx.plannerDuration ? `${appCtx.plannerDuration}h` : esc(a.durationLabel)} · ${esc(a.preferredDesc)}</div>
            <div class="small"><strong>Best:</strong> ${esc(a.windowLabel)}</div>
            ${a.altWindows?.length ? `<div class="xs muted">Alt: ${esc(a.altWindows[0].windowLabel)} (${a.altWindows[0].score}/100)</div>` : ""}
            <div class="xs muted">${esc(a.reason)}</div>
            <div class="xs faint">Rule basis: ${esc(a.topFactor)}</div>
          </div>`).join("")}
      </div>
    </div>`);

  $$("[data-pact]", body).forEach((b) => b.addEventListener("click", () => { appCtx.plannerAct = b.dataset.pact; renderPlanner(); }));
  $$("[data-pdur]", body).forEach((b) => b.addEventListener("click", () => { appCtx.plannerDuration = Number(b.dataset.pdur); renderPlanner(); }));
}

/* ---------- 6. Weather Assistant View ---------- */

async function renderAssistant() {
  const body = $("#ws-body");
  await ensureMetricsAll();
  if (appCtx.support?.supported && !appCtx.livePredict) await ensureLivePredict(appCtx.support.city.slug);
  appCtx.adaptive = computeAdaptive(appCtx.horizon);
  const cur = currentSample();
  const reply = appCtx.assistantReply || answerWeatherQuestion(ASSISTANT_PROMPTS[0], {
    placeName: placeLabel(appCtx.loc),
    current: cur,
    forecast: appCtx.forecast,
    activities: appCtx.activities,
    adaptive: appCtx.adaptive,
    mlSupport: appCtx.support,
  });

  setHtml(body, `
    <div class="stack">
      ${banner("info", "Supports structured weather, clothing, outdoor timing, and SkyCast ML questions only (deterministic zero-LLM rules, not a general-purpose generative chatbot).")}
      <div class="replay-meta-grid">
        <div class="intel-stat-card"><div class="k">Live Temperature</div><div class="v num">${cur ? fmtTempUnit(cur.temperature_c, 1) : "—"}</div><div class="xs muted">${esc(cur?.weather?.description || "—")}</div></div>
        <div class="intel-stat-card"><div class="k">Wind / Humidity</div><div class="v num">${cur ? `${fmtWind(cur.wind_speed_kmh)} ${windUnit()}` : "—"}</div><div class="xs muted">Humidity: ${cur?.humidity_pct ?? "—"}%</div></div>
        <div class="intel-stat-card"><div class="k">Active Adaptive Model</div><div class="v" style="font-size:1.15rem">${appCtx.adaptive?.best ? esc(modelLabel(appCtx.adaptive.best.model)) : "Outside 25 km"}</div><div class="xs muted">Source: Open-Meteo + artifacts metadata</div></div>
      </div>
      <form class="assistant-form" id="assistant-form">
        <label class="visually-hidden" for="assistant-input">Ask SkyCast Weather Assistant</label>
        <input id="assistant-input" type="text" placeholder="Ask about rain, timing, photography, clothing, or ML models…" autocomplete="off">
        <button class="btn primary small" type="submit">Ask Assistant</button>
      </form>
      <div class="assistant-chips">
        ${ASSISTANT_PROMPTS.map((q) => `<button type="button" class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join("")}
      </div>
      <div class="assistant-reply" id="assistant-out">
        <div class="row between">
          <strong>${esc(reply.title)}</strong>
          <span class="badge ${reply.supported ? "ok" : "warn"}">${reply.supported ? "Matched" : "Unsupported Topic"}</span>
        </div>
        <p>${esc(reply.answer)}</p>
        <p class="xs muted">${esc(reply.disclaimer)}</p>
      </div>
    </div>`);

  const ask = (q) => {
    appCtx.assistantReply = answerWeatherQuestion(q, {
      placeName: placeLabel(appCtx.loc),
      current: currentSample(),
      forecast: appCtx.forecast,
      activities: appCtx.activities,
      adaptive: appCtx.adaptive,
      mlSupport: appCtx.support,
    });
    renderAssistant();
    const inp = $("#assistant-input");
    if (inp) inp.value = q;
  };
  $("#assistant-form")?.addEventListener("submit", (e) => { e.preventDefault(); ask($("#assistant-input")?.value || ""); });
  $$("[data-q]", body).forEach((b) => b.addEventListener("click", () => ask(b.dataset.q)));
}

/* ---------- 7. Personal Comfort Score View ---------- */

function renderComfort() {
  const body = $("#ws-body");
  const p = appCtx.comfortPrefs;
  const live = computeComfortScore(currentSample(), p);
  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div>
          <div class="small muted">Current suitability for your saved preferences</div>
          <div class="pt-temp num">${live.score !== null ? `${live.score}/100` : "—"} <span class="badge ${live.score >= 80 ? "ok" : live.score >= 60 ? "warn" : "bad"}">${esc(live.band)}</span></div>
        </div>
        <button class="btn small ghost" type="button" id="comfort-reset">Reset defaults</button>
      </div>
      <ul class="split-list small muted">${live.reasons.map((r) => `<li>• ${esc(r)}</li>`).join("")}</ul>
      <div class="comfort-grid">
        <label class="comfort-field">
          <span class="small">Min preferred temp: <strong class="num">${fmtTempUnit(p.tempMinC)}</strong></span>
          <input type="range" id="c-tmin" min="0" max="32" step="1" value="${p.tempMinC}">
        </label>
        <label class="comfort-field">
          <span class="small">Max preferred temp: <strong class="num">${fmtTempUnit(p.tempMaxC)}</strong></span>
          <input type="range" id="c-tmax" min="10" max="42" step="1" value="${p.tempMaxC}">
        </label>
        <label class="comfort-field">
          <span class="small">Max humidity: <strong class="num">${p.humidityMaxPct}%</strong></span>
          <input type="range" id="c-hum" min="35" max="95" step="1" value="${p.humidityMaxPct}">
        </label>
        <label class="comfort-field">
          <span class="small">Max wind: <strong class="num">${fmtWind(p.windMaxKmh)} ${windUnit()}</strong></span>
          <input type="range" id="c-wind" min="5" max="50" step="1" value="${p.windMaxKmh}">
        </label>
        <label class="comfort-field">
          <span class="small">Rain tolerance</span>
          <select id="c-rain">
            <option value="none" ${p.rainTolerance === "none" ? "selected" : ""}>Strict dry only</option>
            <option value="light" ${p.rainTolerance === "light" ? "selected" : ""}>Light drizzle tolerant</option>
            <option value="moderate" ${p.rainTolerance === "moderate" ? "selected" : ""}>Moderate rain tolerant</option>
          </select>
        </label>
        <label class="comfort-field check">
          <input type="checkbox" id="c-day" ${p.daylightOnly ? "checked" : ""}>
          <span>Prefer daylight hours</span>
        </label>
      </div>
      <div class="row"><a class="btn small" href="/intelligence/planner">Apply preferences in Activity Planner</a></div>
    </div>`);

  const sync = () => {
    const tMin = Number($("#c-tmin").value);
    const tMax = Math.max(tMin + 1, Number($("#c-tmax").value));
    saveComfortPrefs({
      tempMinC: tMin,
      tempMaxC: tMax,
      humidityMaxPct: Number($("#c-hum").value),
      windMaxKmh: Number($("#c-wind").value),
      rainTolerance: $("#c-rain").value,
      daylightOnly: $("#c-day").checked,
    });
    renderComfort();
  };
  ["#c-tmin", "#c-tmax", "#c-hum", "#c-wind", "#c-rain", "#c-day"].forEach((id) => $(id)?.addEventListener("change", sync));
  $("#comfort-reset")?.addEventListener("click", () => { saveComfortPrefs(DEFAULT_COMFORT_PREFS); renderComfort(); });
}

/* ---------- 8. Smart Packing Assistant View ---------- */

function renderPacking() {
  const body = $("#ws-body");
  const place = appCtx.packingPlace || appCtx.loc;
  const daily = appCtx.packingDaily || appCtx.forecast?.daily || [];
  const minD = daily[0]?.date || isoDate(new Date());
  const maxD = daily[daily.length - 1]?.date || isoDate(addDays(new Date(), 6));
  const startD = appCtx.packingStart && appCtx.packingStart >= minD && appCtx.packingStart <= maxD ? appCtx.packingStart : minD;
  const endD = appCtx.packingEnd && appCtx.packingEnd >= startD && appCtx.packingEnd <= maxD ? appCtx.packingEnd : daily[Math.min(2, daily.length - 1)]?.date || maxD;
  const res = recommendPacking(daily, startD, endD);

  setHtml(body, `
    <div class="stack packing-form">
      <div class="row">
        <div class="field" style="flex:1 1 240px">
          <label class="small muted" for="pack-dest">Destination (7-day coverage: ${esc(minD)} to ${esc(maxD)})</label>
          <div class="search">
            <i data-lucide="search" class="icon search-icon"></i>
            <input id="pack-dest" type="search" value="" placeholder="Current: ${esc(placeLabel(place))} — type to pick another city…" autocomplete="off" aria-expanded="false" aria-controls="pack-list">
            <div class="suggest" id="pack-list" role="listbox" hidden></div>
          </div>
        </div>
        <label class="small muted" style="display:grid;gap:4px">
          <span>Start date</span>
          <input type="date" id="pack-start" min="${esc(minD)}" max="${esc(maxD)}" value="${esc(startD)}">
        </label>
        <label class="small muted" style="display:grid;gap:4px">
          <span>End date</span>
          <input type="date" id="pack-end" min="${esc(minD)}" max="${esc(maxD)}" value="${esc(endD)}">
        </label>
      </div>
      <div class="replay-meta-grid">
        <div class="intel-stat-card"><div class="k">Destination</div><div class="v" style="font-size:1.12rem">${esc(placeLabel(place))}</div><div class="xs muted">${res.daysCovered} day(s) in range</div></div>
        <div class="intel-stat-card"><div class="k">Expected Temperature Range</div><div class="v num">${isNum(res.minTempC) ? `${fmtTempUnit(res.minTempC, 0)} – ${fmtTempUnit(res.maxTempC, 0)}` : "—"}</div><div class="xs muted">Daily lows &amp; highs</div></div>
        <div class="intel-stat-card"><div class="k">Peak Rain Chance / Volume</div><div class="v num">${isNum(res.maxRainProbPct) ? `${Math.round(res.maxRainProbPct)}%` : "—"}</div><div class="xs muted">Total: ${fmtPrecip(res.totalPrecipMm)} ${precipUnit()}</div></div>
      </div>
      <div class="packing-list">
        ${res.items.map((it) => `
          <div class="packing-item">
            <div class="packing-item-head"><span>${esc(it.item)}</span><span class="badge ${it.priority === "Essential" ? "ml" : "provider"}">${esc(it.priority)}</span></div>
            <p class="xs muted">${esc(it.reason)}</p>
          </div>`).join("") || `<p class="muted">${esc(res.summary || "No items generated.")}</p>`}
      </div>
    </div>`);

  attachSearch({
    input: $("#pack-dest"),
    list: $("#pack-list"),
    saved: false,
    onSelect: async (chosen) => {
      try {
        appCtx.packingPlace = chosen;
        const fc = await api("/api/weather/forecast", { params: { lat: chosen.lat, lon: chosen.lon, hours: 168 } });
        appCtx.packingDaily = fc.daily || [];
        renderPacking();
      } catch (err) {
        toast(err?.message || "Could not fetch destination forecast.", "error");
      }
    },
  });
  $("#pack-start")?.addEventListener("change", (e) => {
    appCtx.packingStart = e.target.value;
    if (appCtx.packingEnd && appCtx.packingEnd < appCtx.packingStart) appCtx.packingEnd = appCtx.packingStart;
    renderPacking();
  });
  $("#pack-end")?.addEventListener("change", (e) => {
    appCtx.packingEnd = e.target.value < (appCtx.packingStart || startD) ? (appCtx.packingStart || startD) : e.target.value;
    renderPacking();
  });
}

/* ---------- 9 & 10. Future Weather Replay & Weather Time Machine ---------- */

function syncReplayFrameUI(frame, idx, total, isHistory = false) {
  const dayIso = typeof frame.time === "string" ? frame.time.slice(0, 10) : "";
  const dayRow = !isHistory ? appCtx.forecast?.daily?.find((d) => d.date === dayIso) : null;
  setPreviewScene(frame.scene, {
    scene: frame.scene,
    isReplay: true,
    frozenTime: true,
    coordKey: appCtx.loc ? locKey(appCtx.loc) : null,
    timezone: frame.timezone || appCtx.current?.location?.timezone || appCtx.loc?.timezone || null,
    utc_offset_seconds: appCtx.current?.location?.utc_offset_seconds ?? null,
    time: frame.time || (isHistory ? frame.approx_local_time : undefined),
    sunrise: frame.sunrise || dayRow?.sunrise || appCtx.current?.current?.sunrise,
    sunset: frame.sunset || dayRow?.sunset || appCtx.current?.current?.sunset,
    daylight_hours: dayRow?.daylight_hours || appCtx.current?.current?.daylight_hours,
    temperature_c: frame.temperature_c,
    cloud_cover_pct: frame.cloud_cover_pct,
    precipitation_mm: frame.precipitation_mm,
    wind_speed_kmh: frame.wind_speed_kmh,
    wind_direction_deg: frame.wind_direction_deg,
    weather: frame.weather || { description: frame.description },
  });
  const setTxt = (id, v) => { const el = $(id); if (el) el.textContent = v; };
  setTxt("#rp-place", placeLabel(appCtx.loc));
  setTxt("#rp-time", isHistory ? `${frame.time_utc} (~${frame.approx_local_time?.slice(11)} local)` : fmtDateTime(frame.time));
  setTxt("#rp-temp", fmtTempUnit(frame.temperature_c, 1));
  setTxt("#rp-cond", frame.weather?.description || frame.description || frame.scene);
  setTxt("#rp-pop", isHistory ? `${fmtPrecip(frame.precipitation_mm)} ${precipUnit()}` : isNum(frame.precipitation_probability_pct) ? `${Math.round(frame.precipitation_probability_pct)}%` : "—");
  setTxt("#rp-wind", `${fmtWind(frame.wind_speed_kmh)} ${windUnit()}`);
  setTxt("#rp-hum", isNum(frame.humidity_pct) ? `${Math.round(frame.humidity_pct)}%` : "—");
  setTxt("#rp-cloud", isNum(frame.cloud_cover_pct) ? `${Math.round(frame.cloud_cover_pct)}%` : "—");
  setTxt("#rp-idx", `${idx + 1} / ${total}`);
  const slider = $("#rp-slider");
  if (slider) slider.value = String(idx);
}

function renderFutureReplay() {
  const body = $("#ws-body");
  stopPlayback();
  const hours = appCtx.forecast?.hourly || [];
  if (!hours.length) {
    setHtml(body, emptyState("fast-forward", "Forecast hourly data unavailable", "Load forecast first to run Future Weather Replay."));
    return;
  }
  appCtx.replayMode = "future";
  const dates = Array.from(new Set(hours.map((h) => h.time.slice(0, 10))));
  if (appCtx.replayIndex >= hours.length) appCtx.replayIndex = 0;
  const f = hours[appCtx.replayIndex];

  setHtml(body, `
    <div class="stack">
      ${banner("warn", "<strong>Forecast preview — not current weather.</strong> Live dashboard conditions &amp; stored predictions stay untouched; sky backdrop and ambient sound track the selected forecast hour.")}
      <div class="replay-hero-stage">
        <div class="replay-stage-top">
          <span class="badge provider" id="rp-place">—</span>
          <span class="badge ml num" id="rp-time">—</span>
        </div>
        <div class="replay-stage-readout">
          <div class="replay-stage-temp num" id="rp-temp">—</div>
          <div>
            <div style="font-size:1.3rem;font-weight:600" id="rp-cond">—</div>
            <div class="small muted">Animated live SkyCast Canvas &amp; optional Web Audio</div>
          </div>
        </div>
        <div class="replay-bar">
          <button class="btn primary small" type="button" id="rp-play">${ico("play")} <span>Play</span></button>
          <button class="btn small" type="button" id="rp-prev" aria-label="Previous hour">${ico("chevron-left")}</button>
          <button class="btn small" type="button" id="rp-next" aria-label="Next hour">${ico("chevron-right")}</button>
          <input class="timeline-slider" id="rp-slider" type="range" min="0" max="${hours.length - 1}" value="${appCtx.replayIndex}" aria-label="Future forecast hour slider">
          <span class="badge num" id="rp-idx">${appCtx.replayIndex + 1} / ${hours.length}</span>
        </div>
      </div>
      <div class="row between">
        <div class="row">
          <label class="small muted">Date:
            <select id="rp-day">${dates.map((d) => `<option value="${esc(d)}" ${f.time.startsWith(d) ? "selected" : ""}>${esc(fmtDate(d))} (${esc(d)})</option>`).join("")}</select>
          </label>
          <span class="small muted">Speed:</span>
          ${[2000, 1200, 600].map((ms, i) => `<button type="button" class="chip" data-spd="${ms}" aria-pressed="${appCtx.replaySpeedMs === ms}">${["0.5x", "1x", "2x"][i]}</button>`).join("")}
        </div>
        <button class="btn small" type="button" id="rp-live">${ico("rotate-ccw")} Return to Live Weather</button>
      </div>
      <div class="replay-meta-grid">
        <div class="intel-stat-card"><div class="k">Rain Probability</div><div class="v num" id="rp-pop">—</div></div>
        <div class="intel-stat-card"><div class="k">Wind Speed</div><div class="v num" id="rp-wind">—</div></div>
        <div class="intel-stat-card"><div class="k">Humidity</div><div class="v num" id="rp-hum">—</div></div>
        <div class="intel-stat-card"><div class="k">Cloud Cover</div><div class="v num" id="rp-cloud">—</div></div>
      </div>
    </div>`);

  syncReplayFrameUI(f, appCtx.replayIndex, hours.length, false);
  const togglePlay = () => {
    const btn = $("#rp-play");
    if (appCtx.replayTimer) {
      stopPlayback();
      if (btn) setHtml(btn, `${ico("play")} <span>Play</span>`);
      return;
    }
    if (btn) setHtml(btn, `${ico("pause")} <span>Pause</span>`);
    appCtx.replayTimer = setInterval(() => {
      appCtx.replayIndex = (appCtx.replayIndex + 1) % hours.length;
      syncReplayFrameUI(hours[appCtx.replayIndex], appCtx.replayIndex, hours.length, false);
    }, appCtx.replaySpeedMs);
  };
  $("#rp-play")?.addEventListener("click", togglePlay);
  $("#rp-prev")?.addEventListener("click", () => { stopPlayback(); appCtx.replayIndex = Math.max(0, appCtx.replayIndex - 1); syncReplayFrameUI(hours[appCtx.replayIndex], appCtx.replayIndex, hours.length, false); });
  $("#rp-next")?.addEventListener("click", () => { stopPlayback(); appCtx.replayIndex = Math.min(hours.length - 1, appCtx.replayIndex + 1); syncReplayFrameUI(hours[appCtx.replayIndex], appCtx.replayIndex, hours.length, false); });
  $("#rp-slider")?.addEventListener("input", (e) => { appCtx.replayIndex = Number(e.target.value); syncReplayFrameUI(hours[appCtx.replayIndex], appCtx.replayIndex, hours.length, false); });
  $("#rp-day")?.addEventListener("change", (e) => {
    const idx = hours.findIndex((h) => h.time.startsWith(e.target.value));
    if (idx >= 0) { appCtx.replayIndex = idx; syncReplayFrameUI(hours[idx], idx, hours.length, false); }
  });
  $$("[data-spd]", body).forEach((b) => b.addEventListener("click", () => {
    appCtx.replaySpeedMs = Number(b.dataset.spd);
    const wasPlaying = !!appCtx.replayTimer;
    renderFutureReplay();
    if (wasPlaying) $("#rp-play")?.click();
  }));
  $("#rp-live")?.addEventListener("click", () => { stopPlayback(); setPreviewScene(null); toast("Returned to live weather.", "info", 2200); });
}

async function renderTimeMachine() {
  const body = $("#ws-body");
  stopPlayback();
  await ensureConfig();
  appCtx.replayMode = "history";
  const maxD = archiveMaxDate();
  const minD = archiveMinDate();
  const chosenDate = appCtx.tmDate && appCtx.tmDate <= maxD && appCtx.tmDate >= minD ? appCtx.tmDate : isoDate(addDays(new Date(), -10));
  appCtx.tmDate = chosenDate;

  setHtml(body, `
    <div class="stack tm-form">
      ${banner("info", "<strong>Historical ERA5 Reanalysis (UTC)</strong> — non-live archive via Open-Meteo (~5-day publication delay; reconstructed grid reanalysis, not station observations).")}
      <div class="row between">
        <div class="row">
          <label class="small muted">Past Date: <input type="date" id="tm-date" min="${esc(minD)}" max="${esc(maxD)}" value="${esc(chosenDate)}"></label>
          <button class="btn primary small" type="button" id="tm-load">Load 24h ERA5 Archive</button>
        </div>
        <button class="btn small" type="button" id="tm-live">${ico("rotate-ccw")} Return to Live Weather</button>
      </div>
      <div id="tm-stage">${skeleton.block(260)}</div>
    </div>`);

  $("#tm-live")?.addEventListener("click", () => { stopPlayback(); setPreviewScene(null); toast("Returned to live weather.", "info", 2200); });

  const loadDay = async (dStr) => {
    appCtx.tmDate = dStr;
    const stage = $("#tm-stage");
    setHtml(stage, skeleton.block(240));
    try {
      const data = await api("/api/weather/historical", { params: { lat: appCtx.loc.lat, lon: appCtx.loc.lon, start: dStr, end: dStr, include_hourly: true, tz: appCtx.loc.timezone || undefined } });
      const frames = data.hourly || [];
      appCtx.tmFrames = frames;
      if (!frames.length) {
        setHtml(stage, emptyState("history", "No hourly ERA5 rows", "Archive values were empty for this date."));
        return;
      }
      let idx = Math.min(12, frames.length - 1);
      setHtml(stage, `
        <div class="stack">
          <div class="replay-hero-stage">
            <div class="replay-stage-top">
              <span class="badge ml" id="rp-place">—</span>
              <span class="badge num" id="rp-time">—</span>
            </div>
            <div class="replay-stage-readout">
              <div class="replay-stage-temp num" id="rp-temp">—</div>
              <div>
                <div style="font-size:1.3rem;font-weight:600" id="rp-cond">—</div>
                <div class="small muted">Historical ERA5 sky reconstruction (${esc(dStr)})</div>
              </div>
            </div>
            <div class="replay-bar">
              <button class="btn primary small" type="button" id="tm-play">${ico("play")} <span>Play 24h</span></button>
              <button class="btn small" type="button" id="tm-prev" aria-label="Previous UTC hour">${ico("chevron-left")}</button>
              <button class="btn small" type="button" id="tm-next" aria-label="Next UTC hour">${ico("chevron-right")}</button>
              <input class="timeline-slider" id="rp-slider" type="range" min="0" max="${frames.length - 1}" value="${idx}" aria-label="Historical UTC hour slider">
              <span class="badge num" id="rp-idx">${idx + 1} / ${frames.length}</span>
            </div>
          </div>
          <div class="replay-meta-grid">
            <div class="intel-stat-card"><div class="k">ERA5 Precipitation</div><div class="v num" id="rp-pop">—</div></div>
            <div class="intel-stat-card"><div class="k">ERA5 Wind Speed</div><div class="v num" id="rp-wind">—</div></div>
            <div class="intel-stat-card"><div class="k">ERA5 Humidity</div><div class="v num" id="rp-hum">—</div></div>
            <div class="intel-stat-card"><div class="k">ERA5 Cloud Cover</div><div class="v num" id="rp-cloud">—</div></div>
          </div>
        </div>`);

      syncReplayFrameUI(frames[idx], idx, frames.length, true);
      $("#rp-slider")?.addEventListener("input", (e) => { idx = Number(e.target.value); syncReplayFrameUI(frames[idx], idx, frames.length, true); });
      $("#tm-prev")?.addEventListener("click", () => { stopPlayback(); idx = Math.max(0, idx - 1); syncReplayFrameUI(frames[idx], idx, frames.length, true); });
      $("#tm-next")?.addEventListener("click", () => { stopPlayback(); idx = Math.min(frames.length - 1, idx + 1); syncReplayFrameUI(frames[idx], idx, frames.length, true); });
      $("#tm-play")?.addEventListener("click", () => {
        const b = $("#tm-play");
        if (appCtx.replayTimer) { stopPlayback(); if (b) setHtml(b, `${ico("play")} <span>Play 24h</span>`); return; }
        if (b) setHtml(b, `${ico("pause")} <span>Pause</span>`);
        appCtx.replayTimer = setInterval(() => { idx = (idx + 1) % frames.length; syncReplayFrameUI(frames[idx], idx, frames.length, true); }, 1100);
      });
    } catch (err) {
      showError(stage, err, () => loadDay(dStr));
    }
  };
  $("#tm-load")?.addEventListener("click", () => loadDay($("#tm-date").value));
  await loadDay(chosenDate);
}

/* ---------- 11. Weather Anomaly Detection View ---------- */

async function renderAnomaly() {
  const body = $("#ws-body");
  await ensureConfig();
  setHtml(body, `
    <div class="stack">
      <div class="row between">
        <div class="row">
          ${[90, 365, 720].map((d) => `<button type="button" class="chip" data-days="${d}" aria-pressed="${appCtx.anomalyDays === d}">${d === 720 ? "2-Year (720d)" : `Last ${d} days`} ERA5</button>`).join("")}
        </div>
        <span class="badge">Historical Reference Analysis</span>
      </div>
      <div id="anom-stage">${skeleton.block(220)}</div>
    </div>`);

  $$("[data-days]", body).forEach((b) => b.addEventListener("click", () => { appCtx.anomalyDays = Number(b.dataset.days); renderAnomaly(); }));
  const stage = $("#anom-stage");
  const endD = archiveMaxDate();
  const minD = archiveMinDate();
  let startD = isoDate(addDays(new Date(`${endD}T00:00:00Z`), -(appCtx.anomalyDays - 1)));
  if (startD < minD) startD = minD;

  try {
    const data = await api("/api/weather/historical", { params: { lat: appCtx.loc.lat, lon: appCtx.loc.lon, start: startD, end: endD } });
    appCtx.lastAnomalyData = data;
    const sum = data.summary || {};
    const meanT = sum.mean_temperature_c;
    const curT = appCtx.current?.current?.temperature_c;
    const delta = isNum(curT) && isNum(meanT) ? curT - meanT : null;
    const anomRows = (data.anomalies || []).slice(0, 10);
    const label = delta === null ? "—" : delta >= 2 ? `Warmer than ${appCtx.anomalyDays}d ERA5 mean (+${fmtDelta(delta, 1)})` : delta <= -2 ? `Cooler than ${appCtx.anomalyDays}d ERA5 mean (${fmtDelta(delta, 1)})` : `Near ${appCtx.anomalyDays}d ERA5 mean (${delta >= 0 ? "+" : ""}${fmtDelta(delta, 1)})`;

    setHtml(stage, `
      <div class="stack">
        ${banner("info", `Reference period: <strong>${esc(startD)} to ${esc(endD)}</strong> (${Number(sum.hours || 0).toLocaleString()} hourly ERA5 reanalysis rows). Standardized z-scores compare daily mean temperature against the same calendar month mean/std. Short 90–720d spans are NOT 30-year climatological normals.`)}
        <div class="replay-meta-grid">
          <div class="intel-stat-card"><div class="k">Current vs Reference Mean</div><div class="v" style="font-size:1.12rem">${esc(label)}</div></div>
          <div class="intel-stat-card"><div class="k">ERA5 Mean / Range</div><div class="v num">${fmtTempUnit(meanT, 1)}</div><div class="xs muted">${fmtTemp(sum.min_temperature_c, 0)} low to ${fmtTempUnit(sum.max_temperature_c, 0)} high</div></div>
          <div class="intel-stat-card"><div class="k">Period Total Precipitation</div><div class="v num">${fmtPrecip(sum.total_precipitation_mm)} ${precipUnit()}</div><div class="xs muted">${sum.rainy_days ?? 0} rainy days (&ge;1 mm)${sum.wettest_day ? ` · wettest ${sum.wettest_day.date}` : ""}</div></div>
        </div>
        <div>
          <div class="panel-head"><h3>Historical Hourly Temperature Distribution (°C)</h3><span class="sub">${esc(startD)} to ${esc(endD)}</span></div>
          <div class="chart-box" style="height:220px"><canvas id="intel-anom-chart" role="img" aria-label="Historical temperature histogram"></canvas></div>
        </div>
        <div style="overflow:auto">
          <table class="data">
            <thead><tr><th>Date (UTC)</th><th>Daily Mean</th><th>Month Reference Mean</th><th>Deviation</th><th>Standardized Z-Score</th></tr></thead>
            <tbody>
              ${anomRows.length ? anomRows.map((a) => {
                const dep = isNum(a.temperature_c) && isNum(a.month_mean_c) ? a.temperature_c - a.month_mean_c : null;
                return `<tr>
                  <td class="num">${esc(a.date)}</td>
                  <td class="num">${fmtTempUnit(a.temperature_c, 1)}</td>
                  <td class="num">${fmtTempUnit(a.month_mean_c, 1)}</td>
                  <td class="num">${dep !== null ? `${dep >= 0 ? "+" : ""}${fmtDelta(dep, 1)}` : "—"}</td>
                  <td class="num">${isNum(a.z_score) ? a.z_score.toFixed(2) : "—"}</td>
                </tr>`;
              }).join("") : `<tr><td colspan="5" class="muted">No days with |z| &ge; 2.0 in this reference period.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`);

    const dist = data.distribution;
    if (dist?.counts?.length && dist?.bin_edges?.length >= 2) {
      const p = palette();
      const labels = dist.counts.map((_, i) => `${Number(dist.bin_edges[i]).toFixed(0)}–${Number(dist.bin_edges[i + 1]).toFixed(0)}°`);
      makeChart(document.getElementById("intel-anom-chart"), {
        type: "bar",
        data: { labels, datasets: [{ label: "Hourly observations", data: dist.counts, backgroundColor: alpha(p.provider, 0.72), borderColor: p.provider, borderRadius: 4 }] },
        options: { plugins: { legend: { display: false } }, scales: { x: { grid: { display: false } }, y: axis("Hours", { beginAtZero: true }) } },
      });
    }
  } catch (err) {
    showError(stage, err, renderAnomaly);
  }
}

/* ---------- 12. Dedicated Immersive Mode Page ---------- */

function renderImmersiveView() {
  const body = $("#ws-body");
  const cur = currentSample();
  setHtml(body, `
    <div class="stack">
      <div class="replay-hero-stage" style="align-content:center;text-align:center">
        <span class="badge" style="justify-self:center">Fullscreen Atmospheric Canvas</span>
        <div class="replay-stage-temp num">${cur ? fmtTempUnit(cur.temperature_c, 0) : "—"}</div>
        <div style="font-size:1.2rem;font-weight:500">${esc(cur?.weather?.description || "Live atmosphere")} · ${esc(placeLabel(appCtx.loc))}</div>
        <p class="small muted">Hides sidebar, cards, and forms so you experience the animated sky, moving clouds/rays/rain/stars, local clock, and optional Web Audio directly.</p>
        <div class="row" style="justify-content:center;margin-top:6px">
          <button class="btn primary" type="button" id="launch-immersive-page-btn"><i data-lucide="maximize-2" class="icon"></i>Enter Immersive Mode</button>
          <a class="btn ghost" href="/intelligence" data-hub-link="true">Return to Hub</a>
        </div>
      </div>
    </div>`);
  $("#launch-immersive-page-btn")?.addEventListener("click", openImmersiveOverlay);
}

/* ---------- Feature-Specific CSV & Print Exports ---------- */

function downloadFeatureCsv() {
  const view = appCtx.view;
  const cur = currentSample();
  const rows = [["feature", "metric", "value", "context"]];
  rows.push([view, "location", placeLabel(appCtx.loc), `lat=${appCtx.loc?.lat}; lon=${appCtx.loc?.lon}`]);
  rows.push([view, "current_weather", cur ? fmtTempUnit(cur.temperature_c, 1) : "—", cur?.weather?.description || (appCtx.current?.meta?.fallback ? "MET Norway fallback weather" : "Open-Meteo live weather")]);

  if (view === "adaptive-ai" && appCtx.adaptive?.ranked?.length) {
    for (const r of appCtx.adaptive.ranked) {
      rows.push(["adaptive-ai", `${modelLabel(r.model)} (+${r.horizon_h}h)`, `${r.mae.toFixed(2)} C test MAE`, `val_mae=${r.val_mae ?? "—"}; rmse=${r.rmse.toFixed(2)}; skill=${r.skill_vs_persistence_pct.toFixed(1)}%`]);
    }
  } else if (view === "scoreboard" && appCtx.metricsAll?.rows?.length) {
    for (const r of appCtx.metricsAll.rows.slice(0, 25)) {
      rows.push(["scoreboard", `${r.city} ${r.model_label} +${r.horizon_h}h`, `${r.mae.toFixed(2)} C MAE`, `persistence=${r.persistence_mae.toFixed(2)} C; skill=${r.skill_vs_persistence_pct.toFixed(1)}%`]);
    }
  } else if (view === "planner" || view === "hub") {
    for (const a of appCtx.activities) {
      rows.push(["planner", a.label, `${a.score}/100 (${a.status})`, `${a.windowLabel} | ${a.topFactor}`]);
    }
  } else if (view === "packing") {
    const res = recommendPacking(appCtx.packingDaily || appCtx.forecast?.daily || [], appCtx.packingStart, appCtx.packingEnd);
    for (const it of res.items) rows.push(["packing", it.item, it.priority, it.reason]);
  } else if (view === "comfort") {
    const cScore = computeComfortScore(cur, appCtx.comfortPrefs);
    rows.push(["comfort", "score", `${cScore.score}/100`, `${cScore.band} | ${cScore.reasons.join("; ")}`]);
  } else if (view === "anomalies" && appCtx.lastAnomalyData?.anomalies?.length) {
    for (const a of appCtx.lastAnomalyData.anomalies) {
      rows.push(["anomalies", a.date, `${a.temperature_c} C`, `month_mean=${a.month_mean_c} C; z=${a.z_score}`]);
    }
  } else if (view === "future-replay" && appCtx.forecast?.hourly?.length) {
    for (const h of appCtx.forecast.hourly.slice(0, 24)) {
      rows.push(["future-replay", h.time, `${h.temperature_c} C`, `${h.weather?.description}; pop=${h.precipitation_probability_pct}%`]);
    }
  } else if (view === "time-machine" && appCtx.tmFrames?.length) {
    for (const f of appCtx.tmFrames) {
      rows.push(["time-machine", f.time_utc, `${f.temperature_c} C`, `${f.description}; precip=${f.precipitation_mm} mm`]);
    }
  }

  const escCsv = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const csv = rows.map((r) => r.map(escCsv).join(",")).join("\n");
  download(`skycast_${view}_${isoDate(new Date())}.csv`, csv, "text/csv;charset=utf-8");
  toast(`Exported ${ROUTE_META[view]?.title || "Intelligence"} CSV.`, "ok", 2400);
}

/* ---------- View & Route Switching ---------- */

function syncSidebarNav(view) {
  $$('.nav a[href="/intelligence"]').forEach((a) => {
    if (view === "hub") {
      a.setAttribute("aria-current", "page");
      a.removeAttribute("data-parent-active");
    } else {
      a.removeAttribute("aria-current");
      a.setAttribute("data-parent-active", "true");
    }
  });
  $$("[data-intel-nav]").forEach((a) => {
    if (a.dataset.intelNav === view) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const groupKey = ROUTE_META[view]?.group;
  if (groupKey) {
    const grp = $(`.intel-tree-group[data-intel-group="${groupKey}"]`);
    if (grp) {
      grp.setAttribute("data-open", "true");
      grp.querySelector(".intel-tree-toggle")?.setAttribute("aria-expanded", "true");
    }
  }
}

function applyHubFilter(cat) {
  appCtx.hubCat = cat;
  $$("#intel-cat-tabs [data-cat]").forEach((b) => {
    const active = b.dataset.cat === cat;
    b.setAttribute("aria-selected", String(active));
    b.setAttribute("aria-pressed", String(active));
  });
  $$("[data-cat-section]").forEach((sec) => {
    sec.hidden = cat !== "all" && sec.dataset.catSection !== cat;
  });
}

async function renderCurrentView({ push = false, scroll = true } = {}) {
  const view = ROUTE_META[appCtx.view] ? appCtx.view : "hub";
  appCtx.view = view;
  const meta = ROUTE_META[view];
  stopPlayback();
  destroyAllCharts();
  syncSidebarNav(view);

  document.title = view === "hub" ? "SkyCast Intelligence | SkyCast AI" : `${meta.title} | SkyCast AI`;
  if (push && window.location.pathname !== meta.path) {
    history.pushState({ view }, "", meta.path);
  }
  if (scroll) window.scrollTo({ top: 0, behavior: "smooth" });

  const hubView = $("#intel-hub-view");
  const featView = $("#intel-feature-view");
  if (view === "hub") {
    if (hubView) hubView.hidden = false;
    if (featView) featView.hidden = true;
    applyHubFilter(appCtx.hubCat);
    renderPlatformStats();
    const badge = $("#badge-adaptive");
    if (badge) {
      const ad = computeAdaptive(appCtx.horizon);
      badge.textContent = ad?.best ? modelLabel(ad.best.model) : appCtx.support?.supported === false ? "Outside 25 km" : "Live check";
    }
    return;
  }

  if (hubView) hubView.hidden = true;
  if (featView) featView.hidden = false;
  $("#feat-cat").textContent = meta.category || "";
  $("#feat-crumb").textContent = meta.title;
  $("#ws-title").textContent = meta.title;
  $("#ws-subtitle").textContent = meta.sub;
  $("#feat-place").textContent = `Location: ${placeLabel(appCtx.loc)}`;
  const deep = $("#ws-deeplink");
  if (deep) {
    deep.hidden = !meta.link;
    if (meta.link) { deep.href = meta.link; deep.textContent = meta.linkLabel; }
  }
  const foot = $("#feat-sources");
  if (foot) {
    foot.hidden = false;
    setHtml(foot, `<div><strong>Data source:</strong> ${esc(meta.sourceNote)}</div><div><strong>Limitations:</strong> ${esc(meta.limitNote)}</div>`);
  }

  setHtml($("#ws-body"), skeleton.block(200));
  switch (view) {
    case "adaptive-ai": await renderAdaptive(); break;
    case "trust": await renderTrust(); break;
    case "explainable-ai": await renderExplainable(); break;
    case "scoreboard": await renderScoreboard(); break;
    case "planner": renderPlanner(); break;
    case "assistant": await renderAssistant(); break;
    case "comfort": renderComfort(); break;
    case "packing": renderPacking(); break;
    case "future-replay": renderFutureReplay(); break;
    case "time-machine": await renderTimeMachine(); break;
    case "anomalies": await renderAnomaly(); break;
    case "immersive": renderImmersiveView(); break;
  }
}

/* ---------- Events & Boot ---------- */

function bindExportMenus() {
  $$(".export-wrap").forEach((wrap) => {
    const btn = wrap.querySelector(".export-toggle");
    const pop = wrap.querySelector(".export-pop");
    if (!btn || !pop) return;
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = pop.hidden;
      $$(".export-pop").forEach((p) => { p.hidden = true; });
      $$(".export-toggle").forEach((b) => b.setAttribute("aria-expanded", "false"));
      pop.hidden = !willOpen;
      btn.setAttribute("aria-expanded", String(willOpen));
    });
    pop.addEventListener("click", (e) => {
      const act = e.target.closest("[data-export]")?.dataset.export;
      pop.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (act === "csv") downloadFeatureCsv();
      else if (act === "print") window.print();
    });
  });
  document.addEventListener("click", () => {
    $$(".export-pop").forEach((p) => { p.hidden = true; });
    $$(".export-toggle").forEach((b) => b.setAttribute("aria-expanded", "false"));
  });
}

function bindEventsOnce() {
  if (bindEventsOnce.bound) return;
  bindEventsOnce.bound = true;

  bindExportMenus();

  $$("#intel-cat-tabs [data-cat]").forEach((b) => {
    b.addEventListener("click", () => applyHubFilter(b.dataset.cat));
  });

  // Intercept links within /intelligence* for instant view switches & uninterrupted Web Audio.
  document.addEventListener("click", (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
    const a = e.target.closest('a[href^="/intelligence"]');
    if (!a) return;
    const path = new URL(a.href, window.location.origin).pathname.replace(/\/+$/, "");
    const targetView = PATH_TO_VIEW[path];
    if (!targetView) return;
    e.preventDefault();
    appCtx.view = targetView;
    renderCurrentView({ push: true, scroll: true }).then(() => {
      if (targetView === "immersive") openImmersiveOverlay();
    });
  });

  window.addEventListener("popstate", () => {
    closeImmersiveOverlay();
    appCtx.view = resolveViewFromLocation();
    renderCurrentView({ push: false, scroll: false });
  });

  on("preview", (pv) => {
    if (!pv) {
      stopPlayback();
      const playBtn = $("#rp-play") || $("#tm-play");
      if (playBtn) setHtml(playBtn, `${ico("play")} <span>Play</span>`);
    }
  });

  on("units", () => {
    if (appCtx.forecast) {
      appCtx.activities = scoreActivities(appCtx.forecast.hourly, appCtx.forecast.daily, appCtx.comfortPrefs, appCtx.plannerDuration || null);
      renderCurrentView({ push: false, scroll: false });
    }
    syncImmersiveOverlayData();
  });
  on("theme", () => {
    if (["adaptive-ai", "trust", "explainable-ai", "anomalies"].includes(appCtx.view)) {
      renderCurrentView({ push: false, scroll: false });
    }
  });
}

bindEventsOnce();

boot(async (loc, ctx) => {
  const prevKey = appCtx.loc ? locKey(appCtx.loc) : null;
  const nextKey = locKey(loc);
  if (prevKey && prevKey !== nextKey) {
    appCtx.current = null;
    appCtx.forecast = null;
    appCtx.support = null;
    if (appCtx.replayMode) {
      setPreviewScene(null);
      appCtx.replayMode = null;
      appCtx.replayIndex = 0;
    }
  }
  appCtx.loc = loc;
  appCtx.view = resolveViewFromLocation();
  appCtx.livePredict = null;
  appCtx.livePredictError = null;
  appCtx.packingPlace = null;
  appCtx.packingDaily = null;
  appCtx.historySummary = null;
  appCtx.lastAnomalyData = null;
  stopPlayback();

  const placeEl = $("#intel-place");
  if (placeEl) placeEl.textContent = placeLabel(loc);

  // Only load heavy metrics upfront on hub or ML routes (lazy-load on-demand otherwise)
  const needsMetricsUpfront = ["hub", "adaptive-ai", "trust", "explainable-ai", "scoreboard"].includes(appCtx.view);
  const [cur, fc, sup] = await Promise.allSettled([
    api("/api/weather/current", { params: { lat: loc.lat, lon: loc.lon, refresh: ctx.force, tz: loc.timezone || undefined }, signal: ctx.signal }),
    api("/api/weather/forecast", { params: { lat: loc.lat, lon: loc.lon, hours: 168, refresh: ctx.force, tz: loc.timezone || undefined }, signal: ctx.signal }),
    api("/api/predict/support", { params: { lat: loc.lat, lon: loc.lon }, signal: ctx.signal }),
  ]);

  if (ctx.isCurrent && !ctx.isCurrent()) return;
  if (cur.status === "rejected" && isAbort(cur.reason)) return;

  appCtx.current = cur.status === "fulfilled" ? cur.value : null;
  appCtx.forecast = fc.status === "fulfilled" ? fc.value : null;
  appCtx.support = sup.status === "fulfilled" ? sup.value : null;

  if (needsMetricsUpfront) await ensureMetricsAll();
  if (ctx.isCurrent && !ctx.isCurrent()) return;

  if (appCtx.current) {
    ctx.report({ meta: appCtx.current.meta, location: appCtx.current.location, scene: appCtx.current.scene, weather: appCtx.current.current });
  } else if (fc.status === "rejected" && appCtx.view !== "hub") {
    showError($("#ws-body"), fc.reason, ctx.retry);
    return;
  }

  if (appCtx.forecast) {
    appCtx.activities = scoreActivities(appCtx.forecast.hourly, appCtx.forecast.daily, appCtx.comfortPrefs, appCtx.plannerDuration || null);
  }
  await renderCurrentView({ push: false, scroll: false });
}, { providesScene: true });
