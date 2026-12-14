/**
 * SkyCast AI ambient weather audio engine.
 *
 * Plays locally bundled open-licensed environmental weather recordings under
 * /static/audio/ (birds, light/heavy rain, normalized studio thunderclap WAV,
 * winter wind, and night crickets) routed through a soft DynamicsCompressor so
 * booming thunder stands out cleanly above rain on both headphones and laptop
 * speakers, with audible procedural Web Audio fallback.
 */

export const OPTIONAL_AUDIO_BASE = "/static/audio/";

export const OPTIONAL_AUDIO_SOURCES = {
  birds: "birds.ogg",
  "light-rain": "light-rain.ogg",
  "heavy-rain": "heavy-rain.ogg",
  thunder: "thunderclap.wav",
  wind: "wind.ogg",
  "night-crickets": "night-crickets.ogg",
};

const AUDIO_LABELS = {
  sunny: "Birds & gentle breeze",
  sunrise: "Morning birds & soft breeze",
  "partly-cloudy": "Light breeze & distant birds",
  cloudy: "Calm overcast wind",
  fog: "Quiet misty breeze",
  drizzle: "Soft rainfall",
  rain: "Steady rainfall",
  "heavy-rain": "Heavy downpour",
  thunderstorm: "Storm rain & loud thunder",
  snow: "Winter wind ambience",
  "clear-night": "Night crickets & calm air",
  "partly-cloudy-night": "Night crickets & breeze",
  sunset: "Evening breeze & crickets",
  "golden-hour": "Golden evening breeze",
  twilight: "Evening wind & twilight air",
  morning: "Morning birds & soft breeze",
  afternoon: "Warm afternoon breeze & birds",
};

const engine = {
  ctx: null,
  masterGain: null,
  compressor: null,
  noiseBuffer: null,
  decodedCache: new Map(),
  pendingLoads: new Map(),
  options: {
    enabled: false,
    muted: false,
    volume: 25,
    thunderSound: true,
  },
  unlocked: false,
  tabHidden: typeof document !== "undefined" ? document.hidden : false,
  sceneKey: "sunny",
  sceneMeta: {},
  sourceMode: "procedural",
  activeGroup: null,
  buildSeq: 0,
  lastThunderAt: 0,
  visibilityBound: false,
  listeners: new Set(),
};

function emitStatus() {
  const s = getAudioStatus();
  for (const fn of engine.listeners) {
    try { fn(s); } catch { /* listener error should not break audio */ }
  }
}

export function onAudioStatus(fn) {
  engine.listeners.add(fn);
  return () => engine.listeners.delete(fn);
}

function bindVisibility() {
  if (engine.visibilityBound || typeof document === "undefined") return;
  engine.visibilityBound = true;
  document.addEventListener("visibilitychange", () => {
    engine.tabHidden = document.hidden;
    syncOutputGain(250);
    if (engine.ctx && engine.options.enabled && engine.unlocked) {
      if (engine.tabHidden && engine.ctx.state === "running") {
        engine.ctx.suspend().catch(() => {});
      } else if (!engine.tabHidden && engine.ctx.state === "suspended") {
        engine.ctx.resume().then(() => syncOutputGain(180)).catch(() => {});
      }
    }
    emitStatus();
  });
}

function ensureContext() {
  if (engine.ctx) return engine.ctx;
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  if (!AudioCtx) return null;
  const ctx = new AudioCtx();
  const master = ctx.createGain();
  master.gain.setValueAtTime(0, ctx.currentTime);

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.setValueAtTime(-16, ctx.currentTime);
  comp.knee.setValueAtTime(14, ctx.currentTime);
  comp.ratio.setValueAtTime(4, ctx.currentTime);
  comp.attack.setValueAtTime(0.004, ctx.currentTime);
  comp.release.setValueAtTime(0.24, ctx.currentTime);

  master.connect(comp);
  comp.connect(ctx.destination);
  engine.ctx = ctx;
  engine.masterGain = master;
  engine.compressor = comp;
  engine.noiseBuffer = buildPinkNoiseBuffer(ctx, 4.5);
  bindVisibility();
  // Preload thunderclap eagerly so storm strikes play with zero fetch delay
  loadAudioBuffer(ctx, "thunder");
  return ctx;
}

function buildPinkNoiseBuffer(ctx, seconds) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const out = buf.getChannelData(ch);
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99886 * b0 + white * 0.0555179;
      b1 = 0.99332 * b1 + white * 0.0750759;
      b2 = 0.96900 * b2 + white * 0.1538520;
      b3 = 0.86650 * b3 + white * 0.3104856;
      b4 = 0.55000 * b4 + white * 0.5329522;
      b5 = -0.7616 * b5 - white * 0.0168980;
      out[i] = Math.max(-0.98, Math.min(0.98, (b0 + b1 + b2 + b3 + b4 + b5 + b6 + white * 0.5362) * 0.32));
      b6 = white * 0.115926;
    }
    const fade = Math.min(2048, Math.floor(len * 0.04));
    for (let i = 0; i < fade; i++) {
      const a = i / fade;
      const tailIdx = len - fade + i;
      const mixed = out[tailIdx] * (1 - a) + out[i] * a;
      out[i] = mixed;
      out[tailIdx] = mixed;
    }
  }
  return buf;
}

function targetMasterGain() {
  if (!engine.options.enabled || engine.options.muted || !engine.unlocked || engine.tabHidden) return 0;
  const normalized = Math.max(0, Math.min(1, Number(engine.options.volume || 0) / 100));
  if (normalized <= 0) return 0;
  return Math.pow(normalized, 0.72) * 1.0;
}

function syncOutputGain(fadeMs = 180) {
  if (!engine.ctx || !engine.masterGain) return;
  const target = targetMasterGain();
  const now = engine.ctx.currentTime;
  const g = engine.masterGain.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(g.value, now);
  g.linearRampToValueAtTime(target, now + Math.max(0.03, fadeMs / 1000));
}

function makeGroup(ctx) {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, ctx.currentTime);
  gain.connect(engine.masterGain);
  return {
    ctx,
    gain,
    nodes: [],
    timers: new Set(),
    alive: true,
    fadeIn(ms = 450) {
      const t = ctx.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), t);
      gain.gain.linearRampToValueAtTime(1.0, t + Math.max(0.05, ms / 1000));
    },
    fadeOutAndDispose(ms = 550) {
      this.alive = false;
      for (const id of this.timers) clearTimeout(id);
      this.timers.clear();
      const t = ctx.currentTime;
      gain.gain.cancelScheduledValues(t);
      gain.gain.setValueAtTime(gain.gain.value, t);
      gain.gain.linearRampToValueAtTime(0.0001, t + Math.max(0.05, ms / 1000));
      const nodes = this.nodes.slice();
      this.nodes.length = 0;
      setTimeout(() => {
        for (const n of nodes) {
          try { if (typeof n.stop === "function") n.stop(); } catch { /* already stopped */ }
          try { n.disconnect(); } catch { /* ignore */ }
        }
        try { gain.disconnect(); } catch { /* ignore */ }
      }, ms + 80);
    },
    trackNode(n) { this.nodes.push(n); return n; },
    addTimer(fn, ms) {
      if (!this.alive) return null;
      const id = setTimeout(() => {
        this.timers.delete(id);
        if (this.alive) fn();
      }, ms);
      this.timers.add(id);
      return id;
    },
  };
}

function addNoiseLoop(group, { filterType = "bandpass", freq = 800, q = 0.8, level = 0.35, lfoRate = 0, lfoDepth = 0, lpFreq = 0 } = {}) {
  const { ctx } = group;
  const src = group.trackNode(ctx.createBufferSource());
  src.buffer = engine.noiseBuffer;
  src.loop = true;
  src.loopStart = 0;
  src.loopEnd = engine.noiseBuffer.duration;

  const filter = group.trackNode(ctx.createBiquadFilter());
  filter.type = filterType;
  filter.frequency.value = freq;
  filter.Q.value = q;

  let lastNode = filter;
  if (lpFreq > 0) {
    const lp = group.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = lpFreq;
    lp.Q.value = 0.5;
    filter.connect(lp);
    lastNode = lp;
  }

  const out = group.trackNode(ctx.createGain());
  out.gain.value = level;

  if (lfoRate > 0 && lfoDepth > 0) {
    const lfo = group.trackNode(ctx.createOscillator());
    lfo.type = "sine";
    lfo.frequency.value = lfoRate;
    const lfoGain = group.trackNode(ctx.createGain());
    lfoGain.gain.value = lfoDepth;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();
  }

  src.connect(filter);
  lastNode.connect(out);
  out.connect(group.gain);
  src.start(ctx.currentTime, Math.random() * Math.max(0.1, engine.noiseBuffer.duration - 0.5));
}

function triggerBirdChirp(group, vol = 0.48) {
  if (!group.alive || !engine.unlocked || engine.tabHidden) return;
  const { ctx } = group;
  const notes = Math.random() < 0.55 ? 2 : 3;
  const startBase = ctx.currentTime + 0.02;
  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.value = 4600;
  lp.connect(group.gain);

  for (let i = 0; i < notes; i++) {
    const t0 = startBase + i * (0.11 + Math.random() * 0.06);
    const dur = 0.085 + Math.random() * 0.07;
    const fStart = 2200 + Math.random() * 1000;
    const fPeak = fStart * (1.16 + Math.random() * 0.28);
    const fEnd = fStart * (0.86 + Math.random() * 0.16);

    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(fStart, t0);
    osc.frequency.exponentialRampToValueAtTime(fPeak, t0 + dur * 0.45);
    osc.frequency.exponentialRampToValueAtTime(fEnd, t0 + dur);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(vol * (0.8 + Math.random() * 0.35), t0 + dur * 0.25);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(env);
    env.connect(lp);
    osc.start(t0);
    osc.stop(t0 + dur + 0.02);
    osc.onended = () => {
      try { osc.disconnect(); env.disconnect(); if (i === notes - 1) lp.disconnect(); } catch { /* ignore */ }
    };
  }
}

function scheduleBirds(group, { minDelayMs = 1500, maxDelayMs = 4000, vol = 0.48 } = {}) {
  const step = () => {
    if (!group.alive) return;
    if (!engine.tabHidden && engine.options.enabled && !engine.options.muted) {
      triggerBirdChirp(group, vol);
    }
    group.addTimer(step, minDelayMs + Math.random() * (maxDelayMs - minDelayMs));
  };
  group.addTimer(step, 120);
}

function triggerDroplet(group, vol = 0.28) {
  if (!group.alive || !engine.unlocked || engine.tabHidden) return;
  const { ctx } = group;
  const t0 = ctx.currentTime + 0.01;
  const dur = 0.05 + Math.random() * 0.04;
  const f0 = 640 + Math.random() * 760;

  const osc = ctx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(f0, t0);
  osc.frequency.exponentialRampToValueAtTime(f0 * 1.48, t0 + dur);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(vol * (0.65 + Math.random() * 0.55), t0 + 0.006);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  osc.connect(env);
  env.connect(group.gain);
  osc.start(t0);
  osc.stop(t0 + dur + 0.015);
  osc.onended = () => {
    try { osc.disconnect(); env.disconnect(); } catch { /* ignore */ }
  };
}

function scheduleDroplets(group, { minDelayMs = 150, maxDelayMs = 520, vol = 0.28 } = {}) {
  const step = () => {
    if (!group.alive) return;
    if (!engine.tabHidden && engine.options.enabled && !engine.options.muted) {
      triggerDroplet(group, vol);
    }
    group.addTimer(step, minDelayMs + Math.random() * (maxDelayMs - minDelayMs));
  };
  group.addTimer(step, 90);
}

function triggerCricketBurst(group, vol = 0.26) {
  if (!group.alive || !engine.unlocked || engine.tabHidden) return;
  const { ctx } = group;
  const pulses = 3 + (Math.random() < 0.45 ? 1 : 0);
  const tBase = ctx.currentTime + 0.02;
  const pitch = 3950 + Math.random() * 340;

  for (let i = 0; i < pulses; i++) {
    const t0 = tBase + i * 0.052;
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(pitch, t0);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(vol, t0 + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.036);

    osc.connect(env);
    env.connect(group.gain);
    osc.start(t0);
    osc.stop(t0 + 0.04);
    osc.onended = () => {
      try { osc.disconnect(); env.disconnect(); } catch { /* ignore */ }
    };
  }
}

function scheduleCrickets(group, vol = 0.26) {
  const step = () => {
    if (!group.alive) return;
    if (!engine.tabHidden && engine.options.enabled && !engine.options.muted) {
      triggerCricketBurst(group, vol);
    }
    group.addTimer(step, 950 + Math.random() * 1700);
  };
  group.addTimer(step, 160);
}

function resolveOptionalKey(sceneKey) {
  if (sceneKey === "sunny" || sceneKey === "sunrise" || sceneKey === "morning" || sceneKey === "afternoon" || sceneKey === "partly-cloudy") return "birds";
  if (sceneKey === "drizzle" || sceneKey === "rain") return "light-rain";
  if (sceneKey === "heavy-rain" || sceneKey === "thunderstorm") return "heavy-rain";
  if (sceneKey === "clear-night" || sceneKey === "partly-cloudy-night") return "night-crickets";
  if (sceneKey === "sunset") return "night-crickets";
  if (sceneKey === "cloudy" || sceneKey === "fog" || sceneKey === "snow" || sceneKey === "golden-hour" || sceneKey === "twilight") return "wind";
  return null;
}

function recordingGainForScene(sceneKey) {
  // Keep rain/wind/ambient beds gentle and smooth so thunder & birds sit clearly in front
  if (sceneKey === "thunderstorm") return 0.36;
  if (sceneKey === "heavy-rain") return 0.70;
  if (sceneKey === "partly-cloudy" || sceneKey === "afternoon") return 0.68;
  if (sceneKey === "drizzle") return 0.42;
  if (sceneKey === "cloudy") return 0.36;
  if (sceneKey === "fog") return 0.32;
  if (sceneKey === "snow") return 0.40;
  if (sceneKey === "golden-hour" || sceneKey === "twilight") return 0.28;
  if (sceneKey === "clear-night" || sceneKey === "partly-cloudy-night") return 0.58;
  if (sceneKey === "sunset") return 0.44;
  if (sceneKey === "sunny" || sceneKey === "sunrise" || sceneKey === "morning") return 0.90;
  return 0.65;
}

async function loadAudioBuffer(ctx, optKey) {
  const file = optKey ? OPTIONAL_AUDIO_SOURCES[optKey] : null;
  if (!file) return null;
  const url = file.startsWith("/") ? file : OPTIONAL_AUDIO_BASE + file;
  if (engine.decodedCache.has(url)) return engine.decodedCache.get(url);
  if (engine.pendingLoads.has(url)) return engine.pendingLoads.get(url);

  const p = (async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      engine.decodedCache.set(url, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      engine.pendingLoads.delete(url);
    }
  })();
  engine.pendingLoads.set(url, p);
  return p;
}

async function tryPlayRecording(group, optKey, sceneKey) {
  const decoded = await loadAudioBuffer(group.ctx, optKey);
  if (!decoded || !group.alive) return false;
  const { ctx } = group;
  const src = group.trackNode(ctx.createBufferSource());
  src.buffer = decoded;
  src.loop = true;

  let head = src;
  // Gentle frequency shaping reduces raw field-mic hiss & low-frequency wind rumble
  if (optKey === "wind") {
    const hp = group.trackNode(ctx.createBiquadFilter());
    hp.type = "highpass";
    hp.frequency.value = 85;
    const lp = group.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = sceneKey === "snow" ? 880 : 980;
    lp.Q.value = 0.45;
    head.connect(hp);
    hp.connect(lp);
    head = lp;
  } else if (optKey === "light-rain" || optKey === "heavy-rain") {
    const lp = group.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = sceneKey === "drizzle" || sceneKey === "thunderstorm" ? 3600 : 4400;
    lp.Q.value = 0.5;
    head.connect(lp);
    head = lp;
  } else if (optKey === "night-crickets") {
    const hp = group.trackNode(ctx.createBiquadFilter());
    hp.type = "highpass";
    hp.frequency.value = 220;
    const lp = group.trackNode(ctx.createBiquadFilter());
    lp.type = "lowpass";
    lp.frequency.value = 6200;
    head.connect(hp);
    hp.connect(lp);
    head = lp;
  } else if (optKey === "birds") {
    const hp = group.trackNode(ctx.createBiquadFilter());
    hp.type = "highpass";
    hp.frequency.value = 150;
    head.connect(hp);
    head = hp;
  }

  const g = group.trackNode(ctx.createGain());
  g.gain.value = recordingGainForScene(sceneKey);

  head.connect(g);
  g.connect(group.gain);
  src.start();
  return true;
}

function buildSceneSound(group, sceneKey, meta = {}) {
  const windKm = Number(meta.wind_speed_kmh ?? meta.windSpeed ?? 10) || 10;
  const windBoost = Math.min(0.28, Math.max(0.08, windKm / 100));

  switch (sceneKey) {
    case "sunny":
    case "sunrise":
    case "morning":
      addNoiseLoop(group, { filterType: "bandpass", freq: 380, q: 0.9, lpFreq: 900, level: 0.22 + windBoost * 0.4, lfoRate: 0.12, lfoDepth: 95 });
      scheduleBirds(group, { minDelayMs: sceneKey === "sunrise" || sceneKey === "morning" ? 1200 : 1500, maxDelayMs: 3800, vol: 0.48 });
      break;
    case "afternoon":
    case "partly-cloudy":
      addNoiseLoop(group, { filterType: "bandpass", freq: 400, q: 0.85, lpFreq: 1000, level: 0.28 + windBoost * 0.5, lfoRate: 0.13, lfoDepth: 110 });
      scheduleBirds(group, { minDelayMs: 2200, maxDelayMs: 5400, vol: 0.38 });
      break;
    case "golden-hour":
    case "twilight":
      addNoiseLoop(group, { filterType: "lowpass", freq: 380, q: 0.75, level: 0.26 + windBoost * 0.4, lfoRate: 0.10, lfoDepth: 70 });
      if (sceneKey === "twilight") scheduleCrickets(group, 0.16);
      break;
    case "cloudy":
      addNoiseLoop(group, { filterType: "bandpass", freq: 410, q: 0.75, lpFreq: 980, level: 0.36 + windBoost * 0.65, lfoRate: 0.14, lfoDepth: 130 });
      break;
    case "fog":
      addNoiseLoop(group, { filterType: "lowpass", freq: 340, q: 0.7, level: 0.28 + windBoost * 0.4, lfoRate: 0.08, lfoDepth: 55 });
      break;
    case "drizzle":
      addNoiseLoop(group, { filterType: "bandpass", freq: 1650, q: 0.6, lpFreq: 3600, level: 0.36 });
      scheduleDroplets(group, { minDelayMs: 240, maxDelayMs: 650, vol: 0.22 });
      break;
    case "rain":
      addNoiseLoop(group, { filterType: "bandpass", freq: 1200, q: 0.5, lpFreq: 4200, level: 0.52 });
      addNoiseLoop(group, { filterType: "lowpass", freq: 440, q: 0.6, level: 0.26 });
      scheduleDroplets(group, { minDelayMs: 140, maxDelayMs: 460, vol: 0.26 });
      break;
    case "heavy-rain":
      addNoiseLoop(group, { filterType: "bandpass", freq: 1050, q: 0.45, lpFreq: 4600, level: 0.68 });
      addNoiseLoop(group, { filterType: "lowpass", freq: 400, q: 0.6, level: 0.38 + windBoost * 0.45, lfoRate: 0.16, lfoDepth: 95 });
      scheduleDroplets(group, { minDelayMs: 100, maxDelayMs: 320, vol: 0.28 });
      break;
    case "thunderstorm":
      addNoiseLoop(group, { filterType: "bandpass", freq: 1050, q: 0.45, lpFreq: 4600, level: 0.42 });
      addNoiseLoop(group, { filterType: "lowpass", freq: 380, q: 0.6, level: 0.24 + windBoost * 0.3, lfoRate: 0.16, lfoDepth: 90 });
      scheduleDroplets(group, { minDelayMs: 110, maxDelayMs: 340, vol: 0.22 });
      break;
    case "snow":
      addNoiseLoop(group, { filterType: "bandpass", freq: 490, q: 1.0, lpFreq: 1200, level: 0.44 + windBoost * 0.55, lfoRate: 0.09, lfoDepth: 120 });
      break;
    case "clear-night":
    case "partly-cloudy-night":
    case "sunset":
      addNoiseLoop(group, { filterType: "lowpass", freq: 350, q: 0.7, level: 0.24 + windBoost * 0.35, lfoRate: 0.09, lfoDepth: 65 });
      scheduleCrickets(group, 0.26);
      break;
    default:
      addNoiseLoop(group, { filterType: "bandpass", freq: 380, q: 0.85, lpFreq: 950, level: 0.32 });
      break;
  }
}

async function rebuildScene() {
  const seq = ++engine.buildSeq;
  if (!engine.options.enabled || !engine.unlocked) {
    if (engine.activeGroup) {
      engine.activeGroup.fadeOutAndDispose(450);
      engine.activeGroup = null;
    }
    return;
  }
  const ctx = ensureContext();
  if (!ctx) return;
  if (ctx.state === "suspended" && !engine.tabHidden) {
    try { await ctx.resume(); } catch { /* ignore */ }
  }
  if (seq !== engine.buildSeq || !engine.options.enabled || !engine.unlocked) return;

  if (engine.activeGroup) {
    engine.activeGroup.fadeOutAndDispose(550);
    engine.activeGroup = null;
  }
  const group = makeGroup(ctx);
  engine.activeGroup = group;

  const optKey = resolveOptionalKey(engine.sceneKey);
  const loadedFile = await tryPlayRecording(group, optKey, engine.sceneKey);
  if (!group.alive || seq !== engine.buildSeq) {
    if (group.alive) group.fadeOutAndDispose(120);
    return;
  }

  if (loadedFile) {
    engine.sourceMode = "recording";
    if (engine.sceneKey === "sunny" || engine.sceneKey === "sunrise" || engine.sceneKey === "morning") {
      group.addTimer(() => triggerBirdChirp(group, 0.32), 200);
    }
  } else {
    engine.sourceMode = "procedural";
    buildSceneSound(group, engine.sceneKey, engine.sceneMeta);
  }
  group.fadeIn(450);
  syncOutputGain(160);

  if (engine.sceneKey === "thunderstorm") {
    await loadAudioBuffer(ctx, "thunder");
    if (group.alive && seq === engine.buildSeq) {
      triggerThunder({ force: true });
      const scheduleAutoThunder = () => {
        if (!group.alive || engine.sceneKey !== "thunderstorm") return;
        const elapsed = Date.now() - engine.lastThunderAt;
        if (elapsed >= 5200 && engine.options.enabled && !engine.options.muted && engine.options.thunderSound && !engine.tabHidden) {
          triggerThunder();
        }
        group.addTimer(scheduleAutoThunder, 5800 + Math.random() * 3400);
      };
      group.addTimer(scheduleAutoThunder, 6200 + Math.random() * 2400);
    }
  }
  emitStatus();
}

export async function tryAutoResumeAudio() {
  if (!engine.options.enabled || engine.options.muted || engine.tabHidden) return false;
  const ctx = ensureContext();
  if (!ctx) return false;
  try {
    if (ctx.state === "suspended") {
      await ctx.resume();
    }
  } catch {
    return false;
  }
  if (ctx.state === "running") {
    engine.unlocked = true;
    if (!engine.activeGroup) await rebuildScene();
    else syncOutputGain(140);
    emitStatus();
    return true;
  }
  emitStatus();
  return false;
}

export function normalizeAudioScene(sceneKey, meta = {}) {
  if (sceneKey === "rain") {
    const code = Number(meta?.weather?.code ?? meta?.code);
    const precip = Number(meta?.precipitation_mm ?? meta?.precipitation ?? 0);
    if ((code >= 51 && code <= 57) || (precip > 0 && precip < 0.8 && !Number.isFinite(code))) return "drizzle";
    if (code === 65 || code === 67 || code === 82 || precip >= 4.5) return "heavy-rain";
  }
  if (sceneKey === "sunny" || sceneKey === "partly-cloudy") {
    const phase = meta?.atmosPhase;
    if (phase === "golden-hour") return "golden-hour";
    if (phase === "civil-twilight" || phase === "blue-hour" || phase === "dawn" || phase === "pre-dawn") return "twilight";
    if (phase === "early-morning") return "morning";
    if (phase === "afternoon") return "afternoon";
  }
  return sceneKey || "sunny";
}

export function setAudioScene(sceneKey, meta = {}) {
  const key = normalizeAudioScene(sceneKey, meta);
  const changed = key !== engine.sceneKey;
  engine.sceneKey = key;
  engine.sceneMeta = meta || {};
  if (changed && engine.options.enabled && engine.unlocked) {
    rebuildScene();
  }
  emitStatus();
}

export function unlockAudio() {
  const ctx = ensureContext();
  if (!ctx) return false;
  engine.unlocked = true;
  if (ctx.state === "suspended" && !engine.tabHidden) {
    ctx.resume().then(() => {
      syncOutputGain(120);
      emitStatus();
    }).catch(() => {});
  }
  if (engine.options.enabled && !engine.activeGroup) {
    rebuildScene();
  } else {
    syncOutputGain(140);
  }
  emitStatus();
  return true;
}

export function setAudioOptions(patch = {}, { fromUser = false } = {}) {
  const prevEnabled = engine.options.enabled;
  Object.assign(engine.options, patch);
  engine.options.volume = Math.max(0, Math.min(100, Math.round(Number(engine.options.volume ?? 25) || 0)));

  if (fromUser && (engine.options.enabled || patch.muted === false)) {
    unlockAudio();
  }

  if (engine.options.enabled && (!prevEnabled || !engine.activeGroup) && engine.unlocked) {
    rebuildScene();
  } else if (!engine.options.enabled && engine.activeGroup) {
    engine.activeGroup.fadeOutAndDispose(420);
    engine.activeGroup = null;
    syncOutputGain(160);
  } else {
    syncOutputGain(160);
  }
  emitStatus();
}

function playSpeakerAudibleThunderFallback(ctx) {
  if (!engine.noiseBuffer) return;
  const dur = 4.2;
  const t0 = ctx.currentTime + 0.04;

  // Sharp stepped-leader crack (audible on laptop & phone speakers: 300-1200 Hz)
  const crackSrc = ctx.createBufferSource();
  crackSrc.buffer = engine.noiseBuffer;
  crackSrc.loop = true;

  const crackBp = ctx.createBiquadFilter();
  crackBp.type = "bandpass";
  crackBp.frequency.setValueAtTime(780, t0);
  crackBp.frequency.exponentialRampToValueAtTime(180, t0 + 0.52);
  crackBp.Q.value = 0.65;

  const crackEnv = ctx.createGain();
  crackEnv.gain.setValueAtTime(0.0001, t0);
  crackEnv.gain.linearRampToValueAtTime(1.5, t0 + 0.02);
  crackEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.6);

  crackSrc.connect(crackBp);
  crackBp.connect(crackEnv);
  crackEnv.connect(engine.masterGain);
  crackSrc.start(t0, Math.random() * 1.2);
  crackSrc.stop(t0 + 0.65);
  crackSrc.onended = () => {
    try { crackSrc.disconnect(); crackBp.disconnect(); crackEnv.disconnect(); } catch { /* ignore */ }
  };

  // Resonant mid-low boom & echoing rolls (120-480 Hz so built-in speakers reproduce it strongly)
  const rollSrc = ctx.createBufferSource();
  rollSrc.buffer = engine.noiseBuffer;
  rollSrc.loop = true;

  const lp = ctx.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(460, t0);
  lp.frequency.exponentialRampToValueAtTime(140, t0 + dur);
  lp.Q.value = 1.1;

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(1.65, t0 + 0.12);
  env.gain.linearRampToValueAtTime(0.85, t0 + 0.9);
  env.gain.linearRampToValueAtTime(1.25, t0 + 1.5);
  env.gain.linearRampToValueAtTime(0.65, t0 + 2.5);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  rollSrc.connect(lp);
  lp.connect(env);
  env.connect(engine.masterGain);

  rollSrc.start(t0, Math.random() * 1.5);
  rollSrc.stop(t0 + dur + 0.08);
  rollSrc.onended = () => {
    try { rollSrc.disconnect(); lp.disconnect(); env.disconnect(); } catch { /* ignore */ }
  };
}

export async function triggerThunder({ force = false } = {}) {
  if (!engine.options.enabled || engine.options.muted || !engine.options.thunderSound || !engine.unlocked || engine.tabHidden) {
    return false;
  }
  const nowMs = Date.now();
  if (!force && nowMs - engine.lastThunderAt < 3000) return false;
  const ctx = engine.ctx;
  if (!ctx || !engine.masterGain) return false;
  engine.lastThunderAt = nowMs;

  if (ctx.state === "suspended") {
    try { await ctx.resume(); } catch { return false; }
  }
  if (!engine.options.enabled || engine.options.muted || engine.tabHidden) return false;

  // Duck active rain bed during boom so thunder stands toweringly above rain
  if (engine.activeGroup?.alive) {
    const gg = engine.activeGroup.gain.gain;
    const now = ctx.currentTime;
    gg.cancelScheduledValues(now);
    gg.setValueAtTime(gg.value, now);
    gg.linearRampToValueAtTime(0.48, now + 0.1);
    gg.linearRampToValueAtTime(1.0, now + 3.2);
  }

  const decoded = await loadAudioBuffer(ctx, "thunder");
  if (!engine.options.enabled || engine.options.muted || engine.tabHidden) return false;

  if (decoded) {
    const src = ctx.createBufferSource();
    src.buffer = decoded;
    const dur = decoded.duration || 8.6;
    const t0 = ctx.currentTime + 0.03;

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t0);
    env.gain.linearRampToValueAtTime(1.75, t0 + 0.08);
    env.gain.setValueAtTime(1.65, Math.max(t0 + 0.25, t0 + dur - 0.8));
    env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    src.connect(env);
    env.connect(engine.masterGain);
    src.start(t0, 0, dur);
    src.onended = () => {
      try { src.disconnect(); env.disconnect(); } catch { /* ignore */ }
    };
    return true;
  }

  playSpeakerAudibleThunderFallback(ctx);
  return true;
}

export async function triggerSampleBurst() {
  setAudioOptions({ enabled: true, muted: false }, { fromUser: true });
  const ctx = ensureContext();
  if (!ctx) return false;
  if (ctx.state === "suspended") {
    try { await ctx.resume(); } catch { /* ignore */ }
  }
  syncOutputGain(80);
  if (engine.sceneKey === "thunderstorm" || engine.sceneKey === "heavy-rain" || engine.sceneKey === "rain" || engine.sceneKey === "drizzle") {
    return triggerThunder({ force: true });
  }
  if (engine.activeGroup) {
    if (engine.sceneKey === "sunny" || engine.sceneKey === "sunrise" || engine.sceneKey === "morning" || engine.sceneKey === "afternoon" || engine.sceneKey === "partly-cloudy") {
      triggerBirdChirp(engine.activeGroup, 0.62);
      return true;
    }
    if (engine.sceneKey === "clear-night" || engine.sceneKey === "partly-cloudy-night" || engine.sceneKey === "sunset" || engine.sceneKey === "twilight" || engine.sceneKey === "golden-hour") {
      triggerCricketBurst(engine.activeGroup, 0.38);
      return true;
    }
  }
  return triggerThunder({ force: true });
}

export function getAudioStatus() {
  const supported = typeof window !== "undefined" && !!(window.AudioContext || window.webkitAudioContext);
  const sceneLabel = AUDIO_LABELS[engine.sceneKey] || "Ambient weather sound";
  const playing = !!engine.options.enabled && !engine.options.muted && engine.options.volume > 0 && engine.unlocked && !engine.tabHidden;
  let stateText = "Off";
  if (!supported) stateText = "Unsupported in this browser";
  else if (!engine.options.enabled) stateText = "Off";
  else if (engine.options.muted || engine.options.volume === 0) stateText = "Muted";
  else if (!engine.unlocked) stateText = "Armed — tap speaker or page to resume";
  else if (engine.tabHidden) stateText = "Paused (tab hidden)";
  else stateText = `Playing: ${sceneLabel}`;

  return {
    supported,
    enabled: !!engine.options.enabled,
    muted: !!engine.options.muted,
    volume: engine.options.volume,
    thunderSound: !!engine.options.thunderSound,
    unlocked: engine.unlocked,
    sourceMode: engine.sourceMode,
    ctxState: engine.ctx ? engine.ctx.state : "uninitialized",
    sceneKey: engine.sceneKey,
    sceneLabel,
    statusText: stateText,
    playing,
  };
}
