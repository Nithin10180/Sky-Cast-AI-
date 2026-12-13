/* SkyCast AI lightweight PWA & offline weather fallback service worker.
   Network-first always: online users receive fresh responses and updated code immediately.
   During offline outages, falls back to previously cached app pages/assets and weather JSON
   while marking offline weather payloads with meta.stale=true so cached weather never poses as live. */
const SHELL_CACHE = "skycast-shell-v2";
const WEATHER_CACHE = "skycast-weather-v1";
const SAFE_WEATHER_PATHS = new Set(["/api/weather/current", "/api/weather/forecast", "/api/models/metrics"]);

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(["/", "/intelligence", "/static/manifest.webmanifest"]).catch(() => {})),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE && k !== WEATHER_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache reverse geocoding or coordinate-bearing logs unnecessarily, nor POST predictions.
  if (url.pathname.startsWith("/api/")) {
    if (!SAFE_WEATHER_PATHS.has(url.pathname)) return;
    event.respondWith(networkFirstWeather(req));
    return;
  }

  if (req.mode === "navigate" || url.pathname.startsWith("/static/")) {
    event.respondWith(networkFirstShell(req));
  }
});

async function networkFirstShell(req) {
  try {
    const res = await fetch(new Request(req, { cache: "no-cache" }));
    if (res && res.ok) {
      const cache = await caches.open(SHELL_CACHE);
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const cached = await caches.match(req);
    return cached || Response.error();
  }
}

async function networkFirstWeather(req) {
  try {
    const res = await fetch(req);
    if (res && res.ok) {
      const cache = await caches.open(WEATHER_CACHE);
      cache.put(req, res.clone()).catch(() => {});
    }
    return res;
  } catch {
    const cache = await caches.open(WEATHER_CACHE);
    const cached = await cache.match(req);
    if (!cached) return Response.error();
    try {
      const data = await cached.json();
      if (data && typeof data === "object" && data.meta) {
        data.meta.cached = true;
        data.meta.stale = true;
        data.meta.stale_reason = "Offline browser cache fallback (showing last fetched weather).";
      }
      return new Response(JSON.stringify(data), {
        status: 200,
        headers: { "Content-Type": "application/json", "X-SkyCast-Offline-Cache": "1" },
      });
    } catch {
      return cached;
    }
  }
}
