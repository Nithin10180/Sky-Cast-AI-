/* Chart.js helpers: theme-aware colours, consistent styling, reduced-motion support, one chart per canvas. */
import { on, motionAllowed, resolvedTheme } from "./store.js";
import { esc } from "./format.js";
import { emptyState, setHtml, showError } from "./ui.js";

const registry = new Map();
export const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

/** Provider = blue, ML = amber (same meaning everywhere). Other series use an accessible categorical set. */
export function palette() {
  const dark = resolvedTheme() === "dark";
  return {
    provider: css("--accent-provider"), ml: css("--accent-ml"), text: css("--chart-text"), grid: css("--grid-line"),
    surface: css("--surface-strong"), fg: css("--text"),
    series: dark ? ["#7aa7ff", "#ffb454", "#5ee08f", "#c792ea", "#ff8585", "#4dd0e1"] : ["#1d4ed8", "#b45309", "#15803d", "#7e22ce", "#b91c1c", "#0e7490"],
  };
}
export const alpha = (hex, a) => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim());
  if (!m) return hex;
  return `rgba(${parseInt(m[1], 16)},${parseInt(m[2], 16)},${parseInt(m[3], 16)},${a})`;
};

function style(cfg) {
  const p = palette();
  const o = (cfg.options = cfg.options || {});
  o.responsive = true; o.maintainAspectRatio = false;
  o.animation = motionAllowed() ? { duration: 550 } : false;
  o.interaction = o.interaction || { mode: "index", intersect: false };
  const plugins = (o.plugins = o.plugins || {});
  plugins.legend = { ...(plugins.legend || {}), labels: { color: p.text, usePointStyle: true, boxWidth: 8, boxHeight: 8, padding: 14, ...((plugins.legend || {}).labels || {}) } };
  plugins.tooltip = { backgroundColor: p.surface, titleColor: p.fg, bodyColor: p.fg, borderColor: p.grid, borderWidth: 1, padding: 10, cornerRadius: 10, boxPadding: 4, ...(plugins.tooltip || {}) };
  for (const [id, sc] of Object.entries(o.scales || {})) {
    sc.ticks = { color: p.text, ...(sc.ticks || {}) };
    sc.grid = { color: id === "x" ? "transparent" : p.grid, ...(sc.grid || {}) };
    if (sc.title) sc.title = { color: p.text, ...sc.title };
    if (sc.border === undefined) sc.border = { display: false };
  }
  return cfg;
}

export function makeChart(canvas, config) {
  if (!canvas || !window.Chart) return null;
  destroyChart(canvas);
  const chart = new window.Chart(canvas, style(config));
  registry.set(canvas, chart);
  return chart;
}
export function destroyChart(canvas) { const c = registry.get(canvas); if (c) { c.destroy(); registry.delete(canvas); } }

function restyleAll() {
  const p = palette();
  for (const chart of registry.values()) {
    const o = chart.options;
    if (o.plugins?.legend?.labels) o.plugins.legend.labels.color = p.text;
    if (o.plugins?.tooltip) Object.assign(o.plugins.tooltip, { backgroundColor: p.surface, titleColor: p.fg, bodyColor: p.fg, borderColor: p.grid });
    for (const [id, sc] of Object.entries(o.scales || {})) {
      if (sc.ticks) sc.ticks.color = p.text; if (sc.title) sc.title.color = p.text;
      if (sc.grid && id !== "x") sc.grid.color = p.grid;
    }
    chart.update("none");
  }
}
on("theme", restyleAll);

export const axis = (title, extra = {}) => ({ title: title ? { display: true, text: title } : undefined, ...extra });
export function lineDataset(label, data, color, extra = {}) {
  return { label, data, borderColor: color, backgroundColor: alpha(color, 0.14), borderWidth: 2.2, pointRadius: 0, pointHoverRadius: 4, tension: 0.35, spanGaps: true, ...extra };
}
export const thin = (labels, max) => { const step = Math.max(1, Math.ceil(labels.length / max)); return (v, i) => (i % step === 0 ? labels[i] : ""); };

/** A chart container that can show an error or empty state and later bring the canvas back (so Retry really redraws). */
export function chartBox(sel) {
  const first = document.querySelector(sel), box = first.parentElement, id = first.id, label = first.getAttribute("aria-label") || "Chart";
  const drop = () => { const c = box.querySelector("canvas"); if (c) destroyChart(c); };
  return {
    box,
    canvas() { let c = box.querySelector("canvas"); if (!c) { box.innerHTML = `<canvas id="${esc(id)}" role="img" aria-label="${esc(label)}"></canvas>`; c = box.querySelector("canvas"); } return c; },
    fail(err, retry) { drop(); showError(box, err, retry); },
    empty(icon, title, text) { drop(); setHtml(box, emptyState(icon, title, text)); },
  };
}
