// Zury's service worker: lets Zury be installed as an app, shows a short page when
// there is no connection, and shows push notifications. Pages themselves are never kept (they are personal
// and change).
const CACHE = 'zury-v3';
const KEPT = ['/images/logo.svg', '/images/app-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEPT)).catch(() => null).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// No connection: a plain page in the site's language (the browser's own), with a way to try again.
function offline() {
  const bn = /^bn\b/i.test((self.navigator && self.navigator.language) || '');
  const [title, text, again] = bn ? ['সংযোগ নেই', 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না।', 'আবার চেষ্টা'] : ['Offline', 'There is no internet connection.', 'Try again'];
  const html = `<!doctype html><html lang="${bn ? 'bn' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Zury</title>`
    + '<style>body{font-family:system-ui,sans-serif;background:#fff;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center}img{width:56px;height:56px}button{margin-top:1rem;padding:.5rem 1.25rem;border:1px solid #d1d5db;border-radius:.5rem;background:#fff;font:inherit;cursor:pointer}</style></head>'
    + `<body><main><img src="/images/logo.svg" alt=""><h1>${title}</h1><p>${text}</p><button onclick="location.reload()">${again}</button></main></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// Only page loads are touched: from the network, or the offline page when it fails.
// The offline page's own pictures come from the cache when the network fails.
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).catch(offline));
  const url = new URL(e.request.url);
  if (url.origin === self.location.origin && KEPT.includes(url.pathname)) e.respondWith(fetch(e.request).catch(() => caches.match(e.request, { ignoreSearch: true })));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Zury', { body: d.body || '', icon: '/images/app-192.png', badge: '/images/app-192.png', data: { url: d.url || '/notifications' }, tag: d.tag || undefined }));
});

// A click opens the page it is about (in an open Zury window when there is one).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  if (url.origin !== self.location.origin) return;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    const w = list.find((c) => new URL(c.url).origin === url.origin);
    if (w) return w.navigate(url.href).then((c) => (c || w).focus()).catch(() => self.clients.openWindow(url.href));
    return self.clients.openWindow(url.href);
  }));
});
