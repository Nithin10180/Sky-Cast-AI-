/**
 * SkyCast AI unified Canvas 2D atmospheric weather engine.
 *
 * Renders realistic multi-layer skies at ~30 FPS (capped DPR <= 1.5),
 * pauses automatically when the tab is hidden or animations are disabled,
 * and paints a single clean static atmospheric frame in reduced-motion mode.
 */
import { motionAllowed, on, resolvedTheme, state } from "./store.js";
import { clamp, computeAtmosphereState, lerp, rgbCss } from "./atmosphere.js";

const VALID_DOM_SCENES = new Set([
  "sunny",
  "partly-cloudy",
  "partly-cloudy-night",
  "cloudy",
  "rain",
  "thunderstorm",
  "snow",
  "fog",
  "sunrise",
  "sunset",
  "clear-night",
]);

// Purely visual atmospheric preview defaults — never introduce sample temperatures into live data.
export const PREVIEW_DEFAULTS = {
  morning: { scene: "morning", simulatedMinutes: 485, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 18, precipitation_mm: 0, wind_speed_kmh: 9, wind_direction_deg: 210, weather: { code: 1, description: "Morning sunlight" } },
  sunny: { scene: "sunny", simulatedMinutes: 730, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 12, precipitation_mm: 0, wind_speed_kmh: 9, wind_direction_deg: 235, weather: { code: 0, description: "Clear sky (Midday)" } },
  afternoon: { scene: "afternoon", simulatedMinutes: 925, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 16, precipitation_mm: 0, wind_speed_kmh: 12, wind_direction_deg: 245, weather: { code: 0, description: "Warm afternoon" } },
  "golden-hour": { scene: "golden-hour", simulatedMinutes: 1052, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 22, precipitation_mm: 0, wind_speed_kmh: 10, wind_direction_deg: 255, weather: { code: 1, description: "Golden hour" } },
  "partly-cloudy": { scene: "partly-cloudy", simulatedMinutes: 790, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 52, precipitation_mm: 0, wind_speed_kmh: 14, wind_direction_deg: 245, weather: { code: 2, description: "Partly cloudy" } },
  cloudy: { scene: "cloudy", simulatedMinutes: 810, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 94, precipitation_mm: 0, wind_speed_kmh: 18, wind_direction_deg: 255, weather: { code: 3, description: "Overcast" } },
  drizzle: { scene: "rain", subScene: "drizzle", simulatedMinutes: 860, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 88, precipitation_mm: 0.4, wind_speed_kmh: 13, wind_direction_deg: 230, weather: { code: 53, description: "Moderate drizzle" } },
  "heavy-rain": { scene: "rain", subScene: "heavy-rain", simulatedMinutes: 900, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 98, precipitation_mm: 7.5, wind_speed_kmh: 28, wind_direction_deg: 220, weather: { code: 65, description: "Heavy rain" } },
  thunderstorm: { scene: "thunderstorm", simulatedMinutes: 1010, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 99, precipitation_mm: 11.2, wind_speed_kmh: 36, wind_direction_deg: 215, weather: { code: 95, description: "Thunderstorm" } },
  twilight: { scene: "twilight", simulatedMinutes: 1126, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 16, precipitation_mm: 0, wind_speed_kmh: 8, wind_direction_deg: 225, weather: { code: 0, description: "Civil twilight & Blue hour" } },
  "clear-night": { scene: "clear-night", simulatedMinutes: 1360, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 10, precipitation_mm: 0, wind_speed_kmh: 7, wind_direction_deg: 200, weather: { code: 0, description: "Clear night" } },
  snow: { scene: "snow", simulatedMinutes: 660, sunrise: "2026-12-14T07:40", sunset: "2026-12-14T16:20", cloud_cover_pct: 86, precipitation_mm: 2.2, wind_speed_kmh: 19, wind_direction_deg: 310, weather: { code: 73, description: "Moderate snow" } },
  fog: { scene: "fog", simulatedMinutes: 420, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 90, precipitation_mm: 0, wind_speed_kmh: 6, wind_direction_deg: 180, weather: { code: 45, description: "Fog" } },
  sunrise: { scene: "sunrise", simulatedMinutes: 382, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 24, precipitation_mm: 0, wind_speed_kmh: 8, wind_direction_deg: 115, weather: { code: 1, description: "Sunrise" } },
  sunset: { scene: "sunset", simulatedMinutes: 1090, sunrise: "2026-12-14T06:15", sunset: "2026-12-14T18:15", cloud_cover_pct: 28, precipitation_mm: 0, wind_speed_kmh: 11, wind_direction_deg: 265, weather: { code: 1, description: "Sunset" } },
};

const lightningListeners = new Set();
export function onLightning(fn) {
  lightningListeners.add(fn);
  return () => lightningListeners.delete(fn);
}

let canvas, ctx;
let width = 0, height = 0, dpr = 1;
let rawScene = "clear-night";
let domScene = "clear-night";
let subScene = "clear-night";
let weatherMeta = {};
let atmos = computeAtmosphereState("clear-night", {}, "dark");

export const getAtmospherePhase = () => atmos.phaseId;

let raf = 0;
let lastFrameMs = 0;
let simTime = 0;
let nextBoltAt = 0;
let activeBolt = null;
let thunderLitTimer = 0;
let nextMeteorAt = 0;
let activeMeteor = null;

// Procedural sprite caches
const sprites = {
  ready: false,
  ray: null,
  rayPulse: null,
  cirrusBright: [],
  cirrusWarm: [],
  cirrusGold: [],
  cumulusLight: [],
  cumulusGold: [],
  cumulusOvercastDay: [],
  cumulusRainDay: [],
  cumulusStorm: [],
};

// Dynamic particle pools
let clouds = [];
let stars = [];
let sunMotes = [];
let rainDrops = [];
let rainSplashes = [];
let glassDrops = [];
let snowFlakes = [];
let fogBands = [];

const rand = (min, max) => min + Math.random() * (max - min);

function intensityScale() {
  const lvl = state.weatherFx?.intensity || "high";
  if (lvl === "low") return 0.58;
  if (lvl === "high") return 1.38;
  return 1.0;
}

function fxFlag(name) {
  return state.weatherFx?.[name] !== false;
}

function getRainTier() {
  if (subScene === "thunderstorm" || domScene === "thunderstorm") return "heavy";
  if (subScene === "drizzle") return "drizzle";
  if (subScene === "heavy-rain") return "heavy";
  const code = Number(weatherMeta?.weather?.code ?? weatherMeta?.code);
  const precip = Number(weatherMeta?.precipitation_mm ?? weatherMeta?.precipitation ?? 0);
  if (code >= 51 && code <= 57) return "drizzle";
  if (code === 65 || code === 67 || code === 82 || code >= 95 || precip >= 5.0) return "heavy";
  if (code === 63 || code === 81 || precip >= 1.5) return "moderate";
  if (code === 61 || code === 80 || precip > 0) return "light";
  return "moderate";
}

function resolveSceneIds(scene, details = {}) {
  const key = (scene || "clear-night").toLowerCase();
  const code = Number(details?.weather?.code ?? details?.code);
  const precip = Number(details?.precipitation_mm ?? details?.precipitation ?? 0);

  let nextSub = key;
  let nextDom = key;

  if (key === "drizzle") {
    nextDom = "rain";
    nextSub = "drizzle";
  } else if (key === "heavy-rain") {
    nextDom = "rain";
    nextSub = "heavy-rain";
  } else if (key === "morning" || key === "afternoon" || key === "golden-hour") {
    nextDom = "sunny";
    nextSub = key;
  } else if (key === "twilight") {
    nextDom = "clear-night";
    nextSub = "twilight";
  } else if (key === "clear") {
    nextDom = "sunny";
    nextSub = "sunny";
  } else if (key === "partly") {
    nextDom = "partly-cloudy";
    nextSub = "partly-cloudy";
  } else if (key === "rain") {
    if ((code >= 51 && code <= 57) || (Number.isFinite(precip) && precip > 0 && precip < 0.7 && !Number.isFinite(code))) {
      nextSub = "drizzle";
    } else if (code === 65 || code === 67 || code === 82 || precip >= 5.0) {
      nextSub = "heavy-rain";
    }
  }

  if (!VALID_DOM_SCENES.has(nextDom)) nextDom = "cloudy";
  return { nextDom, nextSub };
}

function buildOffscreenSprites() {
  if (sprites.ready || typeof document === "undefined") return;

  // 1. Feathered volumetric ray sprite (vertical gradient + soft Gaussian-like horizontal profile)
  const rayC = document.createElement("canvas");
  rayC.width = 96;
  rayC.height = 512;
  const rctx = rayC.getContext("2d");
  const img = rctx.createImageData(rayC.width, rayC.height);
  const data = img.data;
  for (let y = 0; y < rayC.height; y++) {
    const v = y / (rayC.height - 1);
    const lenFade = Math.sin(Math.min(1, v * 3.5) * (Math.PI / 2)) * Math.pow(Math.max(0, 1 - v), 1.55);
    for (let x = 0; x < rayC.width; x++) {
      const u = (x / (rayC.width - 1)) * 2 - 1;
      const cross = Math.pow(Math.max(0, 1 - u * u), 2.1);
      const a = clamp(cross * lenFade * 255, 0, 255);
      const idx = (y * rayC.width + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 246;
      data[idx + 2] = 216;
      data[idx + 3] = Math.round(a);
    }
  }
  rctx.putImageData(img, 0, 0);
  sprites.ray = rayC;

  // 1b. Elongated Gaussian light packet that flows continuously downward along sunlight rays
  const pulseC = document.createElement("canvas");
  pulseC.width = 80;
  pulseC.height = 256;
  const pctx = pulseC.getContext("2d");
  const pimg = pctx.createImageData(pulseC.width, pulseC.height);
  const pdata = pimg.data;
  for (let y = 0; y < pulseC.height; y++) {
    const vy = (y / (pulseC.height - 1)) * 2 - 1;
    const fy = Math.pow(Math.max(0, 1 - vy * vy), 1.9);
    for (let x = 0; x < pulseC.width; x++) {
      const ux = (x / (pulseC.width - 1)) * 2 - 1;
      const fx = Math.pow(Math.max(0, 1 - ux * ux), 2.2);
      const idx = (y * pulseC.width + x) * 4;
      pdata[idx] = 255;
      pdata[idx + 1] = 247;
      pdata[idx + 2] = 218;
      pdata[idx + 3] = Math.round(clamp(fx * fy * 255, 0, 255));
    }
  }
  pctx.putImageData(pimg, 0, 0);
  sprites.rayPulse = pulseC;

  // 2. Cirrus wispy streak sprites (3 variations each for bright white & warm sunrise/sunset)
  const makeCirrus = (rgbTop, rgbBot) => {
    const c = document.createElement("canvas");
    c.width = 560;
    c.height = 140;
    const g = c.getContext("2d");
    const blobs = 36;
    for (let i = 0; i < blobs; i++) {
      const t = i / (blobs - 1);
      const bx = 65 + t * 430 + rand(-24, 24);
      const by = 68 + Math.sin(t * Math.PI * 1.4 + rand(0, 0.8)) * 14 + rand(-12, 12);
      const rx = rand(48, 125) * (1.1 - Math.abs(t - 0.5) * 0.55);
      const ry = rand(7, 17);
      const alpha = rand(0.052, 0.105) * (1 - Math.abs(t - 0.5) * 0.65);
      g.save();
      g.translate(bx, by);
      g.rotate(rand(-0.04, 0.04));
      g.scale(1, ry / rx);
      const grad = g.createRadialGradient(0, -rx * 0.15, 0, 0, 0, rx);
      grad.addColorStop(0, `rgba(${rgbTop}, ${alpha})`);
      grad.addColorStop(0.55, `rgba(${rgbBot}, ${alpha * 0.6})`);
      grad.addColorStop(1, `rgba(${rgbBot}, 0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, rx, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    return c;
  };

  // 3. Soft realistic cumulus / storm bank sprites
  const makeCumulus = (rgbTop, rgbBot, density = 1) => {
    const c = document.createElement("canvas");
    c.width = 520;
    c.height = 200;
    const g = c.getContext("2d");
    const puffs = Math.round(44 * density);
    for (let i = 0; i < puffs; i++) {
      const t = Math.random();
      const bx = 85 + t * 350;
      const arch = Math.sin(t * Math.PI);
      const by = 122 - arch * rand(10, 48) + rand(-14, 16);
      const r = rand(36, 78) * (0.65 + arch * 0.55);
      const isTop = by < 102;
      const col = isTop ? rgbTop : rgbBot;
      const alpha = rand(0.048, 0.11) * density;
      g.save();
      g.translate(bx, by);
      g.scale(1.35, 0.72);
      const grad = g.createRadialGradient(0, -r * 0.18, r * 0.05, 0, 0, r);
      grad.addColorStop(0, `rgba(${col}, ${alpha})`);
      grad.addColorStop(0.58, `rgba(${rgbBot}, ${alpha * 0.55})`);
      grad.addColorStop(1, `rgba(${rgbBot}, 0)`);
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, r, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    return c;
  };

  for (let i = 0; i < 3; i++) {
    sprites.cirrusBright.push(makeCirrus("255,255,255", "225,238,255"));
    sprites.cirrusWarm.push(makeCirrus("255,224,218", "242,168,186"));
    sprites.cirrusGold.push(makeCirrus("255,240,206", "248,200,148"));
    sprites.cumulusLight.push(makeCumulus("255,255,255", "195,212,235", 1.0));
    sprites.cumulusGold.push(makeCumulus("255,238,208", "228,182,162", 1.05));
    sprites.cumulusOvercastDay.push(makeCumulus("224,234,246", "126,146,174", 1.18));
    sprites.cumulusRainDay.push(makeCumulus("176,192,216", "74,94,124", 1.32));
    sprites.cumulusStorm.push(makeCumulus("132,154,190", "30,44,72", 1.45));
  }
  sprites.ready = true;
}

function windVector() {
  const speed = clamp(Number(weatherMeta?.wind_speed_kmh ?? 10) || 10, 0, 90);
  const dirDeg = Number(weatherMeta?.wind_direction_deg ?? 225);
  const rad = ((Number.isFinite(dirDeg) ? dirDeg : 225) * Math.PI) / 180;
  // Subtle directional bias (-1..+1) mixed with gentle default rightward flow for readability
  const bias = Math.sin(rad) * 0.65 + 0.35;
  return { speed, bias };
}

function buildSceneEntities() {
  clouds = [];
  stars = [];
  sunMotes = [];
  rainDrops = [];
  rainSplashes = [];
  glassDrops = [];
  snowFlakes = [];
  fogBands = [];

  const scale = intensityScale();
  const mobileFactor = width < 680 ? 0.68 : 1;
  const cover = Number(weatherMeta?.cloud_cover_pct);
  const { speed: windKm } = windVector();
  const windFactor = 0.65 + clamp(windKm / 32, 0, 1.4);

  // Clouds
  let cloudCount = 0;
  let cirrusOnly = false;
  if (domScene === "sunny") {
    cirrusOnly = true;
    const pct = Number.isFinite(cover) ? cover : 14;
    cloudCount = Math.max(3, Math.round((3 + pct / 16) * Math.min(1.15, scale)));
  } else if (domScene === "partly-cloudy" || domScene === "partly-cloudy-night") {
    const pct = Number.isFinite(cover) ? cover : 50;
    cloudCount = Math.max(6, Math.round((5 + pct / 13) * Math.min(1.2, scale)));
  } else if (domScene === "sunrise" || domScene === "sunset") {
    cirrusOnly = true;
    cloudCount = 6;
  } else if (domScene === "cloudy" || domScene === "rain" || domScene === "thunderstorm") {
    cloudCount = Math.round(9 * Math.min(1.2, scale));
  } else if (domScene === "clear-night") {
    cirrusOnly = true;
    cloudCount = 3;
  }

  for (let i = 0; i < cloudCount; i++) {
    const isCumulus = !cirrusOnly && (domScene === "cloudy" || domScene === "rain" || domScene === "thunderstorm" || i % 2 === 0);
    clouds.push({
      x: rand(-0.25, 1.05) * width,
      y: cirrusOnly ? rand(0.06, 0.44) * height : rand(0.02, 0.46) * height,
      w: rand(width * 0.34, width * 0.64),
      h: cirrusOnly ? rand(height * 0.08, height * 0.16) : rand(height * 0.16, height * 0.30),
      vx: rand(4, 15) * windFactor * (isCumulus ? 0.92 : 0.65),
      alpha: cirrusOnly ? rand(0.58, 0.88) : rand(0.58, 0.92),
      variant: i % 3,
      isCumulus,
      depth: rand(0.48, 1.32),
      phase: rand(0, Math.PI * 2),
    });
  }

  // Stars (clear night, partly cloudy night, dawn & twilight transition)
  if (domScene === "clear-night" || domScene === "partly-cloudy-night" || atmos.starVis > 0.08) {
    const starCount = Math.round((domScene === "clear-night" ? 105 : 64) * mobileFactor * scale);
    for (let i = 0; i < starCount; i++) {
      stars.push({
        x: Math.random() * width,
        y: Math.random() * height * 0.78,
        r: rand(0.55, 1.95),
        base: rand(0.28, 0.94),
        speed: rand(0.75, 2.3),
        phase: rand(0, Math.PI * 2),
        warm: i % 7 === 0,
      });
    }
  }

  // Rain + rain-on-glass
  if (domScene === "rain" || domScene === "thunderstorm") {
    const tier = getRainTier();
    const baseCounts = { drizzle: 42, light: 84, moderate: 132, heavy: 196 };
    const count = Math.round((baseCounts[tier] || 110) * mobileFactor * scale);
    for (let i = 0; i < count; i++) {
      const layerRoll = Math.random();
      const layer = layerRoll < 0.28 ? 0 : (layerRoll < 0.76 ? 1 : 2);
      const tierMult = tier === "drizzle" ? 0.65 : (tier === "heavy" ? 1.25 : 1.0);
      rainDrops.push({
        x: Math.random() * width * 1.2 - width * 0.1,
        y: Math.random() * height,
        layer,
        len: (layer === 0 ? rand(10, 16) : layer === 1 ? rand(18, 30) : rand(28, 46)) * (tier === "drizzle" ? 0.62 : 1),
        width: layer === 0 ? 0.8 : (layer === 1 ? 1.2 : 1.75),
        vy: (layer === 0 ? rand(360, 500) : layer === 1 ? rand(620, 820) : rand(900, 1220)) * tierMult,
        alpha: layer === 0 ? rand(0.14, 0.24) : layer === 1 ? rand(0.26, 0.42) : rand(0.42, 0.62),
      });
    }

    const glassCount = Math.round((tier === "drizzle" ? 12 : tier === "heavy" ? 26 : 18) * mobileFactor);
    for (let i = 0; i < glassCount; i++) {
      // Favor outer regions subtly while keeping particles lightweight
      glassDrops.push({
        x: Math.random() * width,
        y: Math.random() * height,
        r: rand(1.6, 3.8),
        vy: Math.random() < 0.45 ? rand(10, 32) : 0,
        wobble: rand(0, Math.PI * 2),
        trail: [],
      });
    }
  }

  // Snow
  if (domScene === "snow") {
    const precip = Number(weatherMeta?.precipitation_mm ?? 1.5);
    const mult = precip >= 3 ? 1.3 : 1.0;
    const count = Math.round(96 * mobileFactor * scale * mult);
    for (let i = 0; i < count; i++) {
      const layer = i % 3;
      snowFlakes.push({
        x: Math.random() * width,
        y: Math.random() * height,
        layer,
        r: layer === 0 ? rand(1.1, 2.1) : layer === 1 ? rand(2.3, 3.8) : rand(4.0, 5.8),
        vy: (layer === 0 ? rand(24, 42) : layer === 1 ? rand(46, 74) : rand(76, 112)),
        phase: rand(0, Math.PI * 2),
        alpha: layer === 0 ? rand(0.32, 0.52) : layer === 1 ? rand(0.55, 0.80) : rand(0.45, 0.72),
      });
    }
  }

  // Sunlit atmospheric motes
  if (domScene === "sunny" || domScene === "partly-cloudy" || domScene === "sunrise" || domScene === "sunset") {
    const moteCount = Math.round((domScene === "sunny" ? 16 : 10) * mobileFactor * Math.min(1.25, scale));
    for (let i = 0; i < moteCount; i++) {
      sunMotes.push({
        x: rand(0.18, 0.96) * width,
        y: rand(0.12, 0.88) * height,
        r: rand(1.4, 3.8),
        vx: rand(-10, -3),
        vy: rand(3, 9),
        phase: rand(0, Math.PI * 2),
        alpha: rand(0.08, 0.24),
      });
    }
  }

  // Horizon rain splashes
  if (domScene === "rain" || domScene === "thunderstorm") {
    const tier = getRainTier();
    const splashCount = Math.round((tier === "drizzle" ? 6 : tier === "heavy" ? 16 : 11) * mobileFactor);
    for (let i = 0; i < splashCount; i++) {
      rainSplashes.push({
        x: Math.random() * width,
        y: rand(height * 0.91, height * 0.99),
        age: Math.random() * 0.4,
        life: rand(0.24, 0.42),
        maxR: rand(5, 11),
      });
    }
  }

  // Fog bands
  if (domScene === "fog") {
    const bandCount = Math.round(7 * Math.min(1.2, scale));
    for (let i = 0; i < bandCount; i++) {
      fogBands.push({
        x: rand(-0.3, 0.9) * width,
        y: rand(0.08, 0.84) * height,
        w: rand(width * 0.55, width * 0.95),
        h: rand(height * 0.16, height * 0.34),
        vx: rand(6, 15) * (i % 2 === 0 ? 1 : -0.65),
        alpha: rand(0.14, 0.28),
      });
    }
  }

  nextBoltAt = simTime + (domScene === "thunderstorm" ? rand(0.45, 0.78) : rand(3.2, 7.5));
  activeBolt = null;
  nextMeteorAt = simTime + rand(6.5, 14.5);
  activeMeteor = null;
}

function sunPosition() {
  const mobile = width < 640;
  const minY = mobile ? 114 : 132;
  if (domScene === "sunrise" || atmos.phaseId === "dawn" || atmos.phaseId === "sunrise") {
    return { x: width * (mobile ? 0.81 : 0.83), y: Math.max(minY + 40, height * 0.41), scale: 0.96 };
  }
  if (domScene === "sunset" || atmos.phaseId === "sunset" || atmos.phaseId === "civil-twilight") {
    return { x: width * (mobile ? 0.79 : 0.81), y: Math.max(minY + 50, height * 0.45), scale: 0.94 };
  }
  if (atmos.phaseId === "golden-hour") {
    return { x: width * (mobile ? 0.82 : 0.84), y: Math.max(minY + 32, height * 0.34), scale: 0.98 };
  }
  const elev = clamp(atmos.solarElevation || 0.7, 0.15, 1.0);
  const xFrac = lerp(mobile ? 0.82 : 0.84, mobile ? 0.87 : 0.90, elev);
  const yTarget = lerp(height * 0.31, height * (mobile ? 0.145 : 0.155), elev);
  return {
    x: width * xFrac,
    y: Math.max(minY, yTarget),
    scale: (mobile ? 0.88 : 1.04) * lerp(0.95, 1.06, elev),
  };
}

function computeCloudOcclusion(sx, sy) {
  if (domScene === "sunny") return 0.06;
  if (domScene !== "partly-cloudy") return 0;
  const baseCover = clamp((Number(weatherMeta?.cloud_cover_pct ?? 50) || 50) / 100, 0.25, 0.85);
  let overlap = 0;
  for (const c of clouds) {
    const cx = c.x + c.w * 0.5;
    const cy = c.y + c.h * 0.5;
    const dx = Math.abs(cx - sx) / (c.w * 0.52);
    const dy = Math.abs(cy - sy) / (c.h * 0.58);
    if (dx < 1 && dy < 1) {
      overlap = Math.max(overlap, (1 - dx) * (1 - dy) * 0.72);
    }
  }
  return clamp(baseCover * 0.42 + overlap * 0.55, 0.18, 0.78);
}

function rayCloudFactor(sx, sy, absAngle) {
  if (!clouds.length || (domScene !== "sunny" && domScene !== "partly-cloudy")) return 1.0;
  const dx = Math.cos(absAngle);
  const dy = Math.sin(absAngle);
  const sampleDist = Math.min(width, height) * 0.24;
  const px = sx + dx * sampleDist;
  const py = sy + dy * sampleDist;
  let cover = 0;
  for (const c of clouds) {
    const cx = c.x + c.w * 0.5;
    const cy = c.y + c.h * 0.5;
    const rx = Math.max(40, c.w * 0.45);
    const ry = Math.max(20, c.h * 0.55);
    const d2 = ((px - cx) * (px - cx)) / (rx * rx) + ((py - cy) * (py - cy)) / (ry * ry);
    if (d2 < 1.35) {
      cover = Math.max(cover, (1.35 - d2) * 0.42);
    }
  }
  // Center occlusion softens ray slightly; passing cloud edge creates soft silver break
  return clamp(1.06 - cover, 0.52, 1.18);
}

function drawSunAndRays(sx, sy, dimScale, occlusion) {
  const isLight = resolvedTheme() === "light";
  const visibility = clamp((1 - occlusion) * clamp(atmos.sunVis, 0.12, 1), 0.12, 1);
  if (visibility < 0.08) return;
  const minDim = Math.min(width, height);
  const maxDim = Math.max(width, height);
  const warmMix = clamp(atmos.warmClouds, 0, 1);
  const coreRgb = `${atmos.sunCore[0]},${atmos.sunCore[1]},${atmos.sunCore[2]}`;
  const haloRgb = `${atmos.sunHalo[0]},${atmos.sunHalo[1]},${atmos.sunHalo[2]}`;
  const rayTint = `${atmos.rayRgb[0]},${atmos.rayRgb[1]},${atmos.rayRgb[2]}`;
  const atmosPulse = 0.94 + 0.06 * Math.sin(simTime * 0.42) + 0.03 * Math.cos(simTime * 0.27);

  ctx.save();
  ctx.globalCompositeOperation = isLight ? "lighter" : "screen";

  // Wide atmospheric scattering haze gently shifting over ~15s cycle
  const hazeR = maxDim * (0.54 + warmMix * 0.10) * dimScale * (0.97 + 0.04 * Math.sin(simTime * 0.36));
  const gHaze = ctx.createRadialGradient(sx, sy, 0, sx, sy, hazeR);
  gHaze.addColorStop(0, `rgba(${haloRgb}, ${((0.26 + atmos.hazeAlpha * 0.35) * visibility * atmosPulse).toFixed(3)})`);
  gHaze.addColorStop(0.36, `rgba(${rayTint}, ${(0.14 * visibility * atmosPulse).toFixed(3)})`);
  gHaze.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = gHaze;
  ctx.beginPath();
  ctx.arc(sx, sy, hazeR, 0, Math.PI * 2);
  ctx.fill();

  // Golden/warm outer corona
  const haloR = minDim * (0.25 + warmMix * 0.04) * dimScale * (0.97 + 0.05 * Math.cos(simTime * 0.52));
  const gHalo = ctx.createRadialGradient(sx, sy, 0, sx, sy, haloR);
  gHalo.addColorStop(0, `rgba(${coreRgb}, ${(0.58 * visibility * atmosPulse).toFixed(3)})`);
  gHalo.addColorStop(0.36, `rgba(${haloRgb}, ${(0.28 * visibility).toFixed(3)})`);
  gHalo.addColorStop(1, `rgba(${haloRgb}, 0)`);
  ctx.fillStyle = gHalo;
  ctx.beginPath();
  ctx.arc(sx, sy, haloR, 0, Math.PI * 2);
  ctx.fill();

  // Bright stationary solar core
  const coreR = minDim * 0.088 * dimScale;
  const gCore = ctx.createRadialGradient(sx, sy, 0, sx, sy, coreR);
  gCore.addColorStop(0, `rgba(255,255,255,${(0.98 * visibility).toFixed(3)})`);
  gCore.addColorStop(0.28, `rgba(${coreRgb},${(0.86 * visibility).toFixed(3)})`);
  gCore.addColorStop(0.62, `rgba(${haloRgb},${(0.40 * visibility).toFixed(3)})`);
  gCore.addColorStop(1, `rgba(${haloRgb},0)`);
  ctx.fillStyle = gCore;
  ctx.beginPath();
  ctx.arc(sx, sy, coreR, 0, Math.PI * 2);
  ctx.fill();

  // Continuous living volumetric diagonal sunlight rays + traveling light streams (8–20s cycles)
  const rayStr = clamp(atmos.rayStrength, 0, 1.25);
  if (fxFlag("sunRays") && sprites.ray && rayStr > 0.04) {
    const rays = [
      { angle: -0.37, width: 0.14, len: 0.86, alpha: 0.125, speed: 0.34, flow: 0.08, phase: 0.2 },
      { angle: -0.24, width: 0.21, len: 1.04, alpha: 0.165, speed: 0.42, flow: 0.11, phase: 1.1 },
      { angle: -0.12, width: 0.15, len: 0.96, alpha: 0.195, speed: 0.51, flow: 0.09, phase: 2.0 },
      { angle: 0.00, width: 0.27, len: 1.16, alpha: 0.180, speed: 0.37, flow: 0.10, phase: 2.8 },
      { angle: 0.11, width: 0.13, len: 0.92, alpha: 0.160, speed: 0.58, flow: 0.12, phase: 3.9 },
      { angle: 0.22, width: 0.22, len: 1.02, alpha: 0.140, speed: 0.46, flow: 0.08, phase: 4.7 },
      { angle: 0.33, width: 0.16, len: 0.84, alpha: 0.110, speed: 0.39, flow: 0.10, phase: 5.5 },
      { angle: 0.43, width: 0.13, len: 0.76, alpha: 0.085, speed: 0.49, flow: 0.11, phase: 6.1 },
    ];
    // Aim downward-left diagonally across the hero center toward lower-left sky
    const axisAngle = Math.atan2(height * 0.62 - sy, width * 0.34 - sx);
    const rayScale = maxDim * 1.02 * (atmos.rayLen || 1.0);
    const iScale = clamp(intensityScale(), 0.72, 1.28) * rayStr;

    for (const r of rays) {
      const sway = Math.sin(simTime * r.speed + r.phase);
      const swayB = Math.cos(simTime * (r.speed * 0.74) + r.phase * 1.3);
      const absAngle = axisAngle + r.angle + swayB * 0.028;
      const cloudBreak = rayCloudFactor(sx, sy, absAngle);
      const breathe = 0.82 + 0.18 * sway;
      const beamAlpha = r.alpha * visibility * breathe * cloudBreak * iScale;
      if (beamAlpha < 0.01) continue;

      const bw = rayScale * r.width * (0.90 + 0.14 * swayB);
      const bh = rayScale * r.len * (0.91 + 0.12 * sway);

      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(absAngle - Math.PI / 2);

      // Base feathered beam
      ctx.globalAlpha = beamAlpha;
      ctx.drawImage(sprites.ray, -bw * 0.5, 0, bw, bh);

      // Continuous flowing light streams gliding downward along each beam
      if (sprites.rayPulse) {
        for (let k = 0; k < 2; k++) {
          const prog = (simTime * r.flow + r.phase * 0.17 + k * 0.5) % 1;
          const dist = bh * (0.04 + prog * 0.76);
          const packetH = bh * 0.42;
          const packetW = bw * (0.72 + prog * 0.34);
          const env = Math.sin(prog * Math.PI);
          ctx.globalAlpha = beamAlpha * 0.72 * env;
          ctx.drawImage(sprites.rayPulse, -packetW * 0.5, dist - packetH * 0.35, packetW, packetH);
        }
      }
      ctx.restore();
    }
  }

  // Ultra-subtle warm horizon shimmer strictly during warm sunlit afternoons (>= 30 °C)
  const tempC = Number(weatherMeta?.temperature_c);
  if ((atmos.phaseId === "afternoon" || atmos.phaseId === "golden-hour") && domScene === "sunny" && Number.isFinite(tempC) && tempC >= 30 && motionAllowed()) {
    const shimY = height * 0.88 + Math.sin(simTime * 1.1) * 4;
    const shimG = ctx.createLinearGradient(0, shimY - 24, 0, height);
    shimG.addColorStop(0, "rgba(255, 224, 170, 0)");
    shimG.addColorStop(0.5, `rgba(255, 224, 170, ${(0.032 + 0.012 * Math.sin(simTime * 1.9)).toFixed(3)})`);
    shimG.addColorStop(1, "rgba(255, 210, 155, 0)");
    ctx.fillStyle = shimG;
    ctx.fillRect(0, shimY - 24, width, height - shimY + 24);
  }

  ctx.restore();
}

function drawLensFlares(sx, sy, occlusion) {
  if (!fxFlag("lensFlare")) return;
  const visibility = clamp((1 - occlusion * 1.15) * atmos.sunVis * clamp(atmos.rayStrength + 0.25, 0, 1), 0.10, 1);
  if (visibility < 0.15) return;

  const fx = width * 0.40;
  const fy = height * 0.58;
  const vx = fx - sx;
  const vy = fy - sy;
  const minDim = Math.min(width, height);
  const golden = atmos.warmClouds > 0.35;

  const flares = [
    { t: 0.24, r: 0.025, rgb: "255,244,210", alpha: 0.14, ring: false, speed: 0.36 },
    { t: 0.39, r: 0.040, rgb: golden ? "255,205,155" : "195,232,255", alpha: 0.12, ring: true, speed: 0.29 },
    { t: 0.56, r: 0.060, rgb: golden ? "255,190,150" : "178,224,255", alpha: 0.105, ring: false, speed: 0.33 },
    { t: 0.76, r: 0.084, rgb: "205,224,255", alpha: 0.095, ring: true, speed: 0.25 },
    { t: 0.96, r: 0.032, rgb: "255,238,198", alpha: 0.10, ring: false, speed: 0.41 },
  ];

  ctx.save();
  ctx.globalCompositeOperation = "screen";
  for (let i = 0; i < flares.length; i++) {
    const f = flares[i];
    const tShift = f.t + Math.sin(simTime * f.speed + i * 1.4) * 0.022;
    const perp = Math.cos(simTime * (f.speed * 0.8) + i) * 7;
    const x = sx + vx * tShift + perp;
    const y = sy + vy * tShift - perp * 0.6;
    const r = minDim * f.r * (0.95 + 0.07 * Math.sin(simTime * 0.48 + i));
    const a = f.alpha * visibility * (0.85 + 0.15 * Math.cos(simTime * 0.42 + i));
    const grad = ctx.createRadialGradient(x, y, 0, x, y, r);
    if (f.ring) {
      grad.addColorStop(0, `rgba(${f.rgb}, ${(a * 0.18).toFixed(3)})`);
      grad.addColorStop(0.68, `rgba(${f.rgb}, ${(a * 0.55).toFixed(3)})`);
      grad.addColorStop(0.88, `rgba(${f.rgb}, ${(a * 0.95).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${f.rgb}, 0)`);
    } else {
      grad.addColorStop(0, `rgba(${f.rgb}, ${a.toFixed(3)})`);
      grad.addColorStop(0.7, `rgba(${f.rgb}, ${(a * 0.55).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${f.rgb}, 0)`);
    }
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawClouds(dt, animate) {
  if (!clouds.length || !sprites.ready) return;
  const roseClouds = domScene === "sunrise" || domScene === "sunset" || atmos.phaseId === "dawn" || atmos.phaseId === "civil-twilight";
  const goldClouds = !roseClouds && atmos.warmClouds >= 0.25;
  const stormClouds = domScene === "thunderstorm" || domScene === "rain" || domScene === "cloudy";
  const isNight = !atmos.isDaytime || domScene === "clear-night" || domScene === "partly-cloudy-night";
  const boltGlow = activeBolt ? activeBolt.life * 0.35 : 0;

  for (const c of clouds) {
    if (animate) {
      c.x += c.vx * c.depth * dt;
      if (c.x > width + c.w * 0.15) c.x = -c.w * 1.15;
    }
    let sheet;
    if (!c.isCumulus) {
      sheet = roseClouds ? sprites.cirrusWarm[c.variant] : (goldClouds ? sprites.cirrusGold[c.variant] : sprites.cirrusBright[c.variant]);
    } else if (stormClouds) {
      sheet = (atmos.isDaytime && domScene === "cloudy")
        ? sprites.cumulusOvercastDay[c.variant]
        : (atmos.isDaytime && domScene === "rain" ? sprites.cumulusRainDay[c.variant] : sprites.cumulusStorm[c.variant]);
    } else {
      sheet = (goldClouds || roseClouds) ? sprites.cumulusGold[c.variant] : sprites.cumulusLight[c.variant];
    }
    if (!sheet) continue;

    ctx.save();
    const yFloat = animate ? Math.sin(simTime * 0.28 + (c.phase || 0)) * 4 : 0;
    const opacityBreath = 0.88 + 0.12 * Math.sin(simTime * 0.34 + (c.phase || 0));
    let alpha = c.alpha * opacityBreath * (isNight ? (stormClouds ? 0.65 : 0.42) : 1);
    if (domScene === "thunderstorm" && boltGlow > 0.02) {
      alpha = Math.min(0.98, alpha + boltGlow * 0.42);
    }
    ctx.globalAlpha = alpha;
    ctx.drawImage(sheet, c.x, c.y + yFloat, c.w, c.h);
    ctx.restore();
  }
}

function drawMoonAndStars(dt) {
  if (atmos.starVis <= 0.02 && atmos.moonVis <= 0.02) return;
  const mobile = width < 640;
  const mx = width * (mobile ? 0.84 : 0.88);
  const my = Math.max(mobile ? 118 : 140, height * 0.175);
  const minDim = Math.min(width, height);

  // Stars (gradually fade in through civil twilight -> blue hour -> deep night; hidden by cloud cover)
  if (atmos.starVis > 0.02 && stars.length) {
    for (const s of stars) {
      const twinkle = 0.55 + 0.45 * Math.sin(simTime * s.speed + s.phase);
      const dx = s.x - mx;
      const dy = s.y - my;
      const distMoon = Math.hypot(dx, dy);
      const moonMask = atmos.moonVis > 0.1 ? clamp((distMoon - minDim * 0.06) / (minDim * 0.14), 0.1, 1) : 1;
      const horizonFade = clamp(1 - s.y / (height * 0.82), 0.1, 1);
      const a = s.base * twinkle * moonMask * horizonFade * atmos.starVis;
      if (a < 0.02) continue;
      ctx.fillStyle = s.warm ? `rgba(255, 240, 210, ${a.toFixed(3)})` : `rgba(225, 238, 255, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Soft shifting moonlight halo + glowing orb
  if (atmos.moonVis > 0.04) {
    const haloR = minDim * 0.24 * (0.96 + 0.05 * Math.sin(simTime * 0.45));
    const moonR = clamp(minDim * 0.036, 18, 34);
    const moonGlow = (0.88 + 0.12 * Math.cos(simTime * 0.38)) * atmos.moonVis;
    ctx.save();
    ctx.globalCompositeOperation = "screen";
    const gHalo = ctx.createRadialGradient(mx, my, moonR * 0.4, mx, my, haloR);
    gHalo.addColorStop(0, `rgba(210, 228, 255, ${(0.38 * moonGlow).toFixed(3)})`);
    gHalo.addColorStop(0.45, `rgba(150, 186, 255, ${(0.15 * moonGlow).toFixed(3)})`);
    gHalo.addColorStop(1, "rgba(120, 160, 255, 0)");
    ctx.fillStyle = gHalo;
    ctx.beginPath();
    ctx.arc(mx, my, haloR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    const gOrb = ctx.createRadialGradient(mx - moonR * 0.25, my - moonR * 0.25, moonR * 0.1, mx, my, moonR);
    gOrb.addColorStop(0, `rgba(252, 254, 255, ${(0.96 * atmos.moonVis).toFixed(3)})`);
    gOrb.addColorStop(0.75, `rgba(224, 236, 252, ${(0.88 * atmos.moonVis).toFixed(3)})`);
    gOrb.addColorStop(1, "rgba(190, 212, 244, 0.0)");
    ctx.fillStyle = gOrb;
    ctx.beginPath();
    ctx.arc(mx, my, moonR, 0, Math.PI * 2);
    ctx.fill();
  }

  // Occasional subtle night shooting star (strictly decorative on suitably clear night skies)
  if (atmos.meteorAllowed && motionAllowed() && simTime >= nextMeteorAt && !activeMeteor) {
    activeMeteor = {
      x: rand(width * 0.22, width * 0.72),
      y: rand(height * 0.08, height * 0.28),
      vx: rand(-340, -210),
      vy: rand(120, 210),
      age: 0,
      dur: rand(0.55, 0.85),
    };
    nextMeteorAt = simTime + rand(10.0, 21.0);
  }
  if (activeMeteor) {
    activeMeteor.age += dt;
    const p = activeMeteor.age / activeMeteor.dur;
    if (p >= 1) {
      activeMeteor = null;
    } else {
      const mx0 = activeMeteor.x + activeMeteor.vx * activeMeteor.age;
      const my0 = activeMeteor.y + activeMeteor.vy * activeMeteor.age;
      const alpha = Math.sin(p * Math.PI) * 0.82 * atmos.starVis;
      const tailX = mx0 - activeMeteor.vx * 0.17;
      const tailY = my0 - activeMeteor.vy * 0.17;
      const mg = ctx.createLinearGradient(mx0, my0, tailX, tailY);
      mg.addColorStop(0, `rgba(244, 250, 255, ${alpha.toFixed(3)})`);
      mg.addColorStop(0.4, `rgba(200, 224, 255, ${(alpha * 0.6).toFixed(3)})`);
      mg.addColorStop(1, "rgba(170, 205, 255, 0)");
      ctx.strokeStyle = mg;
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(mx0, my0);
      ctx.lineTo(tailX, tailY);
      ctx.stroke();

      ctx.fillStyle = `rgba(255, 255, 255, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx0, my0, 1.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawRain(dt, animate) {
  if (!rainDrops.length) return;
  const { speed: windKm, bias } = windVector();
  const slant = clamp((windKm / 95) * bias, -0.34, 0.36);

  ctx.save();
  ctx.lineCap = "round";
  for (const d of rainDrops) {
    if (animate) {
      d.y += d.vy * dt;
      d.x += d.vy * slant * dt;
      if (d.y > height + 30) {
        d.y = -rand(15, 70);
        d.x = Math.random() * width * 1.2 - width * 0.1;
      }
      if (d.x > width + 50) d.x = -30;
      else if (d.x < -50) d.x = width + 30;
    }
    const dx = -d.len * slant;
    const dy = -d.len;
    ctx.strokeStyle = `rgba(198, 222, 252, ${d.alpha.toFixed(3)})`;
    ctx.lineWidth = d.width;
    ctx.beginPath();
    ctx.moveTo(d.x, d.y);
    ctx.lineTo(d.x + dx, d.y + dy);
    ctx.stroke();
  }

  // Optional rain-on-glass sliding droplets + subtle bottom horizon mist sheen
  const tier = getRainTier();
  const hazeAlpha = tier === "heavy" || domScene === "thunderstorm" ? 0.14 : 0.08;
  const mistG = ctx.createLinearGradient(0, height * 0.84, 0, height);
  mistG.addColorStop(0, "rgba(130, 165, 210, 0)");
  mistG.addColorStop(1, `rgba(145, 182, 224, ${hazeAlpha})`);
  ctx.fillStyle = mistG;
  ctx.fillRect(0, height * 0.84, width, height * 0.16);

  if (animate) {
    for (const s of rainSplashes) {
      s.age += dt;
      if (s.age >= s.life) {
        s.age = 0;
        s.x = Math.random() * width;
        s.y = rand(height * 0.91, height * 0.99);
      }
      const p = s.age / s.life;
      const r = s.maxR * p;
      const a = (1 - p) * 0.22;
      ctx.strokeStyle = `rgba(205, 228, 255, ${a.toFixed(3)})`;
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.ellipse(s.x, s.y, r, r * 0.32, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  if (fxFlag("rainGlass") && glassDrops.length) {
    for (const gd of glassDrops) {
      if (animate && gd.vy > 0) {
        gd.wobble += dt * 3;
        gd.y += gd.vy * dt;
        gd.x += Math.sin(gd.wobble) * 5 * dt;
        if (Math.random() < 0.08 && gd.trail.length < 5) {
          gd.trail.push({ x: gd.x, y: gd.y, r: Math.max(0.9, gd.r * 0.42), a: 0.35 });
        }
        if (gd.y > height + 20) {
          gd.y = rand(10, height * 0.45);
          gd.x = Math.random() * width;
          gd.trail.length = 0;
        }
      }
      for (let tIdx = gd.trail.length - 1; tIdx >= 0; tIdx--) {
        const tr = gd.trail[tIdx];
        if (animate) tr.a -= dt * 0.08;
        if (tr.a <= 0.02) {
          gd.trail.splice(tIdx, 1);
          continue;
        }
        ctx.fillStyle = `rgba(215, 232, 255, ${(tr.a * 0.45).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
        ctx.fill();
      }
      // Refracted water bead
      const g = ctx.createRadialGradient(gd.x - gd.r * 0.3, gd.y - gd.r * 0.35, 0.2, gd.x, gd.y, gd.r);
      g.addColorStop(0, "rgba(255, 255, 255, 0.34)");
      g.addColorStop(0.55, "rgba(185, 212, 245, 0.16)");
      g.addColorStop(1, "rgba(120, 158, 215, 0.04)");
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(gd.x, gd.y, gd.r, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function buildBoltSegments(x1, y1, x2, y2, displace, branchDepth, out) {
  if (displace < 8) {
    out.push({ x1, y1, x2, y2, depth: branchDepth });
    return;
  }
  const midX = (x1 + x2) * 0.5 + rand(-displace, displace);
  const midY = (y1 + y2) * 0.5 + rand(-displace * 0.35, displace * 0.35);
  buildBoltSegments(x1, y1, midX, midY, displace * 0.55, branchDepth, out);
  buildBoltSegments(midX, midY, x2, y2, displace * 0.55, branchDepth, out);

  if (branchDepth < 2 && Math.random() < (branchDepth === 0 ? 0.38 : 0.22)) {
    const bx = midX + rand(-width * 0.12, width * 0.12);
    const by = midY + rand(height * 0.08, height * 0.20);
    buildBoltSegments(midX, midY, bx, by, displace * 0.42, branchDepth + 1, out);
  }
}

function spawnBolt() {
  const sx = rand(width * 0.16, width * 0.84);
  const sy = rand(height * 0.02, height * 0.10);
  const ex = sx + rand(-width * 0.14, width * 0.14);
  const ey = rand(height * 0.38, height * 0.68);
  const segments = [];
  buildBoltSegments(sx, sy, ex, ey, clamp(width * 0.08, 36, 90), 0, segments);
  activeBolt = { sx, sy, segments, life: 1.0, age: 0, duration: rand(0.42, 0.62) };

  // Subtle card rim reflection without harsh screen strobe
  document.body.dataset.thunderLit = "1";
  clearTimeout(thunderLitTimer);
  thunderLitTimer = setTimeout(() => {
    delete document.body.dataset.thunderLit;
  }, 340);

  for (const fn of lightningListeners) {
    try { fn(); } catch { /* ignore listener errors */ }
  }
}

function drawLightning(dt, animate) {
  if (domScene !== "thunderstorm" || !fxFlag("lightning")) {
    activeBolt = null;
    return;
  }
  if (animate && simTime >= nextBoltAt && !activeBolt) {
    spawnBolt();
    nextBoltAt = simTime + rand(3.6, 7.4);
  }
  if (!activeBolt) return;

  if (animate) {
    activeBolt.age += dt;
    const progress = activeBolt.age / activeBolt.duration;
    if (progress >= 1) {
      activeBolt = null;
      return;
    }
    // Natural crisp strike + subtle double-flicker fade
    const flicker = progress < 0.22 ? 1.0 : (progress < 0.34 ? 0.42 : (progress < 0.46 ? 0.88 : Math.pow(1 - progress, 1.8)));
    activeBolt.life = clamp(flicker, 0, 1);
  }

  const alpha = activeBolt.life;
  ctx.save();
  ctx.globalCompositeOperation = "screen";

  // Cloud illumination at bolt origin
  const glowR = Math.min(width, height) * 0.42;
  const gCloud = ctx.createRadialGradient(activeBolt.sx, activeBolt.sy, 0, activeBolt.sx, activeBolt.sy, glowR);
  gCloud.addColorStop(0, `rgba(210, 232, 255, ${(0.64 * alpha).toFixed(3)})`);
  gCloud.addColorStop(0.45, `rgba(145, 180, 255, ${(0.26 * alpha).toFixed(3)})`);
  gCloud.addColorStop(1, "rgba(110, 145, 240, 0)");
  ctx.fillStyle = gCloud;
  ctx.beginPath();
  ctx.arc(activeBolt.sx, activeBolt.sy, glowR, 0, Math.PI * 2);
  ctx.fill();

  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  // Outer blue-violet aura stroke
  for (const seg of activeBolt.segments) {
    ctx.strokeStyle = `rgba(162, 202, 255, ${(0.48 * alpha).toFixed(3)})`;
    ctx.lineWidth = seg.depth === 0 ? 9.2 : (seg.depth === 1 ? 5.0 : 2.6);
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
  }

  // Crisp bright white-blue core
  for (const seg of activeBolt.segments) {
    ctx.strokeStyle = `rgba(246, 251, 255, ${(0.98 * alpha).toFixed(3)})`;
    ctx.lineWidth = seg.depth === 0 ? 2.6 : (seg.depth === 1 ? 1.5 : 0.9);
    ctx.beginPath();
    ctx.moveTo(seg.x1, seg.y1);
    ctx.lineTo(seg.x2, seg.y2);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSnow(dt, animate) {
  if (!snowFlakes.length) return;
  const { speed: windKm, bias } = windVector();
  const windDrift = clamp(windKm * 0.9 * bias, -35, 35);

  for (const f of snowFlakes) {
    if (animate) {
      f.y += f.vy * dt;
      f.x += (Math.sin(simTime * 0.95 + f.phase) * 14 + Math.cos(simTime * 0.45 + f.phase * 1.7) * 7 + windDrift) * dt;
      if (f.y > height + 12) {
        f.y = -12;
        f.x = Math.random() * width;
      }
      if (f.x > width + 14) f.x = -14;
      else if (f.x < -14) f.x = width + 14;
    }
    const g = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, f.r * (f.layer === 2 ? 1.6 : 1.15));
    g.addColorStop(0, `rgba(255, 255, 255, ${f.alpha.toFixed(3)})`);
    g.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(f.x, f.y, f.r * (f.layer === 2 ? 1.6 : 1.15), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawFog(dt, animate) {
  if (!fogBands.length) return;
  for (const b of fogBands) {
    if (animate) {
      b.x += b.vx * dt;
      if (b.vx > 0 && b.x > width + b.w * 0.1) b.x = -b.w * 1.1;
      if (b.vx < 0 && b.x < -b.w * 1.1) b.x = width + b.w * 0.1;
    }
    const cx = b.x + b.w * 0.5;
    const cy = b.y + b.h * 0.5;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(b.w / 200, b.h / 200);
    const g = ctx.createRadialGradient(0, 0, 10, 0, 0, 100);
    g.addColorStop(0, `rgba(228, 236, 246, ${b.alpha.toFixed(3)})`);
    g.addColorStop(0.6, `rgba(220, 230, 242, ${(b.alpha * 0.5).toFixed(3)})`);
    g.addColorStop(1, "rgba(220, 230, 242, 0)");
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 100, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

function renderFrame(dt, animate) {
  if (!ctx || width <= 0 || height <= 0) return;
  ctx.clearRect(0, 0, width, height);

  const hasSun = atmos.sunVis > 0.04 && (domScene === "sunny" || domScene === "partly-cloudy" || domScene === "sunrise" || domScene === "sunset");
  if (atmos.starVis > 0.02 || atmos.moonVis > 0.02) {
    drawMoonAndStars(dt);
  }

  let sx = 0, sy = 0, sScale = 1, occlusion = 0;
  if (hasSun) {
    const pos = sunPosition();
    sx = pos.x;
    sy = pos.y;
    sScale = pos.scale;
    occlusion = computeCloudOcclusion(sx, sy);
    drawSunAndRays(sx, sy, sScale, occlusion);
  }

  drawClouds(dt, animate);

  if (hasSun) {
    drawLensFlares(sx, sy, occlusion);
    if (sunMotes.length) {
      ctx.save();
      ctx.globalCompositeOperation = "screen";
      for (const m of sunMotes) {
        if (animate) {
          m.x += m.vx * dt;
          m.y += (m.vy + Math.sin(simTime * 0.7 + m.phase) * 3) * dt;
          if (m.x < -10) m.x = width + 10;
          if (m.y > height + 10) m.y = -10;
        }
        const twinkle = 0.65 + 0.35 * Math.sin(simTime * 1.3 + m.phase);
        const a = m.alpha * twinkle * clamp(1 - occlusion, 0.2, 1);
        const mg = ctx.createRadialGradient(m.x, m.y, 0, m.x, m.y, m.r * 1.8);
        mg.addColorStop(0, `rgba(255, 248, 222, ${a.toFixed(3)})`);
        mg.addColorStop(1, "rgba(255, 240, 200, 0)");
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.r * 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  if (domScene === "fog") drawFog(dt, animate);
  if (domScene === "rain" || domScene === "thunderstorm") drawRain(dt, animate);
  if (domScene === "thunderstorm") drawLightning(dt, animate);
  if (domScene === "snow") drawSnow(dt, animate);
}

function tick(now) {
  raf = 0;
  if (document.hidden || !motionAllowed()) return;
  if (lastFrameMs && now - lastFrameMs < 31) {
    raf = requestAnimationFrame(tick);
    return;
  }
  const dt = lastFrameMs ? Math.min(0.08, (now - lastFrameMs) / 1000) : 0.033;
  lastFrameMs = now;
  simTime += dt;
  renderFrame(dt, true);
  raf = requestAnimationFrame(tick);
}

function syncLoop() {
  if (raf) {
    cancelAnimationFrame(raf);
    raf = 0;
  }
  lastFrameMs = 0;
  if (!canvas || !ctx) return;
  renderFrame(0.016, false);
  if (!document.hidden && motionAllowed()) {
    raf = requestAnimationFrame(tick);
  }
}

function resize() {
  if (!canvas) return;
  dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  width = window.innerWidth;
  height = window.innerHeight;
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  buildSceneEntities();
  syncLoop();
}

function applyAtmosphereVars() {
  const theme = resolvedTheme();
  atmos = computeAtmosphereState(domScene, weatherMeta, theme);
  if (typeof document === "undefined" || !document.body) return;
  const st = document.body.style;
  st.setProperty("--sky-a", rgbCss(atmos.sky[0]));
  st.setProperty("--sky-b", rgbCss(atmos.sky[1]));
  st.setProperty("--sky-c", rgbCss(atmos.sky[2]));
  st.setProperty("--sky-d", rgbCss(atmos.sky[3]));
  st.setProperty("--glow-a", rgbCss(atmos.glowA, atmos.glowAAlpha));
  st.setProperty("--glow", rgbCss(atmos.glow, atmos.glowAlpha));
  document.body.dataset.atmos = atmos.uiTone;
  document.body.dataset.phase = atmos.phaseId;
  document.body.dataset.daytime = atmos.isDaytime ? "day" : "night";
}

export function setScene(next, details = {}) {
  rawScene = next || "clear-night";
  weatherMeta = details || {};
  const { nextDom, nextSub } = resolveSceneIds(rawScene, weatherMeta);
  domScene = nextDom;
  subScene = nextSub;

  if (typeof document !== "undefined" && document.body) {
    document.body.dataset.scene = domScene;
    if (domScene !== "thunderstorm") delete document.body.dataset.thunderLit;
  }
  applyAtmosphereVars();
  buildOffscreenSprites();
  buildSceneEntities();
  syncLoop();
}

/** Update time-of-day colors/sun arc smoothly without resetting running particle positions. */
export function refreshAtmosphere(details = {}) {
  weatherMeta = { ...weatherMeta, ...details };
  const hadStars = stars.length > 0;
  applyAtmosphereVars();
  if (!hadStars && atmos.starVis > 0.08) buildSceneEntities();
  if (!motionAllowed()) renderFrame(0, false);
}

export function initBackground() {
  canvas = document.getElementById("sky-fx");
  if (!canvas) return;
  ctx = canvas.getContext("2d");
  if (!ctx) return;

  buildOffscreenSprites();
  resize();
  window.addEventListener("resize", resize);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) {
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
    } else {
      syncLoop();
    }
  });

  if (window.matchMedia) {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (mq.addEventListener) mq.addEventListener("change", syncLoop);
  }

  on("motion", syncLoop);
  on("weatherfx", () => {
    buildSceneEntities();
    syncLoop();
  });
  on("theme", () => {
    applyAtmosphereVars();
    renderFrame(0, false);
  });
}
