/* Thin fetch wrapper: timeouts, abort support and one consistent error type for every API failure. */

export class ApiError extends Error {
  constructor(message, { status = 0, code = "error", details = {}, retryAfter = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status; this.code = code; this.details = details; this.retryAfter = retryAfter;
  }
  get isNetwork() { return this.code === "network" || this.code === "timeout"; }
}

const base = () => String(window.SKYCAST_API_BASE || "").replace(/\/$/, "");
const CACHEABLE_WEATHER = new Set(["/api/weather/current", "/api/weather/forecast", "/api/weather/map-markers"]);
const CACHE_MAX_AGE_MS = 6 * 3600 * 1000;

function weatherCacheKey(path, params) {
  if (!CACHEABLE_WEATHER.has(path)) return null;
  const la = params?.lat != null ? Number(params.lat).toFixed(2) : "";
  const lo = params?.lon != null ? Number(params.lon).toFixed(2) : "";
  const h = params?.hours || "";
  return `skycast.resp:${path}:${la}:${lo}:${h}`;
}

function readWeatherCache(key) {
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const item = JSON.parse(raw);
    if (!item?.ts || !item?.data || Date.now() - item.ts > CACHE_MAX_AGE_MS) {
      sessionStorage.removeItem(key);
      return null;
    }
    const copy = structuredClone ? structuredClone(item.data) : JSON.parse(JSON.stringify(item.data));
    if (copy.meta) {
      copy.meta.cached = true;
      copy.meta.stale = true;
      copy.meta.stale_reason = copy.meta.stale_reason || "client_session_fallback";
    }
    return copy;
  } catch {
    return null;
  }
}

function writeWeatherCache(key, data) {
  if (!key || !data) return;
  try {
    const keys = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith("skycast.resp:")) keys.push(k);
    }
    if (keys.length >= 8 && !keys.includes(key)) sessionStorage.removeItem(keys[0]);
    sessionStorage.setItem(key, JSON.stringify({ ts: Date.now(), data }));
  } catch { /* quota full or privacy mode */ }
}

export function apiUrl(path, params) {
  const url = new URL(base() + path, window.location.origin);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, v);
  return url.toString();
}

export async function api(path, { params, method = "GET", body, signal, timeoutMs = 25000 } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException("timeout", "TimeoutError")), timeoutMs);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener("abort", () => ctrl.abort(signal.reason), { once: true });
  }
  const cKey = weatherCacheKey(path, params);
  let res;
  try {
    res = await fetch(apiUrl(path, params), {
      method, signal: ctrl.signal,
      headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (signal && signal.aborted) throw err; // caller cancelled: let it pass through untouched
    const cached = readWeatherCache(cKey);
    if (cached) return cached;
    if (err && (err.name === "TimeoutError" || err === ctrl.signal.reason)) {
      throw new ApiError("The server took too long to respond. Try again in a moment.", { code: "timeout" });
    }
    throw new ApiError("Can't reach the SkyCast server. Check your internet connection and try again.", { code: "network" });
  } finally {
    clearTimeout(timer);
  }
  let data = null;
  const text = await res.text();
  if (text) { try { data = JSON.parse(text); } catch { data = null; } }
  if (!res.ok) {
    const e = (data && data.error) || {};
    if (res.status >= 500 || e.code === "upstream_quota_exceeded" || e.code === "upstream_error") {
      const cached = readWeatherCache(cKey);
      if (cached) return cached;
    }
    throw new ApiError(e.message || `Request failed (HTTP ${res.status}).`, {
      status: res.status, code: e.code || "http_error", details: e.details || {},
      retryAfter: Number(res.headers.get("Retry-After")) || (e.details && e.details.retry_after_s) || null });
  }
  writeWeatherCache(cKey, data);
  return data;
}

export const isAbort = (err) => !!err && (err.name === "AbortError" || (err.name === "DOMException" && err.code === 20));
