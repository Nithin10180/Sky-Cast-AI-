/* Runs before first paint (loaded synchronously in <head>) so there is no flash of the wrong theme.
   Values written by core/store.js are JSON strings, so theme and motion are parsed; the sidebar flag is stored raw. */
(function () {
  var root = document.documentElement;
  function raw(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function json(k, d) { var v = raw(k); if (v === null) return d; try { return JSON.parse(v); } catch (e) { return d; } }
  var pref = json("skycast.theme", "dark");
  var dark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
  root.setAttribute("data-theme", pref === "system" ? (dark ? "dark" : "light") : pref === "light" ? "light" : "dark");
  if (raw("skycast.sidebar") === "collapsed") root.setAttribute("data-sidebar", "collapsed");
  if (json("skycast.motion", "system") === "off") root.setAttribute("data-motion", "off");
})();
