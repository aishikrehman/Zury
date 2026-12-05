// Zury's service worker: lets Zury be installed as an app, shows a page when there is no connection,
// and shows push notifications. Pages themselves are never kept (they are personal and change).
const CACHE = 'zury-v2';
const OFFLINE = '/offline.html';

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([OFFLINE, '/images/logo.svg?v=2', '/images/app-192.png'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Only page loads are touched: from the network, or the offline page when it fails.
// The offline page's own pictures come from the cache when the network fails.
const KEPT = ['/images/logo.svg', '/images/app-192.png'];
self.addEventListener('fetch', (e) => {
  if (e.request.mode === 'navigate') return e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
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
