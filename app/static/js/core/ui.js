/* Small DOM helpers: toasts, skeletons, empty/error states, icons. All dynamic text goes through esc(). */
import { esc } from "./format.js";
import { isAbort } from "./api.js";

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function icons(root) {
  if (!window.lucide) return;
  try { window.lucide.createIcons(root ? { root } : undefined); } catch { /* icons are decoration; never break the page */ }
}
export const ico = (name, cls = "") => `<i data-lucide="${esc(name)}" class="icon ${esc(cls)}"></i>`;

export function setHtml(el, html) { if (!el) return; el.innerHTML = html; icons(el); }

const toastTimers = new WeakMap();

export function toast(message, type = "info", ms = 5200) {
  const host = $("#toasts"); if (!host) return;
  const key = `${type}:${message}`;
  const existing = [...host.children].find((el) => el.dataset.toastKey === key);
  if (existing) {
    clearTimeout(toastTimers.get(existing));
    toastTimers.set(existing, setTimeout(() => existing.remove(), ms));
    return;
  }
  const names = { info: "info", ok: "circle-check", warn: "triangle-alert", error: "triangle-alert" };
  const t = document.createElement("div");
  t.className = `toast ${type}`;
  t.dataset.toastKey = key;
  t.innerHTML = `${ico(names[type] || "info")}<div>${esc(message)}</div>`;
  host.appendChild(t); icons(t);
  while (host.children.length > 3) host.firstChild.remove();
  toastTimers.set(t, setTimeout(() => t.remove(), ms));
}

export const skeleton = {
  lines: (n = 3) => Array.from({ length: n }, (_, i) => `<div class="skeleton sk-line" style="width:${96 - i * 14}%"></div>`).join(""),
  block: (h = 220) => `<div class="skeleton sk-block" style="height:${h}px"></div>`,
  tiles: (n = 8) => Array.from({ length: n }, () => `<div class="skeleton sk-tile"></div>`).join(""),
};

export function stateBlock({ icon = "info", title, text = "", action = null }) {
  return `<div class="state">${ico(icon)}<h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ""}${
    action ? `<button class="btn small" type="button" data-action="${esc(action.id || "retry")}">${esc(action.label)}</button>` : ""}</div>`;
}

/** Render a friendly error into `el` with a retry button. Ignores aborted requests. */
export function showError(el, err, retry) {
  if (!el || isAbort(err)) return;
  const quota = err && err.code === "upstream_quota_exceeded";
  const waitMsg = quota && err.retryAfter >= 120 ? ` Try again in about ${Math.ceil(err.retryAfter / 60)} min.` : " Try again in a minute.";
  const text = quota ? `The free weather data quota is used up for now. Cached or fallback data will appear automatically when available.${waitMsg}`
    : (err && err.message) || "Something went wrong.";
  setHtml(el, stateBlock({ icon: err && err.isNetwork ? "wifi-off" : "triangle-alert", title: quota ? "Weather data is rate limited" : "Couldn't load this section", text,
    action: retry ? { id: "retry", label: "Try again" } : null }));
  const btn = $('[data-action="retry"]', el);
  if (btn && retry) btn.addEventListener("click", retry, { once: true });
}

export const emptyState = (icon, title, text, action) => stateBlock({ icon, title, text, action });

export function banner(type, html) {
  const icon = { info: "info", warn: "triangle-alert", bad: "triangle-alert" }[type] || "info";
  return `<div class="banner ${type}" role="note">${ico(icon)}<div>${html}</div></div>`;
}

export function debounce(fn, ms) { let t; const d = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; d.cancel = () => clearTimeout(t); return d; }
export function setBusy(btn, busy) { if (!btn) return; btn.disabled = !!busy; btn.classList.toggle("spin", !!busy); btn.setAttribute("aria-busy", busy ? "true" : "false"); }
export function download(filename, text, mime = "text/csv") {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000);
}
export function segmented(container, onChange) {
  container.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-value]"); if (!b) return;
    container.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    onChange(b.dataset.value);
  });
}
