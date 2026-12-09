// Links between pages open in place: a plain <a href> to another page of the site is handed to the router,
// so the page changes without a whole-page load (no white flash, the top bar stays put). Left to the browser:
// links a page handles itself (preventDefault), a new tab or a download, another site, addresses the server
// answers itself (login, the API, files, exports), a link within the same page (its filters, tabs and #places
// are the page's own business), and anything marked data-native. A #place on another page is kept in the
// address; the router goes to it (and a page drawn later, after its data, goes there itself).
import type { Router } from 'vue-router';

const NATIVE = /^\/(api|login|logout|auth|calendar|vendor|css|fonts|img|preferences)(\/|$)|^\/(robots\.txt|sitemap\.xml)$|\.(?:m?js|css|map|json|xml|txt|ics|csv|tsv|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|webmanifest|html?|pdf|zip|xlsx?|ods|odt|docx?|wasm|mp3|ogg|oga|webm|mp4)$|\/export\/|\/(download|widget)$/i;

export function installLinks(router: Router): void {
  // On window, so every handler on the page and the document has had its say first.
  window.addEventListener('click', (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-native')) return;
    if (a.origin !== location.origin || (a.getAttribute('href') || '').startsWith('#')) return;
    if (NATIVE.test(a.pathname) || a.pathname === location.pathname) return;
    // A place on another page (/user/settings#access) opens in place too; the page goes to that place
    // once it is drawn.
    e.preventDefault();
    void router.push(a.pathname + a.search + a.hash);
  });
  // The same for a search form that goes to another page (method get): its fields become the address's query.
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
  // A followed link was dimmed (ui.ts): the page has changed, so it is itself again.
  // and a sent form's buttons were switched off: on again (after ui.ts's own timer has run).
  // A #place on a newly opened page: gone to once it is there (most pages draw after their data comes).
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
