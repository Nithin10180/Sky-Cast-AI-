/* Leaflet helpers shared by the overview preview and the full map page. OSM tiles + visible attribution (required by the tile policy). */
import { esc, fmtTemp } from "./format.js";

export const TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const OSM_ATTRIBUTION = '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors';

export function createMap(el, { lat, lon, zoom = 9, scroll = true } = {}) {
  const L = window.Leaflet || window.L;
  const map = L.map(el, { center: [lat, lon], zoom, scrollWheelZoom: scroll, zoomControl: true, attributionControl: true, worldCopyJump: true });
  L.tileLayer(TILE_URL, { maxZoom: 18, minZoom: 2, attribution: OSM_ATTRIBUTION, crossOrigin: true }).addTo(map);
  return map;
}

export function pinIcon(label, kind = "") {
  const L = window.L;
  return L.divIcon({ className: "", html: `<div class="temp-pin ${kind}">${esc(label)}</div>`, iconSize: [54, 28], iconAnchor: [27, 14], popupAnchor: [0, -14] });
}
export const tempLabel = (c) => fmtTemp(c);
