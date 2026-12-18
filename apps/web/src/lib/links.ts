import type { Router } from 'vue-router';

const NATIVE = /^\/(api|login\/start|logout|auth|calendar|vendor|css|fonts|img|preferences)(\/|$)|^\/(robots\.txt|sitemap\.xml)$|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$|\/export\/|\/(download|widget)$/i;

export function installLinks(router: Router): void {
  window.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-native')) return;
    if (a.origin !== location.origin || (a.getAttribute('href') || '').startsWith('#')) return;
    if (NATIVE.test(a.pathname) || a.pathname === location.pathname) return;
    e.preventDefault();
    void router.push(a.pathname + a.search + a.hash);
  });
  window.addEventListener('submit', (e) => {
    const f = e.target;
    if (e.defaultPrevented || !(f instanceof HTMLFormElement) || (f.method || 'get').toLowerCase() !== 'get') return;
    if ((f.target && f.target !== '_self') || f.hasAttribute('data-native')) return;
    const to = new URL(f.getAttribute('action') || location.pathname, location.href);
    if (to.origin !== location.origin || NATIVE.test(to.pathname) || to.pathname === location.pathname) return;
    e.preventDefault();
    const query = new URLSearchParams();
    for (const [k, v] of new FormData(f, (e as SubmitEvent).submitter)) if (typeof v === 'string') query.append(k, v);
    const qs = query.toString();
    void router.push(to.pathname + (qs ? `?${qs}` : ''));
  });
  router.afterEach((to, from) => {
    if (!to.hash || to.path === from.path) return;
    let sel = '';
    try { sel = '#' + CSS.escape(decodeURIComponent(to.hash.slice(1))); } catch { return; }
    const t0 = performance.now();
    const step = (): void => {
      const el = document.querySelector(sel);
      if (el) el.scrollIntoView();
      else if (performance.now() - t0 < 5000) requestAnimationFrame(step);
    };
    setTimeout(step, 60);
  });
  router.afterEach(() => setTimeout(() => {
    document.querySelectorAll('.is-going').forEach((el) => el.classList.remove('is-going'));
    document.querySelectorAll<HTMLButtonElement>('.z-was-busy').forEach((b) => { b.disabled = false; b.classList.remove('btn-loading', 'z-was-busy'); });
  }, 50));
}

export function installPrefetch(router: Router, prefetch: (url: string) => void, asksOf: (path: string) => string[]): void {
  const done = new Map<string, number>();
  const ahead = (a: HTMLAnchorElement | null) => {
    if (!a || a.origin !== location.origin || a.target === '_blank' || a.hasAttribute('download') || a.hasAttribute('data-native')) return;
    if (NATIVE.test(a.pathname) || a.pathname === location.pathname) return;
    const path = a.pathname;
    if (Date.now() - (done.get(path) || 0) < 15_000) return;
    done.set(path, Date.now());
    try {
      for (const rec of router.resolve(path + a.search).matched) {
        for (const c of Object.values(rec.components || {})) if (typeof c === 'function') (c as () => Promise<unknown>)().catch(() => {});
      }
    } catch {}
    for (const url of asksOf(path)) prefetch(url);
  };
  let hover = 0;
  document.addEventListener('pointerover', (e) => {
    if ((e as PointerEvent).pointerType === 'touch') return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    clearTimeout(hover);
    if (a) hover = window.setTimeout(() => ahead(a), 70);
  }, { passive: true });
  document.addEventListener('touchstart', (e) => ahead((e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null), { passive: true });
  document.addEventListener('focusin', (e) => ahead((e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null));
}
