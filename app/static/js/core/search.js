/* Debounced autocomplete over /api/location/search with keyboard navigation, favourites and recent places.
   Used by the top bar and by the city comparison page. Suggestions come from Open-Meteo's geocoder
   (Nominatim's policy forbids autocomplete on top of it). */
import { api, isAbort } from "./api.js";
import { state, locKey } from "./store.js";
import { esc, } from "./format.js";
import { icons, ico, debounce } from "./ui.js";

export function attachSearch({ input, list, clear, onSelect, saved = true }) {
  let items = [], active = -1, abort = null, uid = 0;
  const id = `opt-${Math.random().toString(36).slice(2, 7)}`;

  const open = () => { list.hidden = false; input.setAttribute("aria-expanded", "true"); };
  const close = () => { list.hidden = true; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); active = -1; };
  const sub = (r) => [r.admin2 && r.admin2 !== r.name ? r.admin2 : null, r.admin1 && r.admin1 !== r.name ? r.admin1 : null, r.country].filter(Boolean).join(", ");

  function option(r, i, icon) {
    return `<button type="button" role="option" id="${id}-${i}" data-i="${i}" aria-selected="false">${ico(icon)}<span class="opt-main"><span class="opt-name">${esc(r.name)}</span><span class="opt-sub">${esc(sub(r) || "")}</span></span></button>`;
  }
  function render(groups, emptyText) {
    items = []; let html = "";
    for (const g of groups) {
      if (!g.rows.length) continue;
      if (g.title) html += `<div class="group-title">${esc(g.title)}</div>`;
      for (const r of g.rows) { html += option(r, items.length, g.icon); items.push(r); }
    }
    if (!items.length) html = `<div class="opt-empty">${esc(emptyText)}</div>`;
    list.innerHTML = html; icons(list); open(); active = -1;
  }
  function savedGroups() {
    return [{ title: "Favourites", icon: "star", rows: state.favourites }, { title: "Recent searches", icon: "clock", rows: state.history.filter((h) => !state.favourites.some((f) => locKey(f) === locKey(h))).slice(0, 5) }];
  }
  function setActive(n) {
    const opts = list.querySelectorAll('[role="option"]'); if (!opts.length) return;
    active = (n + opts.length) % opts.length;
    opts.forEach((o, i) => o.setAttribute("aria-selected", String(i === active)));
    input.setAttribute("aria-activedescendant", opts[active].id); opts[active].scrollIntoView({ block: "nearest" });
  }
  function choose(r) {
    if (!r) return;
    const lat = r.lat ?? r.latitude, lon = r.lon ?? r.longitude;
    close(); input.value = ""; if (clear) clear.hidden = true; input.blur();
    onSelect({ name: r.name, admin1: r.admin1 || "", country: r.country || "", lat, lon, timezone: r.timezone || null, source: "search" });
  }
  const search = debounce(async (q) => {
    if (abort) abort.abort(); abort = new AbortController(); const mine = ++uid;
    list.innerHTML = `<div class="opt-empty">Searching…</div>`; open();
    try {
      const data = await api("/api/location/search", { params: { q, count: 8 }, signal: abort.signal });
      if (mine !== uid) return;
      render([{ rows: data.results, icon: "map-pin" }], `No cities match “${q}”. Check the spelling or try a larger nearby city.`);
    } catch (err) {
      if (isAbort(err) || mine !== uid) return;
      list.innerHTML = `<div class="opt-empty">${esc(err.message || "Search failed.")} Type again to retry.</div>`; open();
    }
  }, 260);

  input.addEventListener("input", () => {
    const q = input.value.trim(); if (clear) clear.hidden = !input.value;
    if (q.length < 2) { search.cancel(); if (abort) abort.abort(); uid++; if (saved && document.activeElement === input) { render(savedGroups(), "Type at least 2 letters to search."); } else close(); return; }
    items = []; active = -1; list.innerHTML = `<div class="opt-empty">Searching…</div>`; open(); // never let Enter pick a stale entry while the debounce is pending
    search(q);
  });
  input.addEventListener("focus", () => { if (saved && input.value.trim().length < 2) { const g = savedGroups(); if (g.some((x) => x.rows.length)) render(g, ""); } });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); if (list.hidden) input.dispatchEvent(new Event("focus")); setActive(active + 1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive(active - 1); }
    else if (e.key === "Enter") { if (!list.hidden && items.length) { e.preventDefault(); choose(items[active >= 0 ? active : 0]); } }
    else if (e.key === "Escape") { close(); }
  });
  list.addEventListener("mousedown", (e) => e.preventDefault()); // keep focus on the input while clicking
  list.addEventListener("click", (e) => { const b = e.target.closest("[data-i]"); if (b) choose(items[Number(b.dataset.i)]); });
  document.addEventListener("click", (e) => { if (!list.contains(e.target) && e.target !== input && !(clear && clear.contains(e.target))) close(); });
  if (clear) clear.addEventListener("click", () => { input.value = ""; clear.hidden = true; search.cancel(); uid++; close(); input.focus(); });
  return { close, focus: () => input.focus() };
}
