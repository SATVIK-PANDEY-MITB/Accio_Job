/*
 * Service worker. Two rules matter more than speed:
 *   1. /api and /mcp are never touched, so private answers are never stored and an order is never queued or replayed.
 *   2. Only GET requests for public files are cached: the app shell, its hashed assets and the dish photos.
 */
const CACHE = 'twiggy-v1';
const SHELL = ['/index.html', '/theme.js', '/favicon.svg', '/manifest.webmanifest', '/icons/icon-192.png'];

self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /^\/(api|mcp)(\/|$)/.test(url.pathname)) return;
  // Pages: always the newest from the network. The saved shell is used only when there is no connection.
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('/index.html', copy)); } return res; }).catch(() => caches.match('/index.html')));
    return;
  }
  // Hashed assets, photos and icons never change under the same name.
  if (/^\/(assets|dishes\/w|icons)\//.test(url.pathname)) e.respondWith(caches.match(e.request).then((hit) => hit ?? fetch(e.request).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); } return res; })));
});
