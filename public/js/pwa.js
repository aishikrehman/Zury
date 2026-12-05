// The app: register the service worker on every page; on the settings page, the install button and the
// push switch (this device only).
(function () {
  if (!('serviceWorker' in navigator)) return;
  if (!window.__zSw) {
    window.__zSw = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => null);
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__zInstall = e; document.querySelectorAll('[data-pwa-install]').forEach((b) => { b.hidden = false; }); });
  }
  window.addEventListener('appinstalled', () => { window.__zInstall = null; document.querySelectorAll('[data-pwa-install]').forEach((b) => { b.hidden = true; }); });
  document.addEventListener('click', async (e) => {
      const b = e.target.closest && e.target.closest('[data-pwa-install]');
      if (!b || b.closest('[data-pwa]') || !window.__zInstall) return;
      window.__zInstall.prompt();
      await window.__zInstall.userChoice.catch(() => null);
      window.__zInstall = null;
      document.querySelectorAll('[data-pwa-install]').forEach((x) => { x.hidden = true; });
    });
  // After a page change the footer is new: show its button again while the browser still offers it.
  document.querySelectorAll('.z-ft [data-pwa-install]').forEach((b) => { b.hidden = !window.__zInstall; });
  const box = document.querySelector('[data-pwa]');
  if (!box || box.dataset.ready) return;
  box.dataset.ready = '1';
  const zt = window.zt || ((s) => s);
  const csrf = box.dataset.csrf;
  const install = box.querySelector('[data-pwa-install]');
  const installed = window.matchMedia('(display-mode: standalone)').matches;
  if (install) {
    install.hidden = !window.__zInstall;
    if (installed) box.querySelector('[data-pwa-state]').textContent = zt('Installed on this device');
    install.addEventListener('click', async () => {
      if (!window.__zInstall) return;
      window.__zInstall.prompt();
      await window.__zInstall.userChoice.catch(() => null);
      window.__zInstall = null;
      install.hidden = true;
    });
  }
  const sw = box.querySelector('[data-push]');
  const note = box.querySelector('[data-push-note]');
  if (!sw) return;
  if (!('PushManager' in window) || !('Notification' in window)) { sw.disabled = true; note.textContent = zt('This browser cannot do it.'); return; }
  const fromB64u = (s) => { const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)); return Uint8Array.from(b, (c) => c.charCodeAt(0)); };
  const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(body || {}) });
  const hint = note.textContent;
  const show = (on) => { sw.checked = on; note.textContent = Notification.permission === 'denied' ? zt('Blocked in this browser’s settings.') : hint; };
  window.__zSw.then((reg) => (reg ? reg.pushManager.getSubscription() : null)).then((s) => show(!!s));
  sw.addEventListener('change', async () => {
    sw.disabled = true;
    try {
      const reg = await navigator.serviceWorker.ready;
      if (sw.checked) {
        if ((await Notification.requestPermission()) !== 'granted') throw new Error('denied');
        const key = await fetch('/push/key').then((r) => r.json());
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromB64u(key.key) });
        const r = await post('/push/subscribe', sub.toJSON());
        if (!r.ok) { await sub.unsubscribe(); throw new Error('refused'); }
        show(true);
      } else {
        const sub = await reg.pushManager.getSubscription();
        if (sub) { await post('/push/unsubscribe', { endpoint: sub.endpoint }); await sub.unsubscribe(); }
        show(false);
      }
    } catch {
      show(false);
      if (Notification.permission !== 'denied') note.textContent = zt('Could not turn it on. Try again later.');
    }
    sw.disabled = false;
  });
})();
