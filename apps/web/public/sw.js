// Zury's service worker: lets Zury be installed as an app, opens pages seen before when there is no connection
// (with the answers they had then; the page says it is offline), and shows push notifications.
// - Pages and API answers: from the network; each good answer is kept, and given back only when the network
//   fails. Signing out forgets them all (they are personal).
// - Built files with their version in the name (/assets/…, ?v=…): kept for good, from the cache first.
// - Fonts, icons and pictures of the site: the cache first, the network to refresh it.
const CACHE = 'zury-v4';
const DATA = 'zury-data-v1';
const KEPT = ['/images/logo.svg', '/images/app-192.png'];
const MAX_DATA = 300;
const SHELL = '/__page';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEPT)).catch(() => null).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// No connection and the page never seen: a plain page in the site's language (the browser's own), with a way to try again.
function offline() {
  const bn = /^bn\b/i.test((self.navigator && self.navigator.language) || '');
  const [title, text, again] = bn ? ['সংযোগ নেই', 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না।', 'আবার চেষ্টা'] : ['Offline', 'There is no internet connection.', 'Try again'];
  const html = `<!doctype html><html lang="${bn ? 'bn' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Zury</title>`
    + '<style>body{font-family:system-ui,sans-serif;background:#fff;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center}img{width:56px;height:56px}button{margin-top:1rem;padding:.5rem 1.25rem;border:1px solid #d1d5db;border-radius:.5rem;background:#fff;font:inherit;cursor:pointer}</style></head>'
    + `<body><main><img src="/images/logo.svg" alt=""><h1>${title}</h1><p>${text}</p><button onclick="location.reload()">${again}</button></main></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

// Keep a good answer (a copy) and drop the oldest past MAX_DATA.
async function keep(req, res) {
  if (!res || !res.ok || res.type !== 'basic') return;
  const c = await caches.open(DATA);
  if (req.mode === 'navigate') await c.put(SHELL, res.clone());
  await c.put(req, res);
  const ks = await c.keys();
  for (const k of ks.slice(0, Math.max(0, ks.length - MAX_DATA))) await c.delete(k);
}
// From the network, kept; the kept copy when the network fails.
function networkFirst(e, fallback) {
  return fetch(e.request).then((res) => { const copy = res.clone(); e.waitUntil(keep(e.request, copy).catch(() => null)); return res; })
    .catch(() => caches.match(e.request, { cacheName: DATA }).then((hit) => hit || fallback()));
}
// From the cache when there; else the network, kept.
function cacheFirst(e, refresh) {
  return caches.open(CACHE).then((c) => c.match(e.request).then((hit) => {
    const net = fetch(e.request).then((res) => { if (res.ok) e.waitUntil(c.put(e.request, res.clone())); return res; });
    if (hit) { if (refresh) e.waitUntil(net.catch(() => null)); return hit; }
    return net;
  }));
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Signing out: everything kept for this person goes.
  if (/^\/logout(\/|$)/.test(url.pathname)) { e.waitUntil(caches.delete(DATA)); return; }
  if (req.mode === 'navigate') {
    if (/^\/(login|auth|api|calendar)(\/|$)/.test(url.pathname)) return e.respondWith(fetch(req).catch(offline));
    // A page not kept itself: the last page kept (the app is one page; it draws this address from the API
    // answers kept), else the plain offline page.
    return e.respondWith(networkFirst(e, () => caches.match(SHELL, { cacheName: DATA }).then((hit) => hit || offline())));
  }
  if (url.pathname.startsWith('/api/')) {
    // Live parts (presence, chat streams, notification counts as events) are never kept.
    if (/^\/api\/(presence|live|events\/stream|chat\/stream)/.test(url.pathname) || req.headers.get('accept') === 'text/event-stream') return;
    return e.respondWith(networkFirst(e, () => new Response(JSON.stringify({ error: 'Offline' }), { status: 503, headers: { 'Content-Type': 'application/json' } })));
  }
  if (url.pathname.startsWith('/assets/') || (/^\/(css|icons)\//.test(url.pathname) && url.searchParams.has('v'))) return e.respondWith(cacheFirst(e, false));
  if (/^\/(fonts|vendor|icons|images)\//.test(url.pathname) || KEPT.includes(url.pathname)) return e.respondWith(cacheFirst(e, true));
});

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { body: e.data ? e.data.text() : '' }; }
  const show = () => self.registration.showNotification(d.title || 'Zury', { body: d.body || '', icon: '/images/app-192.png', badge: '/images/app-192.png', data: { url: d.url || '/notifications' }, tag: d.tag || undefined, renotify: !!d.tag });
  // A chat message while Zury is open in front of the person: the page itself shows it (its bubble and sound).
  if (d.chat) e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => (list.some((c) => c.focused && c.visibilityState === 'visible') ? null : show())));
  else e.waitUntil(show());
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
