/* EquipTag QR — Offline-First Service Worker (v1)
 * Pattern from System Guidebook Ch. 09:
 * - Network-first (no-store) for HTML navigation with cache fallback
 * - Cache-first for static app shell, JS modules, local vendor libs, and icons
 * - cache: "reload" during install precaching so version bumps grab fresh bytes
 */

const CACHE_NAME = "equiptag-pwa-v3";
const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./styles.css",
  "./manifest.webmanifest",
  "./vendor/qrcode-generator.js",
  "./vendor/jsqr.js",
  "./vendor/xlsx.full.min.js",
  "./js/utils.js",
  "./js/trial.js",
  "./js/db.js",
  "./js/qr.js",
  "./js/excel.js",
  "./js/analytics.js",
  "./js/app.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) =>
      Promise.all(
        PRECACHE_URLS.map((url) =>
          cache
            .add(new Request(url, { cache: "reload" }))
            .catch((err) => {
              console.warn("[SW] Failed to precache:", url, err);
            })
        )
      )
    ).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_NAME && k.startsWith("equiptag-pwa-"))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  // Ignore non-http(s) and cross-origin requests
  if (url.origin !== self.location.origin) return;

  // Network-first for HTML navigation so live updates show immediately
  if (req.mode === "navigate" || req.destination === "document") {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put("./index.html", copy));
          }
          return res;
        })
        .catch(() =>
          caches.match("./index.html").then((hit) => hit || caches.match("./"))
        )
    );
    return;
  }

  // Cache-first for static scripts, styles, vendor libraries, and icons
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((c) => c.put(req, copy));
        }
        return res;
      });
    })
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});
