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
  let res;
  try {
    res = await fetch(apiUrl(path, params), {
      method, signal: ctrl.signal,
      headers: body ? { "Content-Type": "application/json", Accept: "application/json" } : { Accept: "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (signal && signal.aborted) throw err; // caller cancelled: let it pass through untouched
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
    throw new ApiError(e.message || `Request failed (HTTP ${res.status}).`, {
      status: res.status, code: e.code || "http_error", details: e.details || {},
      retryAfter: Number(res.headers.get("Retry-After")) || (e.details && e.details.retry_after_s) || null });
  }
  return data;
}

export const isAbort = (err) => !!err && (err.name === "AbortError" || (err.name === "DOMException" && err.code === 20));
