/* Deterministic rule-based weather intelligence logic (zero LLM API cost).
   Powers Activity Planner (9 activities), Personal Comfort Score, Smart Packing Assistant,
   and the rule-based SkyCast Weather Assistant. */
import { fmtClock, fmtDate, fmtDateTime, fmtPct, fmtPrecip, fmtTempUnit, fmtWind, isNum, modelLabel, precipUnit, tempUnit, windUnit } from "./format.js";

export const DEFAULT_COMFORT_PREFS = {
  tempMinC: 18,
  tempMaxC: 27,
  humidityMaxPct: 72,
  rainTolerance: "light", // "none" | "light" | "moderate"
  windMaxKmh: 22,
  daylightOnly: true,
};

export const ACTIVITY_CATALOG = [
  { id: "walk", label: "Walking", icon: "footprints", minHours: 2, durationLabel: "2–3 hours", preferredDesc: "Mild temp, low rain risk, light-to-moderate wind" },
  { id: "run", label: "Running", icon: "activity", minHours: 1, durationLabel: "1–2 hours", preferredDesc: "Cooler temp (<24°C), dry ground, moderate UV" },
  { id: "cycle", label: "Cycling", icon: "bike", minHours: 2, durationLabel: "2 hours", preferredDesc: "Dry roads, headwind <=20 km/h, good visibility" },
  { id: "photography", label: "Photography", icon: "camera", minHours: 1, durationLabel: "1–2 hours", preferredDesc: "Golden-hour light or partial cloud texture, dry gear conditions" },
  { id: "sports", label: "Outdoor Sports", icon: "trophy", minHours: 2, durationLabel: "2–3 hours", preferredDesc: "Daylight, low rain probability, moderate heat & wind" },
  { id: "gardening", label: "Gardening", icon: "sprout", minHours: 2, durationLabel: "2 hours", preferredDesc: "Dry daytime window, comfortable humidity & mild breeze" },
  { id: "laundry", label: "Laundry Drying", icon: "shirt", minHours: 3, durationLabel: "3–4 hours", preferredDesc: "Low humidity (<=68%), zero rain, steady daytime breeze" },
  { id: "picnic", label: "Picnic", icon: "trees", minHours: 2, durationLabel: "2–4 hours", preferredDesc: "Dry lawn, comfortable temp band, calm wind (<22 km/h)" },
  { id: "travel", label: "Outdoor Travel", icon: "compass", minHours: 2, durationLabel: "2–4 hours", preferredDesc: "No storms/heavy rain or fog, manageable gusts" },
];

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function rainPenalty(probPct, precipMm, tolerance) {
  const p = isNum(probPct) ? probPct : 0;
  const mm = isNum(precipMm) ? precipMm : 0;
  const tol = {
    none: { maxProb: 10, maxMm: 0.05 },
    light: { maxProb: 30, maxMm: 0.25 },
    moderate: { maxProb: 55, maxMm: 1.2 },
  }[tolerance] || { maxProb: 30, maxMm: 0.25 };

  let pen = 0;
  if (mm > tol.maxMm) pen += clamp((mm - tol.maxMm) * 18, 0, 25);
  if (p > tol.maxProb) pen += clamp((p - tol.maxProb) * 0.45, 0, 25);
  return Math.min(25, pen);
}

/** Transparent weighted comfort score (0-100) — never described as medical advice. */
export function computeComfortScore(sample, prefs = DEFAULT_COMFORT_PREFS) {
  if (!sample) return { score: null, band: "Unavailable", reasons: ["Weather conditions unavailable."], disclaimer: COMFORT_NOTE };
  const p = { ...DEFAULT_COMFORT_PREFS, ...(prefs || {}) };
  const reasons = [];
  let score = 100;

  const t = isNum(sample.temperature_c) ? sample.temperature_c : sample.feels_like_c;
  if (isNum(t)) {
    if (t < p.tempMinC) {
      const diff = p.tempMinC - t;
      score -= clamp(diff * 4.5, 0, 35);
      reasons.push(`${fmtTempUnit(t)} is cooler than your ${fmtTempUnit(p.tempMinC)} minimum.`);
    } else if (t > p.tempMaxC) {
      const diff = t - p.tempMaxC;
      score -= clamp(diff * 4.5, 0, 35);
      reasons.push(`${fmtTempUnit(t)} exceeds your ${fmtTempUnit(p.tempMaxC)} preference.`);
    } else {
      reasons.push(`${fmtTempUnit(t)} sits inside your ${fmtTempUnit(p.tempMinC)}–${fmtTempUnit(p.tempMaxC)} comfort band.`);
    }
  }

  const rPen = rainPenalty(sample.precipitation_probability_pct, sample.precipitation_mm, p.rainTolerance);
  score -= rPen;
  if (rPen >= 8) {
    reasons.push(`Rain chance (${Math.round(sample.precipitation_probability_pct || 0)}%) or precip exceeds your tolerance.`);
  }

  const h = sample.humidity_pct;
  if (isNum(h) && h > p.humidityMaxPct) {
    score -= clamp((h - p.humidityMaxPct) * 0.85, 0, 20);
    reasons.push(`Humidity ${Math.round(h)}% is above your ${p.humidityMaxPct}% cap.`);
  }

  const w = sample.wind_speed_kmh;
  if (isNum(w) && w > p.windMaxKmh) {
    score -= clamp((w - p.windMaxKmh) * 0.9, 0, 15);
    reasons.push(`Wind ${fmtWind(w)} ${windUnit()} exceeds your ${fmtWind(p.windMaxKmh)} ${windUnit()} cap.`);
  }

  if (p.daylightOnly && sample.is_day === false) {
    score -= 10;
    reasons.push("After sunset while daylight preference is active.");
  }

  const finalScore = Math.round(clamp(score, 0, 100));
  const band = finalScore >= 80 ? "High suitability" : finalScore >= 60 ? "Moderate suitability" : finalScore >= 40 ? "Mixed conditions" : "Low suitability";
  return { score: finalScore, band, reasons, disclaimer: COMFORT_NOTE };
}

export const COMFORT_NOTE = "Weighted rule-based preference score (non-medical; for everyday planning only).";

function parseSunHour(iso) {
  if (typeof iso !== "string" || iso.length < 16) return null;
  return Number(iso.slice(11, 13)) + Number(iso.slice(14, 16)) / 60;
}

function isSevereCode(code) {
  return isNum(code) && (code >= 95 || code === 65 || code === 82);
}

function scoreHourForActivity(actId, hr, dailyMap, comfortPrefs) {
  const t = isNum(hr.temperature_c) ? hr.temperature_c : 22;
  const h = isNum(hr.humidity_pct) ? hr.humidity_pct : 60;
  const w = isNum(hr.wind_speed_kmh) ? hr.wind_speed_kmh : 8;
  const pop = isNum(hr.precipitation_probability_pct) ? hr.precipitation_probability_pct : 0;
  const mm = isNum(hr.precipitation_mm) ? hr.precipitation_mm : 0;
  const uv = isNum(hr.uv_index) ? hr.uv_index : 2;
  const cc = isNum(hr.cloud_cover_pct) ? hr.cloud_cover_pct : 30;
  const code = hr.weather?.code;
  const isDay = hr.is_day !== false;

  if (isSevereCode(code) || mm >= 5) return { score: 8, note: "Severe rain or storm expected" };

  const hh = parseSunHour(hr.time) ?? 12;
  const dayInfo = dailyMap.get(hr.time?.slice(0, 10));
  const srH = parseSunHour(dayInfo?.sunrise) ?? 6.2;
  const ssH = parseSunHour(dayInfo?.sunset) ?? 18.2;
  const nearGolden = Math.abs(hh - (srH + 0.5)) <= 1.2 || Math.abs(hh - (ssH - 0.7)) <= 1.3;

  let s = 100;
  const notes = [];

  // Shared rain penalties
  const wet = mm > 0.2 || pop >= 55;
  if (actId === "laundry") {
    if (!isDay) s -= 45;
    if (mm > 0.05 || pop >= 20) { s -= clamp(pop * 0.9 + mm * 30, 15, 70); notes.push("rain risk"); }
    if (h > 68) { s -= clamp((h - 68) * 1.4, 0, 30); notes.push("high humidity slows drying"); }
    if (w >= 6 && w <= 26) s += 4;
    if (w > 34) { s -= 15; notes.push("strong gusts"); }
    if (t < 15) s -= 12;
  } else if (actId === "photography") {
    if (mm > 0.1 || pop >= 45) { s -= clamp(pop * 0.7 + mm * 25, 12, 60); notes.push("rain limits gear safety"); }
    if (nearGolden) { s += 12; notes.push("golden-hour light"); }
    else if (!isDay) s -= 18;
    else if (uv >= 7) { s -= 12; notes.push("harsh midday sun"); }
    if (cc >= 20 && cc <= 65) { s += 6; notes.push("textured sky clouds"); }
    else if (cc >= 92) s -= 12;
    if (w > 28) { s -= 14; notes.push("windy tripod conditions"); }
  } else if (actId === "run" || actId === "cycle" || actId === "sports") {
    if (mm > 0.2 || pop >= 40) { s -= clamp(pop * 0.75 + mm * 25, 10, 58); notes.push("wet surfaces / rain risk"); }
    const idealMax = actId === "run" ? 24 : actId === "sports" ? 28 : 27;
    if (t > idealMax) { s -= clamp((t - idealMax) * 4.2, 0, 35); notes.push("heat strain"); }
    if (t < 10) { s -= clamp((10 - t) * 2.5, 0, 20); notes.push("chilly air"); }
    const windCap = actId === "cycle" ? 20 : 26;
    if (w > windCap) { s -= clamp((w - windCap) * 1.3, 0, 26); notes.push("headwind/gusts"); }
    if (uv >= 8) { s -= 10; notes.push("very high UV"); }
    if (!isDay && actId === "sports") s -= 22;
    else if (!isDay) s -= 10;
  } else {
    // walk, gardening, picnic, travel
    const pScore = computeComfortScore(hr, { ...comfortPrefs, daylightOnly: actId !== "walk" });
    s = pScore.score ?? 50;
    if ((actId === "picnic" || actId === "gardening") && (mm > 0.1 || pop >= 30)) {
      s -= 18;
      notes.push("wet conditions");
    }
    if (actId === "picnic" && w > 22) { s -= 14; notes.push("breezy"); }
    if (actId === "travel" && (code === 45 || code === 48)) { s -= 25; notes.push("fog reduced visibility"); }
    if (wet && !notes.includes("wet conditions")) notes.push("rain likelihood");
  }

  return { score: Math.round(clamp(s, 0, 100)), note: notes[0] || "Favourable balance" };
}

/** Find continuous best & alternative forecast windows across all 9 activities within next ~48h. */
export function scoreActivities(hourly = [], daily = [], comfortPrefs = DEFAULT_COMFORT_PREFS, durationOverrideH = null) {
  const slice = (hourly || []).slice(0, 48);
  const dailyMap = new Map((daily || []).map((d) => [d.date, d]));
  if (!slice.length) return [];

  const summarizeWindow = (winSlice) => {
    const avgScore = Math.round(winSlice.reduce((a, b) => a + b.score, 0) / winSlice.length);
    const startHr = winSlice[0].hr;
    const endHr = winSlice[winSlice.length - 1].hr;
    const temps = winSlice.map((x) => x.hr.temperature_c).filter(isNum);
    const peakTemp = temps.length ? Math.max(...temps) : null;
    const probs = winSlice.map((x) => x.hr.precipitation_probability_pct).filter(isNum);
    const maxRainProb = probs.length ? Math.max(...probs) : null;
    const winds = winSlice.map((x) => x.hr.wind_speed_kmh).filter(isNum);
    const avgWind = winds.length ? winds.reduce((a, b) => a + b, 0) / winds.length : null;
    const rainText = maxRainProb !== null ? `, rain ${Math.round(maxRainProb)}%` : "";
    const windText = avgWind !== null ? `, wind ${fmtWind(avgWind)} ${windUnit()}` : "";
    return {
      score: avgScore,
      windowLabel: `${fmtDate(startHr.time)}, ${fmtClock(startHr.time)} – ${fmtClock(endHr.time)}`,
      reason: `${fmtDate(startHr.time)}, ${fmtClock(startHr.time)}–${fmtClock(endHr.time)}${peakTemp !== null ? ` · up to ${fmtTempUnit(peakTemp)}` : ""}${rainText}${windText}.`,
      topFactor: winSlice[0].note,
      peakTempC: peakTemp,
      maxRainProbPct: maxRainProb,
      avgWindKmh: avgWind,
    };
  };

  return ACTIVITY_CATALOG.map((act) => {
    const perHour = slice.map((hr) => ({ hr, ...scoreHourForActivity(act.id, hr, dailyMap, comfortPrefs) }));
    const targetDur = durationOverrideH || act.minHours;
    const winLen = Math.min(targetDur, perHour.length);
    const candidates = [];
    for (let i = 0; i <= perHour.length - winLen; i++) {
      const avg = perHour.slice(i, i + winLen).reduce((a, b) => a + b.score, 0) / winLen;
      candidates.push({ start: i, avg });
    }
    candidates.sort((a, b) => b.avg - a.avg);

    const bestStart = candidates[0]?.start ?? 0;
    const bestAvg = candidates[0]?.avg ?? 0;
    let endIdx = bestStart + winLen - 1;
    while (endIdx + 1 < perHour.length && endIdx - bestStart + 1 < Math.max(4, winLen + 1) && perHour[endIdx + 1].score >= Math.max(68, bestAvg - 6)) {
      endIdx += 1;
    }
    const bestSummary = summarizeWindow(perHour.slice(bestStart, endIdx + 1));

    // Up to 2 non-overlapping alternative time windows spaced at least winLen hours apart
    const altWindows = [];
    const used = [[bestStart, endIdx]];
    for (const cand of candidates) {
      if (altWindows.length >= 2) break;
      const cEnd = cand.start + winLen - 1;
      if (used.some(([u0, u1]) => cand.start <= u1 + 1 && cEnd >= u0 - 1)) continue;
      used.push([cand.start, cEnd]);
      altWindows.push(summarizeWindow(perHour.slice(cand.start, cEnd + 1)));
    }

    const status = bestSummary.score >= 78 ? "Recommended" : bestSummary.score >= 58 ? "Moderate" : "Caution";
    const statusTone = bestSummary.score >= 78 ? "ok" : bestSummary.score >= 58 ? "warn" : "bad";

    return {
      ...act,
      ...bestSummary,
      status,
      statusTone,
      altWindows,
      hourlyScores: perHour.slice(0, 24).map((x) => ({
        time: x.hr.time,
        score: x.score,
        temp_c: x.hr.temperature_c,
        pop_pct: x.hr.precipitation_probability_pct,
        note: x.note,
      })),
    };
  });
}

/** Recommend travel clothing & essentials from actual daily forecast coverage. */
export function recommendPacking(dailyRows = [], startDate, endDate) {
  const rows = (dailyRows || []).filter((d) => (!startDate || d.date >= startDate) && (!endDate || d.date <= endDate));
  if (!rows.length) {
    return { items: [], daysCovered: 0, summary: "No forecast days fall inside the selected date window (provider covers ~7 days ahead)." };
  }
  const minTemps = rows.map((r) => r.temp_min_c).filter(isNum);
  const maxTemps = rows.map((r) => r.temp_max_c).filter(isNum);
  const popVals = rows.map((r) => r.precipitation_probability_max_pct).filter(isNum);
  const minT = minTemps.length ? Math.min(...minTemps) : 99;
  const maxT = maxTemps.length ? Math.max(...maxTemps) : -99;
  const maxPop = popVals.length ? Math.max(...popVals) : null;
  const totalRain = rows.reduce((a, r) => a + (isNum(r.precipitation_sum_mm) ? r.precipitation_sum_mm : 0), 0);
  const maxWind = Math.max(...rows.map((r) => (isNum(r.wind_speed_max_kmh) ? r.wind_speed_max_kmh : 0)));
  const maxUv = Math.max(...rows.map((r) => (isNum(r.uv_index_max) ? r.uv_index_max : 0)));
  const anySnow = rows.some((r) => {
    const c = r.weather?.code;
    return (c >= 71 && c <= 77) || c === 85 || c === 86 || (isNum(r.temp_min_c) && r.temp_min_c <= 1 && (r.precipitation_sum_mm || 0) > 0.2);
  });

  const items = [];
  if ((maxPop !== null && maxPop >= 35) || totalRain >= 1.5) {
    const probTxt = maxPop !== null ? `peaks at ${Math.round(maxPop)}% (` : "(";
    items.push({ item: "Compact Umbrella", priority: "Essential", reason: `Rain forecast ${probTxt}${fmtPrecip(totalRain)} ${precipUnit()} expected precipitation).` });
  }
  if ((maxPop !== null && maxPop >= 60) || totalRain >= 8) {
    items.push({ item: "Waterproof Raincoat", priority: "Essential", reason: `Sustained wet periods expected with up to ${fmtPrecip(totalRain)} ${precipUnit()} precipitation.` });
  }
  if (anySnow || (minT < 10 && minT < 99)) {
    items.push({ item: "Warm Insulated Coat & Layer", priority: "Essential", reason: `Overnight/morning lows dip to ${fmtTempUnit(minT)}.` });
  } else if (minT < 19 && minT < 99) {
    items.push({ item: "Light Jacket or Layer", priority: "Recommended", reason: `Cooler mornings/evenings reach ${fmtTempUnit(minT)}.` });
  }
  if (maxT >= 26 && maxT > -99) {
    items.push({ item: "Breathable Light Clothing", priority: "Essential", reason: `Daytime highs reach ${fmtTempUnit(maxT)}.` });
  } else {
    items.push({ item: "Comfortable Everyday Layers", priority: "Recommended", reason: `Daytime temperatures stay near ${fmtTempUnit(maxT)}.` });
  }
  if (maxUv >= 5) {
    items.push({ item: "UV Sunglasses & Sunscreen", priority: "Recommended", reason: `Peak UV index reaches ${maxUv.toFixed(1)}.` });
  }
  if (maxWind >= 25) {
    items.push({ item: "Wind-resistant Outer Shell", priority: "Recommended", reason: `Wind speeds forecast up to ${fmtWind(maxWind)} ${windUnit()}.` });
  }

  return {
    daysCovered: rows.length,
    minTempC: minT < 99 ? minT : null,
    maxTempC: maxT > -99 ? maxT : null,
    maxRainProbPct: maxPop,
    totalPrecipMm: totalRain,
    items,
  };
}

export const ASSISTANT_PROMPTS = [
  "Should I carry an umbrella?",
  "When is the best time to go outside?",
  "Will it rain tomorrow?",
  "What is the coolest time of the day?",
  "What should I consider wearing?",
  "Which model is best for my city?",
  "Why was this forecasting model selected?",
  "What is the difference between SkyCast ML and Open-Meteo?",
  "When is a suitable time for photography?",
  "What is tomorrow's expected temperature range?",
];

/** Deterministic rule-based weather Q&A (zero LLM API; honest about unsupported questions). */
export function answerWeatherQuestion(query, ctx = {}) {
  const q = String(query || "").toLowerCase().trim();
  const { placeName = "the selected location", current, forecast, activities = [], adaptive, mlSupport } = ctx;
  const hourly = forecast?.hourly || [];
  const daily = forecast?.daily || [];
  const next24 = hourly.slice(0, 24);
  const tomorrow = daily[1] || null;
  const today = daily[0] || null;

  const disclaimer = "Rule-based SkyCast Assistant (deterministic logic over Open-Meteo & local ML metadata — not a generative AI chatbot).";

  if (!q) {
    return { supported: false, title: "Ask a weather question", answer: "Pick one of the suggested questions below or ask about rain, clothing, timing, photography, or ML models.", disclaimer };
  }

  if (/umbrella|carry.*rain|rain.*today/.test(q) && !/tomorrow/.test(q)) {
    const probVals = next24.map((h) => h.precipitation_probability_pct).filter(isNum);
    const mmVals = next24.map((h) => h.precipitation_mm).filter(isNum);
    const curMm = isNum(current?.precipitation_mm) ? current.precipitation_mm : null;
    if (!probVals.length && !mmVals.length && curMm === null) {
      return {
        supported: true,
        title: "Rain forecast unavailable",
        answer: `Precipitation probability and rainfall amounts are unavailable for the next 24 hours in ${placeName}.`,
        disclaimer,
      };
    }
    const peakPop = probVals.length ? Math.max(...probVals) : null;
    const totalMm = mmVals.length ? mmVals.reduce((a, b) => a + b, 0) : curMm;
    const wetHr = next24.find((h) => (isNum(h.precipitation_probability_pct) && h.precipitation_probability_pct >= 40) || (isNum(h.precipitation_mm) && h.precipitation_mm >= 0.3));
    const yes = (peakPop !== null && peakPop >= 40) || (totalMm !== null && totalMm >= 0.5) || (curMm !== null && curMm > 0);
    const parts = [];
    if (peakPop !== null) parts.push(`${yes ? "rain probability peaks at" : "max"} ${Math.round(peakPop)}% probability`);
    else parts.push("rain probability % unavailable from provider");
    if (totalMm !== null) parts.push(`${fmtPrecip(totalMm)} ${precipUnit()} expected rain`);
    return {
      supported: true,
      title: yes ? "Yes — bring an umbrella" : "Probably not needed",
      answer: yes
        ? `Over the next 24 hours in ${placeName}, ${parts.join(", ")}${wetHr ? ` (starting around ${fmtClock(wetHr.time)})` : ""}.`
        : `Rain risk looks low over the next 24 hours in ${placeName} (${parts.join(", ")}).`,
      disclaimer,
    };
  }

  if (/tomorrow.*(rain|precip|umbrella|wet)|(rain|precip).*tomorrow/.test(q)) {
    if (!tomorrow) return { supported: true, title: "Tomorrow's forecast unavailable", answer: "Tomorrow's daily forecast row is not loaded yet.", disclaimer };
    const pop = isNum(tomorrow.precipitation_probability_max_pct) ? tomorrow.precipitation_probability_max_pct : null;
    const mm = isNum(tomorrow.precipitation_sum_mm) ? tomorrow.precipitation_sum_mm : null;
    const provName = forecast?.meta?.fallback ? "MET Norway (fallback)" : "Open-Meteo";
    if (pop === null && mm === null) {
      return {
        supported: true,
        title: `Tomorrow (${fmtDate(tomorrow.date)}): ${tomorrow.weather?.description || "Forecast"}`,
        answer: `${provName} does not include precipitation probability or totals for tomorrow in ${placeName} (sky outlook: ${tomorrow.weather?.description || "unavailable"}).`,
        disclaimer,
      };
    }
    const detail = [
      pop !== null ? `up to ${Math.round(pop)}% precipitation probability` : "precipitation probability unavailable",
      mm !== null ? `${fmtPrecip(mm)} ${precipUnit()} total rain` : null,
    ].filter(Boolean).join(" with ");
    return {
      supported: true,
      title: `Tomorrow (${fmtDate(tomorrow.date)}): ${tomorrow.weather?.description || "Forecast"}`,
      answer: `${provName} shows ${detail} for ${placeName}. ${(pop !== null && pop >= 45) || (mm !== null && mm >= 1) ? "Plan waterproof gear." : "Rain risk appears low to moderate."}`,
      disclaimer,
    };
  }

  if (/tomorrow.*(temp|range|high|low|hot|cold)|(temp|range).*tomorrow/.test(q)) {
    if (!tomorrow) return { supported: true, title: "Tomorrow's range unavailable", answer: "Tomorrow's temperature data is unavailable.", disclaimer };
    return {
      supported: true,
      title: `Tomorrow's temperature range (${fmtDate(tomorrow.date)})`,
      answer: `Expected temperatures in ${placeName} range from ${fmtTempUnit(tomorrow.temp_min_c)} (low) to ${fmtTempUnit(tomorrow.temp_max_c)} (high), under ${tomorrow.weather?.description || "forecast conditions"}.`,
      disclaimer,
    };
  }

  if (/photograph|photo|golden hour|camera/.test(q)) {
    const photo = activities.find((a) => a.id === "photography");
    if (photo) {
      return {
        supported: true,
        title: `Best photography window (${photo.score}/100)`,
        answer: `${photo.windowLabel} looks best in ${placeName}: ${photo.reason} (${photo.topFactor}).`,
        disclaimer,
      };
    }
  }

  if (/best time.*(outside|out|go out|walk|outdoor)|go outside/.test(q)) {
    const walk = activities.find((a) => a.id === "walk") || activities[0];
    if (walk) {
      return {
        supported: true,
        title: `Best outdoor window (${walk.score}/100)`,
        answer: `For ${placeName}, ${walk.windowLabel} scores highest for general outdoor activity (${walk.reason}).`,
        disclaimer,
      };
    }
  }

  if (/coolest|coldest|lowest temp/.test(q)) {
    const withT = next24.filter((h) => isNum(h.temperature_c));
    if (withT.length) {
      const coolest = withT.reduce((a, b) => (b.temperature_c < a.temperature_c ? b : a));
      return {
        supported: true,
        title: `Coolest hour in next 24h`,
        answer: `The coolest forecast hour is ${fmtDateTime(coolest.time)} at ${fmtTempUnit(coolest.temperature_c)} in ${placeName}.`,
        disclaimer,
      };
    }
  }

  if (/wear|cloth|outfit|dress|jacket/.test(q)) {
    const rows = [today, tomorrow].filter(Boolean);
    const minList = [...rows.map((r) => r.temp_min_c), current?.temperature_c].filter(isNum);
    const maxList = [...rows.map((r) => r.temp_max_c), current?.temperature_c].filter(isNum);
    if (!minList.length || !maxList.length) {
      return {
        supported: true,
        title: `Clothing guidance unavailable`,
        answer: `Temperature readings are unavailable for ${placeName}, so I cannot recommend specific clothing weights.`,
        disclaimer,
      };
    }
    const minT = Math.min(...minList);
    const maxT = Math.max(...maxList);
    const popList = rows.map((r) => r.precipitation_probability_max_pct).filter(isNum);
    const pop = popList.length ? Math.max(...popList) : null;
    const parts = [];
    if (minT <= 10) parts.push("warm insulated jacket/layers");
    else if (minT <= 18) parts.push("a light sweater or jacket for cooler hours");
    if (maxT >= 26) parts.push("breathable cotton/light fabrics for daytime warmth");
    else if (!parts.length) parts.push("comfortable medium-weight layers");
    if (pop !== null && pop >= 40) parts.push("water-resistant outer layer or umbrella");
    return {
      supported: true,
      title: `Suggested clothing for ${placeName}`,
      answer: `With temperatures between ${fmtTempUnit(minT)} and ${fmtTempUnit(maxT)}${pop !== null ? ` and up to ${Math.round(pop)}% rain chance` : ""}, consider ${parts.join(", ")}.`,
      disclaimer,
    };
  }

  if (/why.*select|rationale|how.*choos.*model/.test(q)) {
    if (adaptive?.best) {
      return {
        supported: true,
        title: `Why ${modelLabel(adaptive.best.model)} was chosen`,
        answer: adaptive.rationale || `${modelLabel(adaptive.best.model)} achieved the lowest chronological validation MAE for ${adaptive.cityName} at ${adaptive.horizon_h}h ahead.`,
        disclaimer,
      };
    }
    return {
      supported: true,
      title: "Outside trained ML city coverage",
      answer: mlSupport?.reason || `${placeName} is outside the 5 supported ML cities (Bengaluru, Hyderabad, Mumbai, Kurnool, Vijayawada), so no city ML model is active here.`,
      disclaimer,
    };
  }

  if (/best.*model|which model/.test(q)) {
    if (adaptive?.best) {
      return {
        supported: true,
        title: `Best validated model: ${modelLabel(adaptive.best.model)}`,
        answer: `For ${adaptive.cityName} at +${adaptive.horizon_h}h, ${modelLabel(adaptive.best.model)} leads validation accuracy (val MAE ${isNum(adaptive.best.val_mae) ? adaptive.best.val_mae.toFixed(2) : "—"} °C, held-out test MAE ${isNum(adaptive.best.mae) ? adaptive.best.mae.toFixed(2) : "—"} °C).`,
        disclaimer,
      };
    }
    return {
      supported: true,
      title: "No local ML model for this coordinate",
      answer: mlSupport?.reason || `ML temperature models cover Bengaluru, Hyderabad, Mumbai, Kurnool, and Vijayawada within 25 km.`,
      disclaimer,
    };
  }

  if (/difference|skycast ml|open-meteo|open meteo|provider/.test(q)) {
    return {
      supported: true,
      title: "SkyCast ML vs Open-Meteo",
      answer: "Open-Meteo (blue) provides external operational NWP/best-match forecasts worldwide. SkyCast ML (amber) runs independent offline-trained scikit-learn models (on 2 years of hourly ERA5 UTC reanalysis) predicting temperature delta above issuance temperature plus an empirical 80% error interval for the 5 supported Indian cities.",
      disclaimer,
    };
  }

  return {
    supported: false,
    title: "Unsupported question",
    answer: `I only answer structured weather, timing, packing/clothing, and SkyCast ML model questions (e.g. "Should I carry an umbrella?", "When is the best time to go outside?", "Which model is best for my city?"). Try a suggested prompt below.`,
    disclaimer,
  };
}
