const CACHE = 'zury-v5';
const DATA = 'zury-data-v1';
const KEPT = ['/images/logo.svg', '/images/app-192.png', '/again.js'];
const MAX_DATA = 300;
const SHELL = '/__page';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(KEPT)).catch(() => null).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE && k !== DATA).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

function offline() {
  const bn = /^bn\b/i.test((self.navigator && self.navigator.language) || '');
  const [title, text, again] = bn ? ['সংযোগ নেই', 'ইন্টারনেট সংযোগ পাওয়া যাচ্ছে না।', 'আবার চেষ্টা'] : ['Offline', 'There is no internet connection.', 'Try again'];
  const html = `<!doctype html><html lang="${bn ? 'bn' : 'en'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · Zury</title>`
    + '<style>body{font-family:system-ui,sans-serif;background:#fff;color:#1f2937;display:grid;place-items:center;min-height:100vh;margin:0;text-align:center}img{width:56px;height:56px}button{margin-top:1rem;padding:.5rem 1.25rem;border:1px solid #d1d5db;border-radius:.5rem;background:#fff;font:inherit;cursor:pointer}</style></head>'
    + `<body><main><img src="/images/logo.svg" alt=""><h1>${title}</h1><p>${text}</p><button onclick="location.reload()">${again}</button></main></body></html>`;
  return new Response(html, { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
}

async function keep(req, res) {
  if (!res || !res.ok || res.type !== 'basic') return;
  const c = await caches.open(DATA);
  if (req.mode === 'navigate') await c.put(SHELL, res.clone());
  await c.put(req, res);
  const ks = await c.keys();
  for (const k of ks.slice(0, Math.max(0, ks.length - MAX_DATA))) await c.delete(k);
}
function networkFirst(e, fallback) {
  const net = fetch(e.request);
  e.waitUntil(net.then((res) => keep(e.request, res.clone())).catch(() => null));
  return net.catch(() => caches.match(e.request, { cacheName: DATA }).then((hit) => hit || fallback()));
}
function cacheFirst(e, refresh) {
  const got = caches.open(CACHE).then((c) => c.match(e.request).then((hit) => {
    if (hit && !refresh) return { hit };
    const net = fetch(e.request);
    const saved = net.then((res) => (res.ok ? c.put(e.request, res.clone()) : null)).catch(() => null);
    return { hit, net, saved };
  }));
  e.waitUntil(got.then((r) => r.saved).catch(() => null));
  return got.then((r) => r.hit || r.net);
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (/^\/logout(\/|$)/.test(url.pathname)) { e.waitUntil(caches.delete(DATA)); return; }
  if (req.mode === 'navigate') {
    if (/^\/(login|auth|api|calendar)(\/|$)/.test(url.pathname)) return e.respondWith(fetch(req).catch(offline));
    return e.respondWith(networkFirst(e, () => caches.match(SHELL, { cacheName: DATA }).then((hit) => hit || offline())));
  }
  if (url.pathname.startsWith('/api/')) {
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
  if (d.chat) e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => (list.some((c) => c.focused && c.visibilityState === 'visible') ? null : show())));
  else e.waitUntil(show());
});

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
