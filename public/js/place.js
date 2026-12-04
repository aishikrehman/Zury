// A refresh comes back to the same place: the scroll spot, the open tab, open folded parts, the chosen
// filter and the words in a list's search box. Kept for this browser tab only (sessionStorage), and
// used only when the same page is reloaded.
(function () {
  const KEY = 'zury.place';
  const here = () => location.pathname + location.search;
  const inner = () => document.querySelector('.z-review-card');
  // Filters whose choice is one pressed button: [attribute, the "on" class].
  const CHIPS = [['data-src-k', 'is-on'], ['data-msg-filter', 'is-on'], ['data-chip', 'is-on']];

  function save() {
    const sc = inner();
    const st = {
      u: here(),
      y: window.scrollY,
      inner: sc ? sc.scrollTop : 0,
      tabs: [...document.querySelectorAll('[data-bs-toggle="tab"].active, [data-bs-toggle="pill"].active')].map((a) => a.getAttribute('href') || a.dataset.bsTarget).filter(Boolean),
      open: [...document.querySelectorAll('details[id][open], .collapse.show[id]')].map((el) => el.id),
      chips: CHIPS.flatMap(([a, on]) => [...document.querySelectorAll(`[${a}].${on}`)].map((b) => [a, b.getAttribute(a)])),
      find: [...document.querySelectorAll('input[data-filter-rows]')].filter((i) => i.value).map((i) => [i.dataset.filterRows, i.value]),
    };
    try { sessionStorage.setItem(KEY, JSON.stringify(st)); } catch { /* private window */ }
  }
  window.addEventListener('pagehide', save);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save(); });

  // Once per real page load, and only on a reload of this same page.
  if (window.__zPlaceDone) return;
  window.__zPlaceDone = true;
  const nav = (performance.getEntriesByType && performance.getEntriesByType('navigation')[0]) || {};
  if (nav.type !== 'reload') return;
  let st = null;
  try { st = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { st = null; }
  if (!st || st.u !== here()) return;

  const css = (s) => (window.CSS && CSS.escape ? CSS.escape(s) : s.replace(/["\\]/g, '\\$&'));
  function parts() {
    (st.tabs || []).forEach((h) => {
      const a = document.querySelector(`[data-bs-toggle="tab"][href="${css(h)}"], [data-bs-toggle="pill"][href="${css(h)}"], [data-bs-toggle="tab"][data-bs-target="${css(h)}"]`);
      if (a && !a.classList.contains('active')) a.click();
    });
    (st.open || []).forEach((id) => {
      const el = document.getElementById(id);
      if (!el) return;
      if (el.tagName === 'DETAILS') el.open = true;
      else if (!el.classList.contains('show')) {
        el.classList.add('show');
        document.querySelectorAll(`[data-bs-target="#${css(id)}"], [href="#${css(id)}"][data-bs-toggle="collapse"]`).forEach((b) => { b.classList.remove('collapsed'); b.setAttribute('aria-expanded', 'true'); });
      }
    });
    (st.chips || []).forEach(([a, v]) => {
      const b = document.querySelector(`[${a}="${css(v)}"]`);
      const on = CHIPS.find((c) => c[0] === a)[1];
      if (b && !b.classList.contains(on)) b.click();
    });
    (st.find || []).forEach(([sel, v]) => {
      const i = document.querySelector(`input[data-filter-rows="${css(sel)}"]`);
      if (i && !i.value) { i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); }
    });
  }

  // The scroll spot, at once and again as parts that load later make the page longer. Scrolling while
  // the page is still too short to get there does not stop it; once the spot is reached, the person's
  // own scrolling is left alone.
  const want = st.y || 0;
  let reached = false; let mine = false;
  const stop = () => { if (reached) mine = true; };
  ['wheel', 'touchmove', 'keydown', 'mousedown'].forEach((t) => window.addEventListener(t, stop, { passive: true }));
  const put = () => {
    if (mine) return;
    window.scrollTo(0, want);
    const sc = inner(); if (sc && st.inner) sc.scrollTop = st.inner;
    if (Math.abs(window.scrollY - want) < 2) reached = true;
  };
  parts(); put();
  window.addEventListener('load', () => { parts(); put(); }, { once: true });

  // Pictures and late parts can push the page down for a few seconds.
  [100, 300, 700, 1200, 2000, 3000].forEach((ms) => setTimeout(put, ms));
})();
