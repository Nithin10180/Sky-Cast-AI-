/* Browser Geolocation -> friendly locality name. High accuracy is used for explicit detection;
   coordinates stay in sessionStorage only (~110 m locality precision) and are never saved permanently. */
import { api } from "./api.js";

export class GeoError extends Error { constructor(code, message) { super(message); this.code = code; } }

export const GEO_MESSAGES = {
  unsupported: "This browser doesn't support location detection. Search for a city instead.",
  insecure: "Location detection needs a secure (HTTPS) page. Search for a city instead.",
  denied: "Location access is blocked. Allow location for this site in your browser's address-bar settings to use your location.",
  unavailable: "Your device couldn't determine your position. Check device location services or search for a city.",
  timeout: "Finding your location took too long. Try again or search for a city.",
};

export async function permissionState() {
  try { if (navigator.permissions) return (await navigator.permissions.query({ name: "geolocation" })).state; } catch { /* Safari/old browsers */ }
  return "unknown";
}

function position(timeoutMs) {
  return new Promise((resolve, reject) => {
    navigator.geolocation.getCurrentPosition(resolve, (err) => {
      const code = err.code === 1 ? "denied" : err.code === 3 ? "timeout" : "unavailable";
      reject(new GeoError(code, GEO_MESSAGES[code]));
    }, { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 });
  });
}

const rad = (d) => (d * Math.PI) / 180;
const km = (a, b, c, d) => { const x = Math.sin(rad(c - a) / 2) ** 2 + Math.cos(rad(a)) * Math.cos(rad(c)) * Math.sin(rad(d - b) / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); };
let configured = null;
async function nearestConfigured(lat, lon) {
  try {
    configured = configured || (await api("/api/cities/supported", { timeoutMs: 8000 })).cities;
    const best = configured.map((c) => ({ c, d: km(lat, lon, c.latitude, c.longitude) })).sort((a, b) => a.d - b.d)[0];
    return best && best.d <= 25 ? best.c : null;
  } catch { return null; }
}

export async function detectLocation({ timeoutMs = 15000 } = {}) {
  if (!("geolocation" in navigator)) throw new GeoError("unsupported", GEO_MESSAGES.unsupported);
  if (!window.isSecureContext) throw new GeoError("insecure", GEO_MESSAGES.insecure);
  const perm = await permissionState();
  if (perm === "denied") throw new GeoError("denied", GEO_MESSAGES.denied);

  const pos = await position(timeoutMs);
  // 3 decimals (~110 m) identifies suburbs/villages cleanly while avoiding street/house precision.
  const lat = Math.round(pos.coords.latitude * 1000) / 1000;
  const lon = Math.round(pos.coords.longitude * 1000) / 1000;
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) throw new GeoError("unavailable", GEO_MESSAGES.unavailable);
  const accuracyKm = Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy / 1000 : null;
  const approximate = accuracyKm !== null && accuracyKm > 10;
  const loc = { name: "", admin1: "", country: "", lat, lon, source: "geo", approximate, accuracyKm };
  try {
    const r = await api("/api/location/reverse", { params: { lat, lon, approx: approximate ? 1 : undefined }, timeoutMs: 9000 });
    if (r && r.available) {
      if (r.city) Object.assign(loc, { name: r.city, admin1: r.admin_context || r.state || "", country: r.country || "" });
      else if (r.label) Object.assign(loc, { name: r.label, admin1: "", country: "" });
    }
  } catch { /* fall through to honest fallbacks below */ }
  if (!loc.name) {
    const near = await nearestConfigured(lat, lon);
    loc.approximate = true;
    if (near) Object.assign(loc, { name: `Near ${near.name}`, admin1: near.state, country: near.country });
    else loc.name = `${lat.toFixed(2)}, ${lon.toFixed(2)}`;
  }
  return loc;
}
