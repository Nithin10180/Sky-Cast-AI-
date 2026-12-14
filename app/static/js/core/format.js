/* Number / unit / time formatting. The API is always metric; conversion happens only here, for display. */
import { state } from "./store.js";

export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const DASH = "—";

export const cToF = (c) => (c * 9) / 5 + 32;
export const kmhToMph = (v) => v * 0.621371192;
export const kmhToMs = (v) => v / 3.6;
export const hpaToInHg = (v) => v * 0.0295299830714;
export const mmToIn = (v) => v / 25.4;

export const tempUnit = () => (state.units.temp === "f" ? "°F" : "°C");
export const toTemp = (c) => (isNum(c) ? (state.units.temp === "f" ? cToF(c) : c) : null);
/** Difference in temperature (e.g. forecast error): scales by 1.8 for °F but has no +32 offset. */
export const toTempDelta = (c) => (isNum(c) ? (state.units.temp === "f" ? c * 1.8 : c) : null);
export const fmtTemp = (c, digits = 0) => (isNum(c) ? `${toTemp(c).toFixed(digits)}°` : DASH);
export const fmtTempUnit = (c, digits = 0) => (isNum(c) ? `${toTemp(c).toFixed(digits)}${tempUnit()}` : DASH);
export const fmtDelta = (c, digits = 2) => (isNum(c) ? `${toTempDelta(c).toFixed(digits)}${tempUnit()}` : DASH);

export const windUnit = () => ({ kmh: "km/h", ms: "m/s", mph: "mph" }[state.units.wind] || "km/h");
export const toWind = (v) => (!isNum(v) ? null : state.units.wind === "mph" ? kmhToMph(v) : state.units.wind === "ms" ? kmhToMs(v) : v);
export const fmtWind = (v, digits = 0) => (isNum(v) ? `${toWind(v).toFixed(digits)}` : DASH);

export const pressureUnit = () => (state.units.pressure === "inhg" ? "inHg" : "hPa");
export const fmtPressure = (v) => (isNum(v) ? (state.units.pressure === "inhg" ? hpaToInHg(v).toFixed(2) : Math.round(v).toString()) : DASH);
export const toPressure = (v) => (!isNum(v) ? null : state.units.pressure === "inhg" ? hpaToInHg(v) : v);

export const precipUnit = () => (state.units.precip === "in" ? "in" : "mm");
export const toPrecip = (v) => (!isNum(v) ? null : state.units.precip === "in" ? mmToIn(v) : v);
export const fmtPrecip = (v) => (isNum(v) ? (state.units.precip === "in" ? mmToIn(v).toFixed(2) : v.toFixed(1)) : DASH);

export const fmtVisibility = (m) => {
  if (!isNum(m)) return { value: DASH, unit: "" };
  if (state.units.wind === "mph") return { value: (m / 1609.344).toFixed(1), unit: "mi" };
  return { value: m >= 10000 ? Math.round(m / 1000).toString() : (m / 1000).toFixed(1), unit: "km" };
};
export const fmtPct = (v, d = 0) => (isNum(v) ? `${v.toFixed(d)}%` : DASH);
export const fmtNum = (v, d = 1) => (isNum(v) ? v.toFixed(d) : DASH);

/* ---- time: API strings like "2026-12-10T14:00" are already local to the place; never pass them through the browser's zone ---- */
const asUtcDate = (iso) => new Date(iso.length <= 10 ? `${iso}T00:00:00Z` : `${iso.slice(0, 16)}:00Z`);
const hasIso = (iso) => typeof iso === "string" && iso.length >= 10;
export const fmtClock = (iso) => (hasIso(iso) && iso.length >= 16 ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(asUtcDate(iso)) : DASH);
export const fmtHour = (iso) => (hasIso(iso) && iso.length >= 16 ? new Intl.DateTimeFormat(undefined, { hour: "numeric", timeZone: "UTC" }).format(asUtcDate(iso)) : DASH);
export const fmtWeekday = (iso, style = "short") => (hasIso(iso) ? new Intl.DateTimeFormat(undefined, { weekday: style, timeZone: "UTC" }).format(asUtcDate(iso)) : DASH);
export const fmtDate = (iso, opts = { day: "numeric", month: "short" }) => (hasIso(iso) ? new Intl.DateTimeFormat(undefined, { ...opts, timeZone: "UTC" }).format(asUtcDate(iso)) : DASH);
export const fmtDateTime = (iso) => (hasIso(iso) && iso.length >= 16 ? `${fmtDate(iso)}, ${fmtClock(iso)}` : DASH);
export const fmtFullLocal = (iso) => (hasIso(iso) && iso.length >= 16 ? new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(asUtcDate(iso)) : DASH);

/** "Local now" at a place using its valid IANA timezone (DST/date-safe) or numeric UTC offset seconds. */
export function localNowIso(offsetSeconds, tzName = null) {
  const zone = typeof offsetSeconds === "string" ? offsetSeconds : tzName;
  if (typeof zone === "string" && zone.trim()) {
    try {
      const parts = new Intl.DateTimeFormat("en-CA", {
        timeZone: zone.trim(),
        year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      }).formatToParts(new Date());
      const map = {};
      for (const p of parts) map[p.type] = p.value;
      if (map.year && map.month && map.day && map.hour && map.minute) {
        const hh = map.hour === "24" ? "00" : map.hour;
        return `${map.year}-${map.month}-${map.day}T${hh}:${map.minute}`;
      }
    } catch { /* fall back to numeric UTC offset below */ }
  }
  if (typeof offsetSeconds === "number" && Number.isFinite(offsetSeconds)) {
    return new Date(Date.now() + offsetSeconds * 1000).toISOString().slice(0, 16);
  }
  return null;
}
export const fmtDuration = (hours) => (isNum(hours) ? `${Math.floor(hours)}h ${String(Math.round((hours % 1) * 60)).padStart(2, "0")}m` : DASH);
export function timeAgo(isoUtc) {
  const t = Date.parse(isoUtc); if (!Number.isFinite(t)) return DASH;
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 45) return "just now"; if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`; return `${Math.round(s / 86400)} d ago`;
}
export const isoDate = (d) => d.toISOString().slice(0, 10);
export const addDays = (d, n) => new Date(d.getTime() + n * 86400000);
export const MODEL_LABELS = { linear_regression: "Linear Regression", decision_tree: "Decision Tree", random_forest: "Random Forest", gradient_boosting: "Gradient Boosting", xgboost: "XGBoost", persistence: "Persistence baseline" };
export const modelLabel = (id) => MODEL_LABELS[id] || id;
