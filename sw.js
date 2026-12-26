/* EquipTag QR — Offline-First Service Worker (v6)
 * - Network-first (no-store) for HTML, styles.css, and js/*.js so live updates
 *   never mix old CSS with new HTML/JS, while falling back to cache offline.
 * - Cache-first for heavy immutable vendor/ libraries and icons/.
 */

const CACHE_NAME = "equiptag-pwa-v7";
const APP_SHELL_URLS = [
  "./",
  "./index.html",
  "./styles.css?v=7",
  "./manifest.webmanifest",
  "./js/utils.js?v=7",
  "./js/trial.js?v=7",
  "./js/db.js?v=7",
  "./js/qr.js?v=7",
  "./js/excel.js?v=7",
  "./js/analytics.js?v=7",
  "./js/app.js?v=7"
];
const STATIC_URLS = [
  "./vendor/qrcode-generator.js",
  "./vendor/jsqr.js",
  "./vendor/xlsx.full.min.js",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png"
];
const PRECACHE_URLS = [...APP_SHELL_URLS, ...STATIC_URLS];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) =>
        Promise.all(
          PRECACHE_URLS.map((url) =>
            cache
              .add(new Request(url, { cache: "reload" }))
              .catch((err) => console.warn("[SW] Failed to precache:", url, err))
          )
        )
      )
      .then(() => self.skipWaiting())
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
  if (url.origin !== self.location.origin) return;

  const isNav = req.mode === "navigate" || req.destination === "document";
  const isAppCode =
    isNav ||
    url.pathname.endsWith(".css") ||
    url.pathname.includes("/js/") ||
    url.pathname.endsWith("manifest.webmanifest");

  // Network-first for app shell HTML/CSS/JS so CSS & JS never fall out of sync
  if (isAppCode) {
    event.respondWith(
      fetch(req, { cache: "no-store" })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            const key = isNav ? "./index.html" : req;
            caches.open(CACHE_NAME).then((c) => c.put(key, copy));
          }
          return res;
        })
        .catch(() =>
          caches.match(req, { ignoreSearch: true }).then((hit) =>
            hit || (isNav ? caches.match("./index.html").then((h) => h || caches.match("./")) : undefined)
          )
        )
    );
    return;
  }

  // Cache-first for heavy vendor libraries and icons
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
