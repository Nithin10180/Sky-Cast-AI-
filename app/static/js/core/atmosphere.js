/**
 * Continuous 13-phase astronomical sky, sunlight, star, and weather color engine.
 *
 * Derives smooth local sky phases purely from a location's local time, sunrise,
 * sunset, daylight duration, and cloud cover — adapting automatically across
 * seasons, hemispheres, latitudes, and weather conditions without external calls.
 */

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
export const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (t) => {
  const c = clamp(t, 0, 1);
  return c * c * (3 - 2 * c);
};

function mixRgb(a, b, t) {
  return [
    Math.round(lerp(a[0], b[0], t)),
    Math.round(lerp(a[1], b[1], t)),
    Math.round(lerp(a[2], b[2], t)),
  ];
}

export function rgbCss(c, alpha = 1) {
  if (alpha >= 0.999) return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
  return `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha.toFixed(3)})`;
}

/** Parse HH:MM local minutes [0..1440) from an ISO string like "2026-12-14T18:15". */
export function parseLocalMinutes(iso) {
  if (typeof iso !== "string" || iso.length < 16) return null;
  const hh = Number(iso.slice(11, 13));
  const mm = Number(iso.slice(14, 16));
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  return ((hh * 60 + mm) % 1440 + 1440) % 1440;
}

/** Smooth circular distance between minutes m1 and m2 on a 24h clock. */
function forwardDist(a, b) {
  return ((b - a) % 1440 + 1440) % 1440;
}

// Color keyframe palette per astronomical phase (top sky, upper mid, lower sky, horizon, sun/glow, ray, metrics)
const DARK_PHASE_PALETTES = {
  midnight: {
    sky: [[3, 8, 22], [7, 18, 42], [14, 32, 66], [22, 46, 88]],
    glowA: [148, 184, 248], glowAAlpha: 0.12,
    glow: [118, 158, 238], glowAlpha: 0.20,
    sunCore: [255, 240, 210], sunHalo: [220, 200, 175], rayRgb: [220, 232, 255],
    starVis: 1.0, moonVis: 1.0, sunVis: 0.0, rayStrength: 0.0, rayLen: 0.9, warmClouds: 0.0, hazeAlpha: 0.04, uiTone: "night",
  },
  "pre-dawn": {
    sky: [[8, 16, 44], [18, 32, 74], [38, 52, 102], [68, 70, 118]],
    glowA: [188, 166, 228], glowAAlpha: 0.16,
    glow: [176, 148, 214], glowAlpha: 0.22,
    sunCore: [255, 226, 188], sunHalo: [244, 176, 162], rayRgb: [255, 218, 192],
    starVis: 0.72, moonVis: 0.85, sunVis: 0.08, rayStrength: 0.08, rayLen: 1.05, warmClouds: 0.35, hazeAlpha: 0.08, uiTone: "twilight",
  },
  dawn: {
    sky: [[22, 42, 92], [62, 68, 128], [148, 102, 134], [228, 154, 138]],
    glowA: [255, 198, 162], glowAAlpha: 0.34,
    glow: [255, 174, 134], glowAlpha: 0.42,
    sunCore: [255, 244, 224], sunHalo: [255, 192, 152], rayRgb: [255, 224, 188],
    starVis: 0.22, moonVis: 0.32, sunVis: 0.48, rayStrength: 0.46, rayLen: 1.15, warmClouds: 0.85, hazeAlpha: 0.16, uiTone: "sunrise",
  },
  sunrise: {
    sky: [[24, 62, 136], [76, 106, 166], [198, 138, 138], [246, 190, 142]],
    glowA: [255, 222, 164], glowAAlpha: 0.46,
    glow: [255, 198, 132], glowAlpha: 0.56,
    sunCore: [255, 250, 232], sunHalo: [255, 212, 144], rayRgb: [255, 236, 194],
    starVis: 0.0, moonVis: 0.0, sunVis: 0.88, rayStrength: 0.85, rayLen: 1.22, warmClouds: 1.0, hazeAlpha: 0.22, uiTone: "sunrise",
  },
  "early-morning": {
    sky: [[16, 98, 196], [56, 148, 224], [122, 198, 236], [202, 228, 242]],
    glowA: [255, 238, 192], glowAAlpha: 0.38,
    glow: [255, 228, 168], glowAlpha: 0.46,
    sunCore: [255, 252, 236], sunHalo: [255, 232, 178], rayRgb: [255, 246, 216],
    starVis: 0.0, moonVis: 0.0, sunVis: 0.96, rayStrength: 0.95, rayLen: 1.05, warmClouds: 0.36, hazeAlpha: 0.14, uiTone: "morning",
  },
  "late-morning": {
    sky: [[9, 90, 212], [44, 130, 226], [102, 178, 238], [176, 218, 245]],
    glowA: [255, 246, 210], glowAAlpha: 0.40,
    glow: [255, 238, 184], glowAlpha: 0.50,
    sunCore: [255, 254, 242], sunHalo: [255, 240, 192], rayRgb: [255, 248, 222],
    starVis: 0.0, moonVis: 0.0, sunVis: 1.0, rayStrength: 1.0, rayLen: 1.00, warmClouds: 0.08, hazeAlpha: 0.12, uiTone: "day",
  },
  midday: {
    sky: [[7, 85, 213], [42, 118, 223], [92, 164, 234], [162, 206, 242]],
    glowA: [255, 246, 214], glowAAlpha: 0.44,
    glow: [255, 240, 186], glowAlpha: 0.52,
    sunCore: [255, 255, 246], sunHalo: [255, 242, 194], rayRgb: [255, 250, 228],
    starVis: 0.0, moonVis: 0.0, sunVis: 1.0, rayStrength: 1.05, rayLen: 0.98, warmClouds: 0.02, hazeAlpha: 0.10, uiTone: "day",
  },
  afternoon: {
    sky: [[12, 74, 184], [46, 114, 210], [104, 162, 224], [186, 210, 234]],
    glowA: [255, 236, 184], glowAAlpha: 0.42,
    glow: [255, 222, 152], glowAlpha: 0.52,
    sunCore: [255, 252, 232], sunHalo: [255, 226, 160], rayRgb: [255, 238, 196],
    starVis: 0.0, moonVis: 0.0, sunVis: 0.98, rayStrength: 1.08, rayLen: 1.14, warmClouds: 0.24, hazeAlpha: 0.18, uiTone: "afternoon",
  },
  "golden-hour": {
    sky: [[24, 68, 156], [78, 112, 178], [192, 162, 154], [244, 198, 138]],
    glowA: [255, 218, 146], glowAAlpha: 0.48,
    glow: [255, 192, 112], glowAlpha: 0.58,
    sunCore: [255, 246, 214], sunHalo: [255, 198, 122], rayRgb: [255, 222, 162],
    starVis: 0.0, moonVis: 0.0, sunVis: 0.94, rayStrength: 1.16, rayLen: 1.26, warmClouds: 0.92, hazeAlpha: 0.24, uiTone: "golden-hour",
  },
  sunset: {
    sky: [[36, 42, 108], [108, 76, 134], [210, 128, 136], [246, 178, 136]],
    glowA: [255, 186, 142], glowAAlpha: 0.44,
    glow: [255, 156, 116], glowAlpha: 0.52,
    sunCore: [255, 236, 206], sunHalo: [255, 178, 138], rayRgb: [255, 206, 168],
    starVis: 0.05, moonVis: 0.08, sunVis: 0.68, rayStrength: 0.64, rayLen: 1.18, warmClouds: 1.0, hazeAlpha: 0.20, uiTone: "sunset",
  },
  "civil-twilight": {
    sky: [[22, 30, 82], [68, 60, 116], [148, 102, 138], [210, 144, 146]],
    glowA: [232, 158, 168], glowAAlpha: 0.26,
    glow: [212, 144, 162], glowAlpha: 0.34,
    sunCore: [255, 206, 180], sunHalo: [238, 152, 154], rayRgb: [242, 184, 172],
    starVis: 0.28, moonVis: 0.42, sunVis: 0.22, rayStrength: 0.20, rayLen: 1.05, warmClouds: 0.68, hazeAlpha: 0.12, uiTone: "twilight",
  },
  "blue-hour": {
    sky: [[10, 20, 56], [26, 44, 102], [54, 72, 136], [98, 102, 156]],
    glowA: [164, 174, 238], glowAAlpha: 0.18,
    glow: [144, 166, 234], glowAlpha: 0.24,
    sunCore: [228, 228, 255], sunHalo: [174, 180, 236], rayRgb: [198, 208, 252],
    starVis: 0.66, moonVis: 0.78, sunVis: 0.0, rayStrength: 0.0, rayLen: 0.95, warmClouds: 0.20, hazeAlpha: 0.06, uiTone: "twilight",
  },
  night: {
    sky: [[4, 10, 28], [10, 23, 52], [20, 40, 82], [30, 56, 104]],
    glowA: [165, 198, 255], glowAAlpha: 0.14,
    glow: [132, 172, 252], glowAlpha: 0.22,
    sunCore: [240, 245, 255], sunHalo: [185, 210, 250], rayRgb: [200, 220, 255],
    starVis: 0.94, moonVis: 0.96, sunVis: 0.0, rayStrength: 0.0, rayLen: 0.9, warmClouds: 0.0, hazeAlpha: 0.04, uiTone: "night",
  },
};

// Bright readable pastel skies for users who explicitly switch to Light theme
const LIGHT_PHASE_TINTS = {
  midnight: [[176, 196, 228], [198, 214, 238], [218, 228, 245], [234, 240, 250]],
  "pre-dawn": [[170, 190, 228], [196, 206, 238], [220, 216, 240], [238, 226, 238]],
  dawn: [[164, 192, 236], [214, 202, 228], [244, 214, 204], [252, 228, 206]],
  sunrise: [[154, 186, 234], [224, 202, 206], [248, 214, 186], [254, 230, 198]],
  "early-morning": [[96, 166, 242], [142, 198, 248], [186, 224, 250], [224, 240, 254]],
  "late-morning": [[82, 154, 240], [128, 188, 246], [180, 218, 250], [220, 238, 253]],
  midday: [[83, 155, 240], [130, 189, 246], [182, 218, 250], [220, 238, 253]],
  afternoon: [[76, 146, 232], [126, 182, 242], [182, 214, 245], [228, 236, 246]],
  "golden-hour": [[118, 162, 228], [182, 194, 224], [238, 214, 188], [252, 230, 196]],
  sunset: [[148, 156, 218], [214, 174, 198], [244, 192, 174], [252, 218, 192]],
  "civil-twilight": [[156, 164, 216], [198, 180, 216], [232, 198, 206], [244, 218, 216]],
  "blue-hour": [[162, 180, 224], [186, 200, 234], [210, 218, 242], [228, 232, 246]],
  night: [[180, 199, 232], [202, 217, 240], [220, 230, 246], [234, 240, 250]],
};

const WEATHER_PALETTES = {
  dark: {
    cloudy: [[68, 94, 128], [98, 124, 156], [134, 158, 186], [168, 186, 208]],
    "cloudy-night": [[7, 13, 28], [14, 23, 44], [23, 35, 64], [34, 50, 84]],
    rain: [[42, 66, 98], [64, 90, 124], [92, 118, 150], [120, 144, 174]],
    "rain-night": [[6, 12, 24], [12, 21, 39], [19, 32, 56], [28, 44, 72]],
    thunderstorm: [[28, 40, 66], [44, 58, 88], [66, 82, 114], [90, 106, 136]],
    "thunderstorm-night": [[5, 9, 20], [10, 15, 33], [17, 24, 48], [26, 36, 66]],
    snow: [[84, 108, 138], [118, 142, 170], [154, 176, 200], [190, 206, 224]],
    "snow-night": [[15, 24, 44], [24, 38, 64], [36, 52, 84], [48, 68, 102]],
    fog: [[82, 98, 118], [112, 128, 148], [146, 160, 178], [178, 190, 204]],
    "fog-night": [[12, 18, 32], [20, 28, 46], [30, 40, 62], [42, 54, 78]],
  },
  light: {
    cloudy: [[176, 190, 210], [196, 208, 224], [216, 225, 236], [232, 238, 244]],
    "cloudy-night": [[152, 166, 192], [172, 184, 208], [194, 204, 224], [214, 222, 236]],
    rain: [[148, 166, 190], [172, 188, 210], [196, 210, 226], [216, 226, 236]],
    "rain-night": [[134, 148, 172], [154, 168, 190], [174, 188, 208], [196, 206, 222]],
    thunderstorm: [[134, 140, 178], [158, 164, 200], [184, 190, 220], [208, 212, 234]],
    "thunderstorm-night": [[118, 124, 160], [140, 146, 182], [164, 170, 204], [186, 192, 220]],
    snow: [[194, 212, 234], [214, 226, 242], [232, 240, 249], [242, 246, 252]],
    "snow-night": [[162, 178, 204], [182, 196, 218], [202, 214, 232], [220, 228, 242]],
    fog: [[184, 196, 212], [204, 214, 226], [222, 228, 238], [236, 240, 246]],
    "fog-night": [[154, 166, 184], [174, 186, 202], [194, 204, 218], [212, 220, 232]],
  },
};

function interpolateKeyframes(phaseAnchors, nowMin, theme = "dark") {
  let idxA = phaseAnchors.length - 1;
  let idxB = 0;
  for (let i = 0; i < phaseAnchors.length; i++) {
    const cur = phaseAnchors[i];
    const next = phaseAnchors[(i + 1) % phaseAnchors.length];
    const span = forwardDist(cur.min, next.min) || 1440;
    const prog = forwardDist(cur.min, nowMin);
    if (prog <= span) {
      idxA = i;
      idxB = (i + 1) % phaseAnchors.length;
      break;
    }
  }
  const a = phaseAnchors[idxA];
  const b = phaseAnchors[idxB];
  const span = forwardDist(a.min, b.min) || 1;
  const u = smoothstep(forwardDist(a.min, nowMin) / span);

  const pa = DARK_PHASE_PALETTES[a.id];
  const pb = DARK_PHASE_PALETTES[b.id];
  const skyA = theme === "light" ? LIGHT_PHASE_TINTS[a.id] : pa.sky;
  const skyB = theme === "light" ? LIGHT_PHASE_TINTS[b.id] : pb.sky;

  const sky = [0, 1, 2, 3].map((s) => mixRgb(skyA[s], skyB[s], u));
  return {
    phaseId: u < 0.5 ? a.id : b.id,
    nextPhaseId: b.id,
    phaseMix: u,
    sky,
    glowA: mixRgb(pa.glowA, pb.glowA, u),
    glowAAlpha: lerp(pa.glowAAlpha, pb.glowAAlpha, u),
    glow: mixRgb(pa.glow, pb.glow, u),
    glowAlpha: lerp(pa.glowAlpha, pb.glowAlpha, u),
    sunCore: mixRgb(pa.sunCore, pb.sunCore, u),
    sunHalo: mixRgb(pa.sunHalo, pb.sunHalo, u),
    rayRgb: mixRgb(pa.rayRgb, pb.rayRgb, u),
    starVis: lerp(pa.starVis, pb.starVis, u),
    moonVis: lerp(pa.moonVis, pb.moonVis, u),
    sunVis: lerp(pa.sunVis, pb.sunVis, u),
    rayStrength: lerp(pa.rayStrength, pb.rayStrength, u),
    rayLen: lerp(pa.rayLen, pb.rayLen, u),
    warmClouds: lerp(pa.warmClouds, pb.warmClouds, u),
    hazeAlpha: lerp(pa.hazeAlpha, pb.hazeAlpha, u),
    uiTone: u < 0.5 ? pa.uiTone : pb.uiTone,
  };
}

/**
 * Compute continuous astronomical sky & atmospheric parameters for any world location.
 *
 * `details` may include:
 *  - `time`, `sunrise`, `sunset` (ISO local strings)
 *  - `daylight_hours`, `is_day`, `cloud_cover_pct`, `precipitation_mm`
 *  - `simulatedMinutes` (used only for preview / offline testing presets)
 */
export function computeAtmosphereState(domScene = "clear-night", details = {}, theme = "dark") {
  let sr = parseLocalMinutes(details.sunrise);
  let ss = parseLocalMinutes(details.sunset);
  let nowMin = Number.isFinite(details.simulatedMinutes)
    ? (((details.simulatedMinutes % 1440) + 1440) % 1440)
    : parseLocalMinutes(details.time);

  const daylightH = Number(details.daylight_hours);
  const polarDay = Number.isFinite(daylightH) && daylightH >= 23.5;
  const polarNight = Number.isFinite(daylightH) && daylightH <= 0.5;

  // Fallback solar anchors when API lacks sunrise/sunset or during extreme polar regimes
  if (sr === null || ss === null || forwardDist(sr, ss) < 30) {
    if (polarDay || (domScene !== "clear-night" && domScene !== "partly-cloudy-night" && details.is_day === true)) {
      sr = 180; ss = 1320; // long sub-arctic summer arc
    } else {
      sr = 375; ss = 1095; // balanced 06:15–18:15 solar reference
    }
  }

  if (nowMin === null) {
    if (domScene === "sunrise") nowMin = (sr + 8) % 1440;
    else if (domScene === "sunset") nowMin = (ss - 6 + 1440) % 1440;
    else if (domScene === "clear-night" || domScene === "partly-cloudy-night") nowMin = (ss + 150) % 1440;
    else nowMin = Math.round((sr + forwardDist(sr, ss) * 0.48)) % 1440;
  }

  let base;
  let dayProgress = 0.5;
  let isDaytime = true;

  if (polarDay) {
    base = interpolateKeyframes([
      { id: "sunrise", min: 0 },
      { id: "early-morning", min: 240 },
      { id: "midday", min: 720 },
      { id: "golden-hour", min: 1180 },
      { id: "sunset", min: 1320 },
    ], nowMin, theme);
    base.starVis = 0;
    base.moonVis = 0;
    dayProgress = nowMin / 1440;
    isDaytime = true;
  } else if (polarNight) {
    base = interpolateKeyframes([
      { id: "midnight", min: 0 },
      { id: "blue-hour", min: 640 },
      { id: "civil-twilight", min: 720 },
      { id: "blue-hour", min: 800 },
      { id: "midnight", min: 1400 },
    ], nowMin, theme);
    dayProgress = 0;
    isDaytime = false;
  } else {
    const daySpan = clamp(forwardDist(sr, ss), 180, 1260);
    const nightSpan = 1440 - daySpan;
    const twi = clamp(Math.min(daySpan * 0.12, nightSpan * 0.28), 36, 92);
    const goldSpan = clamp(daySpan * 0.085, 34, 62);
    const nightMid = (ss + Math.round(nightSpan * 0.5)) % 1440;

    // 13 distinct ordered astronomical keyframes around the solar cycle
    const anchors = [
      { id: "midnight", min: nightMid },
      { id: "pre-dawn", min: (sr - Math.round(twi * 1.25) + 1440) % 1440 },
      { id: "dawn", min: (sr - Math.round(twi * 0.45) + 1440) % 1440 },
      { id: "sunrise", min: (sr + Math.round(daySpan * 0.015)) % 1440 },
      { id: "early-morning", min: (sr + Math.round(daySpan * 0.14)) % 1440 },
      { id: "late-morning", min: (sr + Math.round(daySpan * 0.30)) % 1440 },
      { id: "midday", min: (sr + Math.round(daySpan * 0.50)) % 1440 },
      { id: "afternoon", min: (sr + Math.round(daySpan * 0.72)) % 1440 },
      { id: "golden-hour", min: (ss - Math.round(goldSpan) + 1440) % 1440 },
      { id: "sunset", min: (ss - 5 + 1440) % 1440 },
      { id: "civil-twilight", min: (ss + Math.round(twi * 0.38)) % 1440 },
      { id: "blue-hour", min: (ss + Math.round(twi * 0.85)) % 1440 },
      { id: "night", min: (ss + Math.round(twi * 1.55)) % 1440 },
    ].map((a) => ({ ...a, order: forwardDist(nightMid, a.min) }))
      .sort((x, y) => x.order - y.order);

    base = interpolateKeyframes(anchors, nowMin, theme);
    const sinceSr = forwardDist(sr, nowMin);
    isDaytime = sinceSr <= daySpan;
    dayProgress = isDaytime ? clamp(sinceSr / daySpan, 0, 1) : -1;
  }

  // Cloud & severe-weather modulation (heavily overcast / rainy evenings stay realistically muted)
  const rawCover = Number(details.cloud_cover_pct);
  const defaultCover = domScene === "cloudy" ? 92
    : domScene === "rain" || domScene === "thunderstorm" ? 95
      : domScene === "partly-cloudy" || domScene === "partly-cloudy-night" ? 50
        : domScene === "fog" ? 88
          : domScene === "snow" ? 84
            : 12;
  const coverPct = Number.isFinite(rawCover) ? clamp(rawCover, 0, 100) : defaultCover;
  const coverFrac = coverPct / 100;

  let sky = base.sky.map((c) => [...c]);
  let sunVis = base.sunVis;
  let rayStrength = base.rayStrength;
  let warmClouds = base.warmClouds;
  let starVis = base.starVis;
  let moonVis = base.moonVis;

  const wp = WEATHER_PALETTES[theme === "light" ? "light" : "dark"];
  const solarElevRaw = dayProgress >= 0 ? Math.sin(dayProgress * Math.PI) : 0;
  const dayMix = polarDay
    ? 1.0
    : polarNight
      ? 0.0
      : (dayProgress >= 0
          ? clamp(0.45 + solarElevRaw * 0.55, 0.36, 1.0)
          : (base.uiTone === "sunrise" || base.uiTone === "sunset" ? 0.25 : base.uiTone === "twilight" ? 0.12 : 0.0));

  let glowA = [...base.glowA];
  let glowAAlpha = base.glowAAlpha;
  let glow = [...base.glow];
  let glowAlpha = base.glowAlpha;

  if (domScene === "cloudy" || domScene === "rain" || domScene === "thunderstorm" || domScene === "snow" || domScene === "fog") {
    const daySky = wp[domScene] || wp.cloudy;
    const nightSky = wp[`${domScene}-night`] || wp["cloudy-night"];
    const targetSky = [0, 1, 2, 3].map((i) => mixRgb(nightSky[i], daySky[i], dayMix));
    const weatherBlend = domScene === "cloudy" ? clamp(0.72 + coverFrac * 0.24, 0.76, 0.96) : 0.90;
    sky = [0, 1, 2, 3].map((i) => mixRgb(sky[i], targetSky[i], weatherBlend));
    sunVis *= domScene === "fog" ? 0.14 * dayMix : (domScene === "cloudy" ? 0.06 * dayMix : 0.0);
    rayStrength *= domScene === "cloudy" ? 0.08 * dayMix : 0.0;
    warmClouds *= domScene === "cloudy" ? 0.22 * dayMix : 0.10 * dayMix;
    starVis = 0;
    moonVis = 0;
    // Soft upper diffuse overcast light by day vs subdued dark slate by night (never unobstructed sun)
    glowA = mixRgb([120, 145, 195], [218, 232, 248], dayMix);
    glow = glowA;
    glowAAlpha = domScene === "cloudy" || domScene === "snow" || domScene === "fog" ? (0.04 + 0.18 * dayMix) : (0.03 + 0.10 * dayMix);
    glowAlpha = glowAAlpha;
  } else {
    // Partly cloudy or clear-with-high-clouds softens direct rays and hides night stars under heavy overcast
    const skyDamp = domScene === "partly-cloudy" || domScene === "partly-cloudy-night"
      ? clamp((coverFrac - 0.15) * 0.45, 0.05, 0.38)
      : clamp((coverFrac - 0.45) * 0.42, 0, 0.30);
    if (skyDamp > 0.01) {
      const targetSky = [0, 1, 2, 3].map((i) => mixRgb(wp["cloudy-night"][i], wp.cloudy[i], dayMix));
      sky = [0, 1, 2, 3].map((i) => mixRgb(sky[i], targetSky[i], skyDamp));
    }
    const nightClear = clamp(1 - Math.max(0, coverFrac - 0.18) / 0.72, 0.04, 1);
    starVis *= domScene === "clear-night" || domScene === "partly-cloudy-night" ? nightClear : (base.starVis * nightClear);
    moonVis *= domScene === "clear-night" || domScene === "partly-cloudy-night" ? clamp(1 - coverFrac * 0.72, 0.12, 1) : (base.moonVis * 0.85);
    sunVis *= 1 - coverFrac * 0.45;
    rayStrength *= 1 - coverFrac * 0.35;
  }

  // Sun elevation arc (0 at horizon, 1 at solar noon)
  const solarElevation = solarElevRaw;
  const meteorAllowed = (domScene === "clear-night" || domScene === "partly-cloudy-night")
    && starVis >= 0.42
    && coverPct <= 42;

  return {
    phaseId: base.phaseId,
    nextPhaseId: base.nextPhaseId,
    phaseMix: base.phaseMix,
    uiTone: base.uiTone,
    isDaytime,
    dayMix,
    nowMin,
    srMin: sr,
    ssMin: ss,
    dayProgress,
    solarElevation,
    coverPct,
    sky,
    glowA,
    glowAAlpha,
    glow,
    glowAlpha,
    sunCore: base.sunCore,
    sunHalo: base.sunHalo,
    rayRgb: base.rayRgb,
    sunVis: clamp(sunVis, 0, 1),
    rayStrength: clamp(rayStrength, 0, 1.25),
    rayLen: base.rayLen,
    warmClouds: clamp(warmClouds, 0, 1),
    hazeAlpha: base.hazeAlpha,
    starVis: clamp(starVis, 0, 1),
    moonVis: clamp(moonVis, 0, 1),
    meteorAllowed,
  };
}
