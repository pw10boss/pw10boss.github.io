const CACHE = "comike-offline-shell-v0.1.49";
const ASSETS = [
  "/comike-log/", "/comike-log/index.html",
  "/comike-log/style.css?v=0.1.49", "/home/style.css?v=6",
  "/comike-log/app.mjs?v=0.1.49", "/comike-log/model.mjs?v=0.1.35",
  "/comike-log/offline.mjs?v=0.1.47", "/home/avatar.mjs?v=0.3.0",
  "/comike-log/memo-image.mjs?v=0.1.21"
];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) =>
    key.startsWith("comike-offline-shell-") && key !== CACHE).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});
self.addEventListener("message", (event) => {
  if (event.data !== "verify-cache" || !event.ports[0]) return;
  event.waitUntil(caches.open(CACHE).then(async (cache) => {
    const entries = await Promise.all(ASSETS.map((url) => cache.match(url)));
    event.ports[0].postMessage(entries.every(Boolean) ? CACHE : false);
  }).catch(() => event.ports[0].postMessage(false)));
});
self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin || !ASSETS.includes(url.pathname + url.search)) return;
  if (event.request.mode === "navigate") {
    event.respondWith(Promise.race([
      fetch(event.request).then((response) => response.ok ? response : Promise.reject(new Error("HTTP error"))),
      new Promise((_, reject) => setTimeout(() => reject(new Error("Timeout")), 2000))
    ]).catch(() => caches.match(event.request)));
  } else {
    event.respondWith(caches.match(event.request).then((cached) => cached || fetch(event.request)));
  }
});
