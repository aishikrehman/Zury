// Site-wide behaviours. installUi() is called
// once from main.ts. Pages here are drawn by Vue and change without reloads, so everything is either a delegated
// document listener or set up through appear() (uiBase.ts) for elements that come later.
// Parts living elsewhere: z-embed (main.ts); the event tab strip (EventHeader.vue); [data-copy] on the review
// page, --z-mnav-h/--z-decide-h/--z-comment-h, Esc on review filters, the figures row, the photo viewer, thumb
// sizes and the frame spinner (reviewDom.ts, photoViewer.ts); toasts (toast.ts).
import { shell } from './shell';
import { escapeHtml as esc } from './html';
import { zDialog } from './dialog';
import { appear, closestTo, load, locale, store, zt, REFRESHED } from './uiBase';
import { wikiLang } from './wikiKind';
import { installPeople } from './uiPeople';

export { zDialog } from './dialog';
export { refreshed } from './uiBase';

// Pages that still ask with their own window.confirm/prompt in their submit handler (ReviewWindow.vue: reopen,
// remove entry, bulk reject). Their forms carry data-confirm/data-ask too; asking here as well would ask twice.
// Take this out once that page leaves the asking to data-confirm/data-ask.
const OWN_ASK = '.z-review-root';

let installed = false;

export function installUi(): void {
  if (installed) return;
  installed = true;
  const html = document.documentElement;
  const nf = (n: number): string => { try { return new Intl.NumberFormat(locale() || 'en').format(n); } catch { return String(n); } };

  // ---------------------------------------------------------------------------------------------------
  // Small behaviours that would otherwise need inline handlers.
  document.addEventListener('click', (e) => { if (closestTo(e, '[data-print]')) window.print(); });

  // "/" jumps to the search box, as on GitHub (not while typing in a field).
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
    const search = document.querySelector<HTMLElement>('[data-hotkey="/"]');
    if (search) { e.preventDefault(); search.focus(); }
  });

  // ---------------------------------------------------------------------------------------------------
  // Forms that undo or remove something ask first: <form data-confirm="Remove this entry?">.
  // The question is held back (nothing else hears the submit) until the popup is answered; then it is sent again.
  const asked = new WeakSet<HTMLFormElement>();
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const by = (e as SubmitEvent).submitter as HTMLElement | null;
    // The button pressed may ask its own question (a Delete button inside an edit form).
    const ask = (by && by.dataset.confirm) || form.dataset.confirm;
    if (!ask || asked.has(form) || form.closest(OWN_ASK)) return;
    e.preventDefault(); e.stopImmediatePropagation();
    void zDialog.confirm(ask, { danger: zDialog.looksDanger(by) || zDialog.looksDanger(form) }).then((ok) => {
      if (!ok) return;
      asked.add(form);
      form.requestSubmit(by && (by as HTMLButtonElement).form === form ? by : undefined);
    });
  }, true);
  // Once a submit has been heard (sent, or handled by a script), the next one asks again.
  document.addEventListener('submit', (e) => { if (e.target instanceof HTMLFormElement) asked.delete(e.target); });

  // Links that leave for another site ask first: <a data-confirm="Open it on Fountain?">.
  document.addEventListener('click', (e) => {
    const a = closestTo<HTMLAnchorElement>(e, 'a[data-confirm]');
    if (!a) return;
    e.preventDefault();
    void zDialog.confirm(a.dataset.confirm || '').then((ok) => {
      if (!ok) return;
      if (a.target === '_blank') window.open(a.href, '_blank', 'noopener'); else window.location.href = a.href;
    });
  });

  // Forms that ask one thing first (an appeal's reason).
  document.addEventListener('submit', (e) => {
    const f = e.target;
    if (!(f instanceof HTMLFormElement) || f.closest(OWN_ASK)) return;
    const by = (e as SubmitEvent).submitter as HTMLElement | null;
    const src = by && by.dataset.ask ? by : f;
    const name = src.dataset.ask;
    if (!name) return;
    const field = f.querySelector<HTMLInputElement>(`[name="${CSS.escape(name)}"]`);
    if (field && !field.value) {
      e.preventDefault(); e.stopImmediatePropagation();
      void zDialog.prompt(src.dataset.askText || '', { min: name === 'reason' ? 10 : 1 }).then((v) => {
        if (!v) return;
        field.value = v;
        f.requestSubmit(by && (by as HTMLButtonElement).form === f ? by : undefined);
      });
    }
  }, true);

  // Forms marked data-once: the first submit goes, repeated clicks don't send it again.
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-once') || e.defaultPrevented) return;
    if (form.dataset.sent) { e.preventDefault(); return; }
    // After the other handlers (a confirm may cancel it): only a submit that goes locks the form.
    setTimeout(() => { if (e.defaultPrevented) return; form.dataset.sent = '1'; form.querySelectorAll<HTMLButtonElement>('button[type=submit]').forEach((b) => { b.disabled = true; }); });
  });

  // Busy states: a sent form's buttons are switched off (with a spinner on the pressed one) so nothing is sent
  // twice, and a link followed is marked. (Forms and links a page handles itself call preventDefault: left alone.)
  {
    const idle = (): void => {
      document.querySelectorAll('.is-going').forEach((a) => a.classList.remove('is-going'));
      document.querySelectorAll<HTMLButtonElement>('.z-was-busy').forEach((b) => { b.disabled = false; b.classList.remove('btn-loading', 'z-was-busy'); });
    };
    document.addEventListener('submit', (e) => {
      const form = e.target;
      if (e.defaultPrevented || !(form instanceof HTMLFormElement) || form.target === '_blank' || form.hasAttribute('data-no-busy')) return;
      const by = (e as SubmitEvent).submitter;
      // after the browser has taken the pressed button's value
      setTimeout(() => form.querySelectorAll<HTMLButtonElement | HTMLInputElement>('button, input[type=submit]').forEach((b) => {
        if (b.disabled) return;
        b.disabled = true;
        b.classList.add('z-was-busy');
        if (b === by && b.classList.contains('btn')) b.classList.add('btn-loading');
      }), 0);
    });
    document.addEventListener('click', (e) => {
      const a = closestTo<HTMLAnchorElement>(e, 'a[href]');
      if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      if (a.target && a.target !== '_self') return;
      if (a.hasAttribute('download') || a.origin !== location.origin || (a.getAttribute('href') || '').startsWith('#')) return;
      if (a.pathname === location.pathname && a.search === location.search && a.hash) return;
      a.classList.add('is-going');
    });
    // back/forward from the cache, or a page change in place: nothing is loading any more
    window.addEventListener('pageshow', idle);
    window.addEventListener('popstate', idle);
  }

  // Coming back from one of the Manage popup's buttons (#manage) opens it again, once the event page is drawn.
  if (location.hash === '#manage') {
    let done = false;
    const tryOpen = (): void => {
      if (done) return;
      const btn = document.querySelector<HTMLElement>('[data-bs-target="#event-controls"]');
      if (!btn || !document.getElementById('event-controls')) return;
      done = true;
      history.replaceState(history.state, '', location.pathname + location.search);
      setTimeout(() => btn.click(), 0);
    };
    appear('[data-bs-target="#event-controls"], #event-controls', tryOpen);
  }

  // A search box that hides table rows not matching it: <input data-filter-rows="#table">.
  // Rows carry their text in data-filter-text; a detail row right after a row follows it.
  document.addEventListener('input', (e) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.filterRows) return;
    const q = box.value.trim().toLowerCase();
    document.querySelectorAll<HTMLElement>(`${box.dataset.filterRows} tbody tr[data-filter-text]`).forEach((row) => {
      const hide = q !== '' && !(row.dataset.filterText || '').includes(q);
      row.hidden = hide;
      const next = row.nextElementSibling as HTMLElement | null;
      if (next && !next.dataset.filterText && next.classList.contains('collapse')) next.hidden = hide;
    });
  });

  // Row checkboxes with a "select all" box and a bar that appears when something is picked.
  document.addEventListener('change', (e) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement)) return;
    const group = box.dataset.checkAll || box.dataset.check;
    if (!group) return;
    const boxes = [...document.querySelectorAll<HTMLInputElement>(`[data-check="${group}"]`)];
    if (box.dataset.checkAll) boxes.forEach((b) => { b.checked = box.checked; });
    const n = boxes.filter((b) => b.checked).length;
    // The select-all box shows the rows: ticked when all are, half when some are.
    document.querySelectorAll<HTMLInputElement>(`[data-check-all="${group}"]`).forEach((a) => { a.checked = n > 0 && n === boxes.length; a.indeterminate = n > 0 && n < boxes.length; });
    const bar = document.querySelector<HTMLElement>(`[data-live] [data-bulk-bar="${group}"]`) || document.querySelector<HTMLElement>(`[data-bulk-bar="${group}"]`);
    // On an event page the selection's buttons sit in the event header, not in a bar over the list.
    const head = document.querySelector('[data-live] .z-bulk-slot') || document.querySelector('.z-bulk-slot');
    if (bar && head && !head.contains(bar)) {
      document.querySelectorAll('.z-bulk-slot [data-bulk-bar]').forEach((old) => old.remove());
      bar.classList.add('z-bulk-in-head');
      head.append(bar);
    }
    if (bar) {
      bar.hidden = n === 0;
      const count = bar.querySelector('[data-bulk-count]');
      if (count) count.textContent = zt('{n} selected', { n });
    }
  });

  // Ticking rows for one form: <input data-check-all="f"> ticks every visible box of form f; [data-check-count="f"]
  // shows how many are ticked; [data-needs-check="f"] buttons wait until one is.
  {
    const sync = (id: string): void => {
      const boxes = [...document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${id}"]`)];
      const n = boxes.filter((b) => b.checked).length;
      document.querySelectorAll(`[data-check-count="${id}"]`).forEach((el) => { el.textContent = Number(n).toLocaleString(locale()); });
      document.querySelectorAll<HTMLButtonElement>(`[data-needs-check="${id}"]`).forEach((b) => { b.disabled = !n; });
      document.querySelectorAll<HTMLInputElement>(`[data-check-all="${id}"]`).forEach((a) => { a.checked = n > 0 && n === boxes.length; a.indeterminate = n > 0 && n < boxes.length; });
    };
    document.addEventListener('change', (e) => {
      const t = e.target;
      if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox') return;
      // A group of [data-check] boxes (the handler above) is not a form's: leave it alone.
      const all = t.dataset.checkAll;
      const own = t.getAttribute('form');
      if (all && document.querySelector(`input[type="checkbox"][form="${all}"]`)) {
        document.querySelectorAll<HTMLInputElement>(`input[type="checkbox"][form="${all}"]`).forEach((b) => { if (!b.closest('[hidden]')) b.checked = t.checked; });
        sync(all);
      } else if (own && document.querySelector(`[data-check-count="${own}"], [data-needs-check="${own}"]`)) sync(own);
    });
  }

  // Quick action "Review": the first selected entry opens in the review window; the rest follow with Skip/next.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-review-selected]');
    if (!b) return;
    const ids = [...document.querySelectorAll<HTMLInputElement>('[data-check="bulk-ids"]:checked')].map((c) => c.value).filter(Boolean);
    if (!ids.length) return;
    location.href = `${b.dataset.reviewSelected}?entry=${ids[0]}`;
  });

  // ---------------------------------------------------------------------------------------------------
  // Display options: switch at once (class on <html>), save in the background, keep the panel open.
  // (The top bar draws its buttons from shell.ui: that follows too.)
  const savePref = (query: string): void => { fetch(`/api/preferences/display?${query}`, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {}); };
  const markTheme = (v: string): void => {
    if (shell.ui) shell.ui.theme = v;
    document.querySelectorAll<HTMLElement>('[data-ui-theme]').forEach((b) => { const on = b.dataset.uiTheme === v; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
  };
  document.addEventListener('click', (e) => {
    const sw = closestTo(e, '[data-ui-switch], [data-ui-theme], [data-ui-palette], [data-ui-review]');
    if (!sw) return;
    e.preventDefault();
    let query: string;
    if (sw.dataset.uiTheme) {
      html.classList.remove('z-theme-light', 'z-theme-dark');
      if (sw.dataset.uiTheme !== 'auto') html.classList.add(`z-theme-${sw.dataset.uiTheme}`);
      markTheme(sw.dataset.uiTheme);
      query = `theme=${sw.dataset.uiTheme}`;
    } else if (sw.dataset.uiPalette) {
      // Colours: full, soft or one, everywhere at once.
      const p = sw.dataset.uiPalette;
      html.classList.remove('z-pal-soft', 'z-pal-mono', 'z-mono');
      if (p !== 'multi') html.classList.add(`z-pal-${p}`);
      if (p === 'mono') html.classList.add('z-mono');
      if (shell.ui) shell.ui.palette = p;
      document.querySelectorAll<HTMLElement>('[data-ui-palette]').forEach((b) => { const on = b.dataset.uiPalette === p; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
      query = `palette=${p}`;
    } else if (sw.dataset.uiReview) {
      // The review page: full screen only, both, or normal only (an open review page follows at once).
      const m = sw.dataset.uiReview;
      html.classList.remove('z-rv-both', 'z-rv-normal');
      if (m !== 'full') html.classList.add(`z-rv-${m}`);
      if (shell.ui) shell.ui.reviewMode = m;
      document.querySelectorAll<HTMLElement>('[data-ui-review]').forEach((b) => { const on = b.dataset.uiReview === m; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
      query = `reviewMode=${m}`;
    } else {
      const key = sw.dataset.uiSwitch || '';
      const on = sw.getAttribute('aria-checked') !== 'true';
      if (sw.dataset.uiClass) html.classList.toggle(sw.dataset.uiClass, on);
      if (shell.ui) shell.ui[key] = on;
      // The menu's icon and the settings switch are the same choice: keep both in step.
      document.querySelectorAll<HTMLElement>(`[data-ui-switch="${key}"]`).forEach((b) => {
        b.setAttribute('aria-checked', String(on));
        const box = b.querySelector('input');
        if (box) box.checked = on;
      });
      query = `${key}=${on ? 1 : 0}`;
    }
    savePref(query);
  });
  // Settings → Accessibility: each switch applies at once (class on <html>) and saves in the background.
  document.addEventListener('change', (e) => {
    const box = e.target;
    if (!(box instanceof HTMLInputElement) || !box.dataset.uiSet) return;
    if (box.dataset.uiClass) html.classList.toggle(box.dataset.uiClass, box.checked);
    if (shell.ui) shell.ui[box.dataset.uiSet] = box.checked;
    savePref(`${box.dataset.uiSet}=${box.checked ? 1 : 0}`);
  });
  // Display menu: "Live updates", kept in this browser; lists that can update themselves follow it
  // (they listen for "zury:live" on document).
  {
    const on = (): boolean => load('zury.live') === '1';
    appear('[data-live-toggle]', (c) => { (c as HTMLInputElement).checked = on(); });
    document.addEventListener('change', (e) => {
      const c = closestTo<HTMLInputElement>(e, '[data-live-toggle]');
      if (!c) return;
      store('zury.live', c.checked ? '1' : '0');
      document.querySelectorAll<HTMLInputElement>('[data-live-toggle]').forEach((x) => { x.checked = c.checked; });
      document.dispatchEvent(new CustomEvent('zury:live'));
    });
  }

  // The viewer's time zone, kept up to date (travel, a changed clock): times on the site are shown in this zone.
  // (shell.ts sets it on a first visit, before the frame's data is asked for.)
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const had = (document.cookie.match(/(?:^|;\s*)zury_tz=([^;]*)/) || [])[1];
    if (tz && (had === undefined || decodeURIComponent(had) !== tz)) document.cookie = 'zury_tz=' + encodeURIComponent(tz) + '; path=/; max-age=31536000; samesite=lax';
  } catch { /* stays as it is */ }

  // Language switch: come back to exactly this view (the address as it is now) and to the same scroll spot,
  // so the change feels in place.
  {
    const KEY = 'zury.langScroll';
    const scroller = (): HTMLElement | null => document.querySelector('.z-review-card');
    // The choice is saved by the API first, then this same page is loaded once more in the new language.
    const go = async (code: string): Promise<void> => {
      const sc = scroller();
      try { sessionStorage.setItem(KEY, JSON.stringify({ url: location.pathname + location.search, y: window.scrollY, inner: sc ? sc.scrollTop : 0 })); } catch { /* no memory */ }
      await fetch(`/api/preferences/language/${encodeURIComponent(code)}`, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).catch(() => null);
      location.reload();
    };
    // The top bar's language list: picking one goes there the same way. Arrow keys on the closed list do
    // nothing (they would change the language at each press); they only move inside it when open.
    document.addEventListener('keydown', (e) => {
      const sel = closestTo(e, '[data-lang-select]');
      if (!sel || !/^(Arrow|Page|Home$|End$)/.test(e.key)) return;
      let open = false;
      try { open = sel.matches(':open'); } catch { /* older browsers */ }
      if (!open) e.preventDefault();
    }, true);
    document.addEventListener('change', (e) => {
      const sel = closestTo<HTMLSelectElement>(e, '[data-lang-select]');
      if (sel) void go(sel.value);
    });
    let saved: { url: string; y: number; inner: number } | null = null;
    try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); } catch { /* none */ }
    // Taken only by the page it was kept for (an address in between leaves it there).
    if (saved && saved.url === location.pathname + location.search) {
      try { sessionStorage.removeItem(KEY); } catch { /* none */ }
      const s = saved;
      if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
      // The page is drawn after its data comes: try again until it is tall enough (or a few seconds pass).
      const t0 = performance.now();
      const step = (): void => {
        const sc = scroller();
        if (sc && s.inner) sc.scrollTop = s.inner;
        window.scrollTo(0, s.y || 0);
        const there = Math.abs(window.scrollY - (s.y || 0)) < 2 && (!s.inner || (sc && Math.abs(sc.scrollTop - s.inner) < 2));
        if (!there && performance.now() - t0 < 4000) requestAnimationFrame(step);
      };
      step();
    }
  }

  // The one event search box: in the top bar on wide screens, at the top of the menu on narrow ones.
  appear('form.z-search[role="search"]', (form) => {
    const menu = document.getElementById('z-navbar');
    if (!menu || !form.parentNode) return;
    const home = { parent: form.parentNode, mark: form.nextSibling };
    const NARROW = window.matchMedia('(max-width: 991.98px)');
    const place = (): void => {
      if (!form.isConnected && !menu.contains(form)) return;
      if (NARROW.matches) { if (form.parentNode !== menu) { menu.prepend(form); form.classList.add('z-search-menu'); } }
      else if (form.parentNode !== home.parent) { home.parent.insertBefore(form, home.mark && home.mark.parentNode === home.parent ? home.mark : null); form.classList.remove('z-search-menu'); }
    };
    place();
    NARROW.addEventListener('change', place);
  });

  // Every dropdown sits against its own button: where the placement library's sums are off (a menu inside a small
  // positioned box, a fixed bar), the menu is nudged back so its edge lines up with the button's, and kept inside.
  document.addEventListener('shown.bs.dropdown', (e) => {
    const t = e.target as Element | null;
    const wrap = t && t.closest('.dropdown, .dropup, .dropstart, .dropend, .btn-group');
    const m = wrap && wrap.querySelector<HTMLElement>(':scope > .dropdown-menu.show');
    if (!t || !wrap || !m) return;
    m.style.translate = '';
    requestAnimationFrame(() => {
      const tr = t.getBoundingClientRect(); const mr = m.getBoundingClientRect();
      if (m.closest('.navbar, .z-nav') && !m.classList.contains('dropdown-menu-end')) return;
      const vw = document.documentElement.clientWidth; const vh = window.innerHeight;
      let dx = m.classList.contains('dropdown-menu-end') ? tr.right - mr.right : tr.left - mr.left;
      const left = mr.left + dx;
      if (left < 8) dx += 8 - left; else if (left + mr.width > vw - 8) dx -= left + mr.width - (vw - 8);
      const up = wrap.classList.contains('dropup') || mr.bottom <= tr.top + 2;
      let dy = up ? (tr.top - 4) - mr.bottom : (tr.bottom + 4) - mr.top;
      const top = mr.top + dy;
      if (top < 4) dy += 4 - top; else if (top + mr.height > vh - 4 && !up) dy -= Math.min(top + mr.height - (vh - 4), top - 4);
      if (Math.abs(dx) > 2 || Math.abs(dy) > 2) m.style.translate = Math.round(dx) + 'px ' + Math.round(dy) + 'px';
    });
  });
  document.addEventListener('hidden.bs.dropdown', (e) => {
    const w = (e.target as Element | null)?.closest('.dropdown, .dropup, .dropstart, .dropend, .btn-group');
    const m = w && w.querySelector<HTMLElement>(':scope > .dropdown-menu');
    if (m) m.style.translate = '';
  });

  // ---------------------------------------------------------------------------------------------------
  // Links that leave Zury get a small ↗ after their text (not buttons, images or icon-only links).
  {
    const markOne = (a: HTMLAnchorElement): void => {
      if (a.classList.contains('z-ext') || a.classList.contains('btn') || a.closest('.btn-group, .dropdown-menu, .z-ext-off')) return;
      let u: URL; try { u = new URL(a.href, location.href); } catch { return; }
      if (!/^https?:$/.test(u.protocol) || u.hostname === location.hostname) return;
      if (a.querySelector('img') || !(a.textContent || '').trim()) return;
      if (a.querySelector('.ti-external-link')) return;
      a.classList.add('z-ext');
      if (!a.title) a.title = u.hostname;
    };
    appear('a[href]', (a) => markOne(a as HTMLAnchorElement));
    // Vue may set a link's address or classes again on a redraw: marked again then.
    new MutationObserver((ms) => ms.forEach((m) => { const a = m.target as Element; if (a.nodeType === 1 && a.matches('a[href]')) markOne(a as HTMLAnchorElement); }))
      .observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['href', 'class'] });
  }

  // Side-scrolling rows (tab strips, the people's figures): a mouse can move them too, with the wheel or by
  // dragging. (The review window's figures row is reviewDom.ts's.)
  {
    const SEL = '.z-evhead-tabs, .z-lvl-nav, .z-subs-table.is-people tr.z-group-head .z-pgrid';
    const canSide = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 2;
    document.addEventListener('wheel', (e) => {
      const el = closestTo(e, SEL);
      if (!el || !canSide(el) || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
      const max = el.scrollWidth - el.clientWidth;
      const x = Math.abs(el.scrollLeft);
      if ((e.deltaY < 0 && x <= 0) || (e.deltaY > 0 && x >= max - 1)) return; // at the end: the page scrolls on
      e.preventDefault();
      el.scrollLeft += (getComputedStyle(el).direction === 'rtl' ? -1 : 1) * e.deltaY;
    }, { passive: false });
    let drag: { el: HTMLElement; x: number; left: number; moved: boolean } | null = null;
    document.addEventListener('pointerdown', (e) => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const el = closestTo(e, SEL);
      if (el && canSide(el)) drag = { el, x: e.clientX, left: el.scrollLeft, moved: false };
    });
    document.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dx = e.clientX - drag.x;
      if (!drag.moved && Math.abs(dx) < 5) return;
      drag.moved = true;
      drag.el.classList.add('is-dragging');
      drag.el.scrollLeft = drag.left - dx;
    });
    document.addEventListener('pointerup', () => {
      if (!drag) return;
      const d = drag; drag = null;
      d.el.classList.remove('is-dragging');
      // A drag is not a click on the tab under the mouse.
      if (!d.moved) return;
      const stop = (ev: Event): void => { ev.preventDefault(); ev.stopPropagation(); };
      document.addEventListener('click', stop, { capture: true, once: true });
      setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 0);
    });
    // Links in these rows are not dragged out as links.
    document.addEventListener('dragstart', (e) => { if (closestTo(e, SEL)) e.preventDefault(); });
  }

  // Copy buttons outside the review window (there, reviewDom.ts does it while it is open).
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-copy]');
    if (!b || !navigator.clipboard || document.querySelector('.z-review-root')) return;
    const v = b.dataset.copy || '';
    void navigator.clipboard.writeText(v.startsWith('/') ? location.origin + v : v).then(() => {
      const i = b.querySelector<HTMLElement>('i');
      b.classList.add('is-copied');
      if (i && !i.dataset.was) { i.dataset.was = i.className; i.className = 'ti ti-check' + (/\bme-1\b/.test(i.className) ? ' me-1' : ''); }
      setTimeout(() => { b.classList.remove('is-copied'); if (i && i.dataset.was) { i.className = i.dataset.was; delete i.dataset.was; } }, 1500);
    });
  });

  // Copy code for other sites: {origin} becomes this site's address.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-copy-abs]');
    if (!b) return;
    e.preventDefault();
    const txt = (b.dataset.copyAbs || '').split('{origin}').join(location.origin);
    // Fallback for browsers that refuse the clipboard API (no permission, or not a secure page).
    const legacy = (): boolean => {
      const ta = document.createElement('textarea');
      ta.value = txt; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      (b.closest('.dropdown-menu') || document.body).appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
      return ok;
    };
    const done = (ok: boolean): void => {
      const i = b.querySelector('i');
      b.classList.add(ok ? 'is-copied' : 'is-failed');
      if (i) i.className = ok ? 'ti ti-check' : 'ti ti-x';
      if (!ok) window.prompt('Copy:', txt);
      setTimeout(() => { b.classList.remove('is-copied', 'is-failed'); if (i) i.className = 'ti ti-copy'; }, 1600);
    };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(() => done(true), () => done(legacy()));
    else done(legacy());
  });

  // Copy a field's text: <button data-copy-from="#id">. The button says so for a moment.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-copy-from]');
    if (!b) return;
    const f = document.querySelector<HTMLInputElement>(b.dataset.copyFrom || '');
    if (!f) return;
    const done = (): void => { b.classList.add('btn-success'); setTimeout(() => b.classList.remove('btn-success'), 1200); };
    const legacy = (): void => { f.select(); document.execCommand('copy'); done(); };
    if (navigator.clipboard) navigator.clipboard.writeText(f.value || f.textContent || '').then(done, legacy);
    else legacy();
  });

  // A table copied (tab-separated, for a sheet) or saved as CSV: <button data-table-copy="#t">,
  // <button data-table-csv="#t" data-name="x.csv">. Visible rows only; cells without text are left out.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-table-copy], [data-table-csv]');
    if (!b) return;
    const table = document.querySelector<HTMLTableElement>(b.dataset.tableCopy || b.dataset.tableCsv || '');
    if (!table || !table.tHead || !table.tBodies[0]) return;
    const cols = [...table.tHead.rows[0].cells].map((c, i) => ({ i, name: ((c.textContent || '').trim() || c.querySelector<HTMLElement>('[title]')?.title || '').trim() })).filter((c) => c.name);
    const cell = (tr: HTMLTableRowElement, i: number): string => { const c = tr.cells[i]; return c ? (c.textContent || '').replace(/\s+/g, ' ').trim() : ''; };
    const rows = [cols.map((c) => c.name), ...[...table.tBodies[0].rows].filter((tr) => !tr.hidden).map((tr) => cols.map((c) => cell(tr, c.i)))];
    if (b.dataset.tableCopy) {
      const txt = rows.map((r) => r.join('\t')).join('\n');
      navigator.clipboard?.writeText(txt).then(() => { const i = b.querySelector('i'); if (i) { const was = i.className; i.className = 'ti ti-check me-1'; setTimeout(() => { i.className = was; }, 1500); } });
    } else {
      const q = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
      const blob = new Blob(['﻿' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = b.dataset.name || 'table.csv';
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    }
  });

  // ---------------------------------------------------------------------------------------------------
  // In-place editing: [data-inline] forms show their value with a pencil; the pencil turns them into fields,
  // Cancel puts the value back. One pattern for every such field.
  document.addEventListener('click', (e) => {
    const open = closestTo(e, '[data-inline-open]');
    const cancel = closestTo(e, '[data-inline-cancel]');
    const form = (open || cancel)?.closest<HTMLFormElement>('[data-inline]');
    if (!form) return;
    if (open) {
      form.classList.add('is-editing');
      form.querySelector<HTMLElement>('.z-inline-edit input, .z-inline-edit textarea, .z-inline-edit select')?.focus();
    } else {
      form.reset();
      form.classList.remove('is-editing');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const form = closestTo<HTMLFormElement>(e, '[data-inline].is-editing');
    if (form) { form.reset(); form.classList.remove('is-editing'); }
  });

  // Import page: Fountain or CampWiz shows its own fields.
  document.addEventListener('change', (e) => {
    const r = e.target;
    if (!(r instanceof HTMLInputElement || r instanceof HTMLSelectElement) || r.name !== 'source' || !r.closest('[data-import-form]')) return;
    const form = r.closest('form');
    if (!form) return;
    form.querySelectorAll<HTMLElement>('[data-only]').forEach((el) => { el.hidden = !(el.dataset.only || '').split(' ').includes(r.value); });
    form.querySelectorAll('.z-seg label').forEach((l) => l.classList.toggle('active', l.contains(r)));
  });
  // Import page: the source tabs, and a file loaded into the text box.
  document.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (!t || !t.matches) return;
    if (t.matches('[data-imp-tab]')) t.closest('.z-imp-tabs')?.querySelectorAll('.nav-link').forEach((l) => l.classList.toggle('active', l.contains(t)));
    if (t.matches('[data-imp-file]') && t.files && t.files[0]) {
      const box = document.getElementById(t.dataset.impFile || 'imp-text') as HTMLTextAreaElement | null;
      if (box) void t.files[0].text().then((txt) => { box.value = txt; box.focus(); });
    }
  });

  // New series: is the name free? Checked a moment after typing stops.
  {
    let timer = 0;
    document.addEventListener('input', (e) => {
      const input = e.target;
      const status = document.querySelector<HTMLElement>('[data-series-address-status]');
      if (!status || !(input instanceof HTMLInputElement) || input.id !== 'slug') return;
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        if (!input.value.trim()) { status.textContent = ''; return; }
        try {
          const r = await (await fetch('/api/address?kind=series&slug=' + encodeURIComponent(input.value.trim()))).json();
          status.className = 'small mt-1 ' + (r.free ? 'text-success' : 'text-danger');
          status.textContent = r.free ? zt('Free: {path}', { path: r.path }) : r.reason === 'form' ? zt('Use lowercase letters, numbers and hyphens.') : zt('Taken.');
        } catch { status.textContent = ''; }
      }, 350);
    });
  }

  // A select that opens another page when changed (data-nav: the address, the value appended).
  document.addEventListener('change', (e) => {
    const sel = e.target;
    if (sel instanceof HTMLSelectElement && sel.dataset.nav != null) location.search = sel.dataset.nav + encodeURIComponent(sel.value);
  });
  // A select whose options are addresses: choosing one goes there.
  document.addEventListener('change', (e) => {
    const s = e.target;
    if (s instanceof HTMLSelectElement && s.hasAttribute('data-nav-select') && s.value) location.href = s.value;
  });
  // Boxes that only make sense with another one ticked (data-needs-event needs [data-needed-by]).
  document.addEventListener('change', (e) => {
    const main = e.target;
    if (!(main instanceof HTMLInputElement) || !main.hasAttribute('data-needed-by')) return;
    document.querySelectorAll<HTMLInputElement>('[data-needs-event]').forEach((b) => { b.disabled = !main.checked; if (!main.checked) b.checked = false; });
    // The event list under it (copying an edition): shown only with it ticked, every event ticked again when it comes back.
    document.querySelectorAll<HTMLElement>('[data-pick-events]').forEach((box) => { box.hidden = !main.checked; if (main.checked) box.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((b) => { b.checked = true; }); });
  });

  // Fountain imports: while the import runs, how many of its articles are in.
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (!(form instanceof HTMLFormElement)) return;
    const code = form.querySelector<HTMLInputElement>('input[name="code"]');
    if (!code || !/fountain/.test(form.action)) return;
    const btn = form.querySelector<HTMLButtonElement>('button[type="submit"]');
    const out = document.createElement('div');
    out.className = 'small text-secondary mt-2';
    out.setAttribute('aria-live', 'polite');
    form.appendChild(out);
    if (btn) btn.disabled = true;
    const raw = code.value.trim();
    const key = (raw.match(/editathons\/([^/?#]+)/) || [null, raw])[1] || '';
    const tick = async (): Promise<void> => {
      try {
        const p = await (await fetch('/api/fountain-progress?code=' + encodeURIComponent(key))).json();
        out.textContent = p && p.total ? `${p.done} / ${p.total}` : '…';
      } catch { /* next time */ }
    };
    void tick();
    setInterval(() => void tick(), 1000);
  });

  // Title suggestions while typing (from the event's wikis), in our own list: <input data-suggest="host,host">.
  {
    const st = new WeakMap<HTMLInputElement, { timer: number; n: number; active: number; quiet: boolean }>();
    const of = (input: HTMLInputElement) => { let s = st.get(input); if (!s) { s = { timer: 0, n: 0, active: -1, quiet: false }; st.set(input, s); } return s; };
    const listOf = (input: HTMLInputElement): HTMLElement | null => input.parentElement && input.parentElement.querySelector<HTMLElement>('.z-suggest-list');
    const hide = (input: HTMLInputElement): void => { const list = listOf(input); if (list) list.hidden = true; of(input).active = -1; };
    const isSuggest = (t: EventTarget | null): t is HTMLInputElement => t instanceof HTMLInputElement && !!t.dataset.suggest;
    document.addEventListener('input', (e) => {
      const input = e.target;
      if (!isSuggest(input)) return;
      const list = listOf(input);
      if (!list) return;
      const s = of(input);
      // The pick itself, told to the page (v-model): no new search for it.
      if (s.quiet) { s.quiet = false; return; }
      const hosts = (input.dataset.suggest || '').split(','); const ns = input.dataset.suggestNs || '0';
      clearTimeout(s.timer);
      const q = input.value.trim();
      if (!q || /^https?:/i.test(q)) { hide(input); return; }
      s.timer = window.setTimeout(async () => {
        const my = ++s.n;
        const all = await Promise.all(hosts.map((h) => fetch(`https://${h}/w/api.php?action=query&list=prefixsearch&pssearch=${encodeURIComponent(q)}&psnamespace=${ns}&pslimit=8&format=json&origin=*`)
          .then((r) => r.json()).then((j) => ((j.query && j.query.prefixsearch) || []).map((p: { title: string }) => ({ title: p.title, host: h }))).catch(() => [] as { title: string; host: string }[])));
        if (my !== s.n) return;
        const items = all.flat().slice(0, 8);
        list.innerHTML = '';
        items.forEach((it) => {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'list-group-item list-group-item-action';
          b.textContent = it.title;
          if (hosts.length > 1) { const sm = document.createElement('small'); sm.className = 'text-secondary ms-2'; sm.textContent = it.host; b.append(sm); }
          b.addEventListener('mousedown', (ev) => {
            ev.preventDefault();
            input.value = hosts.length > 1 ? `https://${it.host}/wiki/${encodeURIComponent(it.title.replace(/ /g, '_'))}` : it.title;
            hide(input);
            s.quiet = true;
            input.dispatchEvent(new Event('input', { bubbles: true }));
          });
          list.append(b);
        });
        list.hidden = !items.length; s.active = -1;
      }, 200);
    });
    document.addEventListener('keydown', (e) => {
      const input = e.target;
      if (!isSuggest(input)) return;
      const list = listOf(input);
      if (!list) return;
      const s = of(input);
      const els = [...list.children] as HTMLElement[];
      if (list.hidden || !els.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); s.active = (s.active + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length; els.forEach((x, i) => x.classList.toggle('active', i === s.active)); }
      else if (e.key === 'Enter' && s.active >= 0) { e.preventDefault(); els[s.active].dispatchEvent(new MouseEvent('mousedown')); }
      else if (e.key === 'Escape') hide(input);
    });
    document.addEventListener('focusout', (e) => { const input = e.target; if (isSuggest(input)) setTimeout(() => hide(input), 100); });
  }

  // Sortable tables (table[data-sortable]): a click on a heading sorts by that column; again reverses.
  document.addEventListener('click', (e) => {
    const btn = closestTo(e, '[data-sort-col]');
    const th = btn && btn.closest('th');
    const table = th && th.closest<HTMLTableElement>('table[data-sortable]');
    if (!th || !table || !th.parentElement || !table.tBodies[0]) return;
    const col = [...th.parentElement.children].indexOf(th);
    const dir = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
    table.querySelectorAll('thead th').forEach((x) => x.setAttribute('aria-sort', 'none'));
    th.setAttribute('aria-sort', dir);
    const body = table.tBodies[0];
    const val = (tr: HTMLTableRowElement): string => { const c = tr.children[col] as HTMLElement | undefined; return c ? (c.dataset.v ?? (c.textContent || '').trim()) : ''; };
    const rows = [...body.rows];
    rows.sort((x, y) => {
      const a = val(x); const b = val(y);
      const na = Number(a); const nb = Number(b);
      const cmp = a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb) ? na - nb : String(a).localeCompare(String(b));
      return dir === 'ascending' ? cmp : -cmp;
    });
    body.append(...rows);
  });

  // Configuration checklist: a link opens that section's tab.
  document.addEventListener('click', (e) => {
    const a = closestTo(e, '[data-open-step]');
    if (!a) return;
    const link = document.querySelector<HTMLElement>('[data-step-link][href="#step-' + a.dataset.openStep + '"]');
    if (link) { e.preventDefault(); link.click(); }
  });

  // "Show more" on a list with hidden rows.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-show-more]');
    if (!b || !b.parentElement) return;
    b.parentElement.classList.add('is-open');
    b.remove();
  });

  // A button that opens a folded part: <button data-open-details="#id">.
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-open-details]');
    const d = b && document.querySelector<HTMLDetailsElement>(b.dataset.openDetails || '');
    if (!d) return;
    d.open = true;
    d.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });

  // Event settings: a preset fills a type's rule fields at once (nothing is saved until Save).
  // @lang: the chosen wiki's language name, in that language (from the wiki's code; nothing fixed per wiki).
  const presetValue = (v: string): string => {
    if (v !== '@lang') return v;
    const db = (document.querySelector<HTMLInputElement | HTMLSelectElement>('#primaryWiki') || ({} as HTMLInputElement)).value || '';
    const lang = wikiLang(db);
    try { return (lang && new Intl.DisplayNames([lang], { type: 'language' }).of(lang)) || ''; } catch { return ''; }
  };
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-preset]');
    if (!b) return;
    let values: Record<string, unknown>; try { values = JSON.parse(b.dataset.preset || ''); } catch { return; }
    const box: ParentNode = b.closest('fieldset') || document;
    for (const [name, v] of Object.entries(values)) {
      const el = box.querySelector<HTMLInputElement>('[name="' + name + '"]');
      if (!el) continue;
      if (el.type === 'checkbox') el.checked = !!v; else el.value = presetValue(String(v));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
  });

  // Event settings › Prizes: rows of place and prize, written into the hidden "place | prize" list.
  {
    const syncPrizes = (box: Element): void => {
      const out = document.getElementById('extras_prizes') as HTMLInputElement | null;
      if (!out) return;
      out.value = [...box.querySelectorAll('[data-prize-row]')].map((r) => {
        const p = (r.querySelector<HTMLInputElement>('[data-prize-place]')?.value || '').trim(); const x = (r.querySelector<HTMLInputElement>('[data-prize-text]')?.value || '').trim();
        return x ? (p ? p + ' | ' + x : x) : '';
      }).filter(Boolean).join('\n');
    };
    const renumber = (box: Element): void => box.querySelectorAll('[data-prize-n]').forEach((n, i) => { n.textContent = nf(i + 1); });
    document.addEventListener('input', (e) => { const box = closestTo(e, '[data-prize-rows]'); if (box) syncPrizes(box); });
    document.addEventListener('click', (e) => {
      const rm = closestTo(e, '[data-prize-remove]');
      const box = rm && rm.closest('[data-prize-rows]');
      if (rm && box) {
        const rows = box.querySelectorAll('[data-prize-row]');
        if (rows.length > 1) rm.closest('[data-prize-row]')?.remove(); else rows[0].querySelectorAll('input').forEach((i) => { i.value = ''; });
        renumber(box);
        syncPrizes(box);
        return;
      }
      if (!closestTo(e, '[data-prize-add]')) return;
      const list = document.querySelector('[data-prize-rows]');
      const rows = list && list.querySelectorAll('[data-prize-row]');
      if (!list || !rows || !rows.length) return;
      const copy = rows[rows.length - 1].cloneNode(true) as HTMLElement;
      copy.querySelectorAll('input').forEach((i) => { i.value = ''; });
      list.appendChild(copy);
      renumber(list);
      copy.querySelector('input')?.focus();
    });
  }

  // Choice cards: the picked card is marked (works without this too: the radio is inside).
  document.addEventListener('change', (e) => {
    const sw = closestTo<HTMLInputElement>(e, '[data-switch]');
    if (sw) {
      const h = sw.parentElement && sw.parentElement.querySelector<HTMLInputElement>('[data-switch-val]');
      if (h) { h.value = (sw.checked ? sw.dataset.on : sw.dataset.off) || ''; h.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    const r = closestTo(e, '.z-choice input[type=radio], .z-seg2 input[type=radio]');
    const box = r && r.closest('.z-choices, .z-seg2');
    if (!box) return;
    box.querySelectorAll('label').forEach((c) => c.classList.toggle('is-on', !!c.querySelector<HTMLInputElement>('input')?.checked));
  });

  // "Since last time": the came back / did not come back chips open their list of names (one at a time).
  document.addEventListener('click', (e) => {
    const tab = closestTo<HTMLButtonElement>(e, '[data-cmpx-tab]');
    const box = tab && tab.closest('.z-cmpx-people');
    if (!tab || tab.disabled || !box) return;
    const open = tab.getAttribute('aria-selected') !== 'true';
    box.querySelectorAll('[data-cmpx-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === tab && open)));
    box.querySelectorAll<HTMLElement>('[data-cmpx-list]').forEach((l) => { l.hidden = !(open && l.dataset.cmpxList === tab.dataset.cmpxTab); });
  });

  // Rounds page: each round's fields follow its marking type and how entries go on.
  document.addEventListener('change', (e) => {
    const row = closestTo(e, '.z-round-row');
    const t = e.target as HTMLInputElement;
    if (!row) return;
    if (t.name === 'method') { const r = row.querySelector<HTMLElement>('[data-round-range]'); if (r) r.hidden = t.value !== 'number'; }
    if (t.name === 'advance') row.querySelectorAll<HTMLElement>('[data-adv]').forEach((x) => { x.hidden = x.dataset.adv !== t.value; });
    if (t.name === 'remove') row.classList.toggle('is-removed', t.checked);
  });

  // Recognition designs: the chosen SVG file goes into the form as text; only the criteria that fit the
  // audience show.
  {
    const sync = (form: Element): void => {
      const aud = form.querySelector<HTMLSelectElement>('[data-recog-aud]');
      if (!aud) return;
      form.querySelectorAll<HTMLElement>('[data-recog-when]').forEach((el) => { el.hidden = !(el.dataset.recogWhen || '').split(',').includes(aud.value); });
    };
    appear('[data-recog-form]', sync);
    document.addEventListener('change', (e) => {
      const form = closestTo(e, '[data-recog-form]');
      const t = e.target as HTMLInputElement;
      if (!form) return;
      if (t.matches('[data-recog-aud]')) sync(form);
      if (t.matches('[data-recog-file]')) {
        const file = t.files && t.files[0];
        const box = form.querySelector<HTMLTextAreaElement>('[data-recog-svg]');
        if (!file || !box) return;
        if (file.size > 3 * 1024 * 1024) { t.value = ''; alert('3 MB'); return; }
        void file.text().then((s) => { box.value = s; });
      }
    });
  }
  appear('[data-cert-tool]', (f) => { void import('./certTool').then((m) => m.initCertTool(f as HTMLFormElement)); });

  // ---------------------------------------------------------------------------------------------------
  // Tabs that switch parts of one page without a reload: <a data-pane-link="x" href="#x"> shows [data-pane="x"].
  {
    const show = (key: string): boolean => {
      const panes = document.querySelectorAll<HTMLElement>('[data-pane]');
      if (!panes.length || ![...panes].some((p) => p.dataset.pane === key)) return false;
      panes.forEach((p) => { p.hidden = p.dataset.pane !== key; });
      document.querySelectorAll<HTMLElement>('[data-pane-link]').forEach((a) => {
        const bar = a.closest('.z-evhead-tabs, .z-seg, .z-lvl-nav, .z-config-tabs');
        const on = a.dataset.paneLink === key && bar;
        if (bar) { a.classList.toggle('active', Boolean(on)); a.closest('.step-item')?.classList.toggle('active', Boolean(on)); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
      });
      // Settings with side tabs: the tab open is kept for this page, so a save comes back to it.
      if (document.querySelector('.z-lvl-card')) try { sessionStorage.setItem('zPane:' + location.pathname, key); } catch { /* no storage */ }
      return true;
    };
    document.addEventListener('click', (e) => {
      const a = closestTo(e, '[data-pane-link]');
      if (!a || !show(a.dataset.paneLink || '')) return;
      e.preventDefault();
      history.replaceState(history.state, '', '#' + a.dataset.paneLink);
      if (!a.closest('.z-evhead-tabs')) document.querySelector('.z-evhead-tabs')?.scrollIntoView({ block: 'nearest' });
    });
    // The part named in the address (once the parts are there); series and edition settings open on their first part.
    const fromHash = (): void => {
      const k = location.hash.slice(1); if (k && show(k)) return;
      let kept: string | null = null; try { kept = sessionStorage.getItem('zPane:' + location.pathname); } catch { /* no storage */ }
      if (kept && document.querySelector('.z-lvl-card') && show(kept)) return;
      const first = document.querySelector<HTMLElement>('.z-lvl-nav [data-pane-link], .z-lvl-card .z-config-tabs [data-pane-link]'); if (first) show(first.dataset.paneLink || '');
    };
    // Parts drawn by a page come in many at once: looked at once they are all in.
    let soon = false;
    appear('[data-pane]', () => { if (soon) return; soon = true; setTimeout(() => { soon = false; fromHash(); }, 0); });
    // A box that must be filled, in a tab not open: that tab opens, so the browser can point at it.
    document.addEventListener('invalid', (e) => { const pane = closestTo(e, '[data-pane][hidden]'); if (pane) show(pane.dataset.pane || ''); }, true);
  }

  // Side tabs (event config, series/edition/organizer settings): at the end of each tab, buttons to the tab before
  // and the one after, named after them. (Not while creating: that has its own Back/Next.)
  const tabSteps = (card: HTMLElement): void => {
    const links = [...card.querySelectorAll<HTMLElement>('.z-config-tabs :is([data-step-link], [data-pane-link])')];
    const paneOf = (a: HTMLElement): HTMLElement | null => (a.dataset.paneLink ? card.querySelector(`[data-pane="${a.dataset.paneLink}"]`) : card.querySelector(a.getAttribute('href') || ''));
    const label = (a: HTMLElement): string => ((a.querySelector('.z-step-label') || a).textContent || '').trim();
    // A card with a save bar at its foot: the two arrows sit at its start, the save button at its end, on one
    // line; they follow the open tab.
    const foot = card.querySelector<HTMLElement>('[data-form-footer]');
    if (foot && !card.querySelector('[data-wizard-back]')) {
      if (card.dataset.tabSteps) return;
      const bar = document.createElement('div');
      bar.className = 'z-foot-steps';
      const mk = (dir: 'prev' | 'next'): HTMLButtonElement => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-icon btn-ghost-secondary z-tab-step is-' + dir;
        b.innerHTML = `<i class="ti ti-chevron-${dir === 'prev' ? 'left' : 'right'}"></i>`;
        b.addEventListener('click', () => { const to = links[Number(b.dataset.to)]; if (to) { to.click(); card.scrollIntoView({ block: 'start', behavior: 'smooth' }); } });
        return b;
      };
      const prev = mk('prev'); const next = mk('next');
      bar.append(prev, next);
      foot.prepend(bar);
      const update = (): void => {
        const i = links.findIndex((a) => a.classList.contains('active') || !!a.closest('.step-item.active') || a.getAttribute('aria-selected') === 'true');
        for (const [b, j] of [[prev, i - 1], [next, i + 1]] as [HTMLButtonElement, number][]) {
          const to = i >= 0 ? links[j] : undefined;
          b.disabled = !to;
          b.dataset.to = String(j);
          b.title = to ? label(to) : '';
          b.setAttribute('aria-label', b.title || '—');
        }
      };
      update();
      const watch = new MutationObserver(update);
      links.forEach((a) => { watch.observe(a, { attributes: true, attributeFilter: ['class', 'aria-selected'] }); const li = a.closest('.step-item'); if (li) watch.observe(li, { attributes: true, attributeFilter: ['class'] }); });
      card.dataset.tabSteps = '1';
      return;
    }
    links.forEach((a, i) => {
      const pane = paneOf(a);
      if (!pane || pane.querySelector(':scope > .z-tab-steps')) return;
      const go = (to: HTMLElement | undefined, dir: 'prev' | 'next'): HTMLButtonElement | null => {
        if (!to) return null;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost-secondary z-tab-step is-' + dir;
        b.innerHTML = dir === 'prev' ? '<i class="ti ti-chevron-left"></i><span></span>' : '<span></span><i class="ti ti-chevron-right"></i>';
        b.querySelector('span')!.textContent = label(to);
        b.addEventListener('click', () => { to.click(); card.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
        return b;
      };
      const bar = document.createElement('div');
      bar.className = 'z-tab-steps';
      const p = go(links[i - 1], 'prev'); const n = go(links[i + 1], 'next');
      if (p) bar.append(p); if (n) bar.append(n);
      if (bar.children.length) pane.append(bar);
    });
    card.dataset.tabSteps = '1';
  };
  appear('.card.z-side-tabs:is([data-wizard="tabs"], .z-lvl-card)', tabSteps, true);
  document.addEventListener(REFRESHED, () => document.querySelectorAll<HTMLElement>('.card.z-side-tabs:is([data-wizard="tabs"], .z-lvl-card)').forEach(tabSteps));

  // Filter buttons over a list: <nav data-chip-filter="#x tbody"><button data-chip="k"> show the rows whose
  // data-chips include k ("all" shows every row).
  document.addEventListener('click', (e) => {
    const b = closestTo(e, '[data-chip-filter] [data-chip]');
    const bar = b && b.closest<HTMLElement>('[data-chip-filter]');
    if (!b || !bar) return;
    bar.querySelectorAll('[data-chip]').forEach((x) => x.classList.toggle('is-on', x === b));
    const k = b.dataset.chip || '';
    document.querySelectorAll<HTMLElement>(bar.dataset.chipFilter + ' > [data-chips]').forEach((row) => {
      row.hidden = k !== 'all' && !(row.dataset.chips || '').split(' ').includes(k);
      if (row.hidden) row.querySelectorAll<HTMLInputElement>('input[type="checkbox"]:checked').forEach((c) => { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });
    });
  });

  // Long lists: [data-clip="8"] shows its first 8 (visible) items and a "Show N more" button under it
  // ([data-clip-label] with {n}); the button opens the rest in place. A chip filter re-counts.
  {
    const btns = new WeakMap<HTMLElement, HTMLButtonElement>();
    const clip = (box: HTMLElement): void => {
      const n = Number(box.dataset.clip) || 8;
      const kids = [...box.children] as HTMLElement[];
      kids.forEach((x) => x.classList.remove('is-clipped'));
      const shown = kids.filter((x) => !x.hidden);
      const more = box.classList.contains('is-open') ? 0 : shown.length - n;
      if (more > 0) shown.slice(n).forEach((x) => x.classList.add('is-clipped'));
      let btn = btns.get(box);
      if (more > 0 && !btn) {
        btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'z-clip-more';
        btn.addEventListener('click', () => { box.classList.add('is-open'); clip(box); });
        (box.closest('.table-responsive') || box.closest('table') || box).after(btn);
        btns.set(box, btn);
      }
      if (btn) { btn.hidden = more <= 0; btn.innerHTML = '<i class="ti ti-chevron-down"></i>' + esc((box.dataset.clipLabel || '+{n}').replace('{n}', nf(more))); }
    };
    const all = (): void => document.querySelectorAll<HTMLElement>('[data-clip]').forEach(clip);
    appear('[data-clip]', clip, true);
    document.addEventListener(REFRESHED, all);
    document.addEventListener('click', (e) => { if (closestTo(e, '[data-chip-filter] [data-chip]')) setTimeout(all); });
  }

  // Filter pills keep one width: the width the pill has with its first ("All …") choice. A longer choice fades out
  // before the arrow (the pill draws it) and shows whole on hover; the row never jumps.
  {
    const lock = (s: HTMLSelectElement): void => {
      const pill = s.parentElement;
      if (!pill || pill.dataset.w0) return;
      // Measured as it looks unchosen (first choice, not bold), so every state has the same width.
      const i = s.selectedIndex;
      const on = pill.classList.contains('is-on');
      pill.classList.remove('is-on');
      s.selectedIndex = 0;
      const w = pill.getBoundingClientRect().width;
      s.selectedIndex = i;
      if (on) pill.classList.add('is-on');
      if (!w) return;
      pill.dataset.w0 = String(Math.ceil(w));
      pill.style.width = pill.dataset.w0 + 'px';
      pill.classList.add('is-locked');
    };
    const tip = (s: HTMLSelectElement): void => { const o = s.selectedOptions[0]; s.title = o && s.selectedIndex > 0 ? o.text : ''; };
    // Measured once the page's fonts are in (Bangla measured in a fallback font comes out too narrow).
    appear('.z-pill > select, .z-ttf > select', (s) => { void (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => { lock(s as HTMLSelectElement); tip(s as HTMLSelectElement); }); });
    document.addEventListener('change', (e) => { const s = e.target; if (s instanceof HTMLSelectElement && s.matches('.z-pill > select, .z-ttf > select')) tip(s); });
  }

  // ---------------------------------------------------------------------------------------------------
  // Big figures count up once when they come into view (skipped for people who prefer less motion).
  if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    const fmt = (n: number, el: Element): string => Math.round(n).toLocaleString(/[০-৯]/.test(el.textContent || '') ? 'bn-BD' : 'en-US');
    const io = new IntersectionObserver((entries) => {
      entries.forEach((en) => {
        if (!en.isIntersecting) return;
        io.unobserve(en.target);
        const el = en.target as HTMLElement; const end = Number(el.dataset.count) || 0; const final = el.textContent;
        if (end < 10) return;
        const t0 = performance.now();
        const step = (now: number): void => { const p = Math.min(1, (now - t0) / 900); el.textContent = fmt(end * (1 - Math.pow(1 - p, 3)), el); if (p < 1) requestAnimationFrame(step); else el.textContent = final; };
        el.textContent = fmt(0, el);
        requestAnimationFrame(step);
      });
    }, { threshold: 0.4 });
    appear('[data-count]', (el) => io.observe(el));
  }

  // Sections rise in as they come into view.
  {
    const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io!.unobserve(en.target); } }), { threshold: 0.12 }) : null;
    appear('.z-reveal', (el) => { if (io) io.observe(el); else el.classList.add('is-in'); });
  }

  // Dashboard: deadlines count down (each minute); under a day turns red.
  {
    let timer = 0;
    const put = (tpl: string | undefined, n: number): string => (tpl || '{n}').replace('{n}', nf(n));
    const tick = (): void => {
      const els = document.querySelectorAll<HTMLElement>('[data-countdown]');
      if (!els.length) { clearInterval(timer); timer = 0; return; }
      els.forEach((el) => {
        const ms = new Date(el.dataset.countdown || '').getTime() - Date.now();
        if (!(ms > 0)) { el.textContent = '—'; return; }
        const d = Math.floor(ms / 86400000); const h = Math.floor((ms % 86400000) / 3600000); const m = Math.floor((ms % 3600000) / 60000);
        el.textContent = d ? put(el.dataset.d, d) + ' ' + put(el.dataset.h, h) : h ? put(el.dataset.h, h) + ' ' + put(el.dataset.m, m) : put(el.dataset.m, m);
        el.classList.toggle('is-soon', ms < 86400000);
      });
    };
    appear('[data-countdown]', () => { tick(); if (!timer) timer = window.setInterval(tick, 60000); });
  }

  // Dashboard: "Ready to submit" asks each running event for one's articles not yet submitted there.
  appear('[data-ready]', (box) => {
    let total = 0; let left = 0;
    box.querySelectorAll<HTMLElement>('[data-ready-src]').forEach((ev) => {
      left++;
      fetch(ev.dataset.readySrc || '', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
        .then((r) => (r.ok ? r.json() : { items: [] }))
        .catch(() => ({ items: [] }))
        .then((j: { items?: { title: string; created?: string; kind?: string }[] }) => {
          const items = j.items || [];
          total += items.length;
          const n = ev.querySelector('[data-ready-n]'); if (n) n.textContent = items.length ? nf(items.length) : box.dataset.none || '';
          const list = ev.querySelector('[data-ready-list]');
          if (list) list.innerHTML = items.slice(0, 5).map((x) => '<div class="z-ready-row"><i class="ti ti-' + (x.kind === 'improved' ? 'trending-up text-green' : 'file-plus text-primary') + '"></i><span>' + esc(x.title) + '</span><small>' + esc((x.created || '').slice(0, 10)) + '</small><a class="btn btn-sm btn-primary" href="' + esc(ev.dataset.readyPath) + '/submit?entry=' + encodeURIComponent(x.title) + '">' + esc(box.dataset.submit) + '</a></div>').join('')
            + (items.length > 5 ? '<a class="z-ready-more" href="' + esc(ev.dataset.readyPath) + '/submit">+' + nf(items.length - 5) + '</a>' : '');
          if (--left === 0 && total) { const c = box.querySelector<HTMLElement>('[data-ready-count]'); if (c) { c.textContent = nf(total); c.hidden = false; } }
        });
    });
  });

  // Dashboard: "Worth improving" asks for quick checks on one's accepted articles (shown only if something is found).
  {
    type Hints = { items?: { url: string; title: string; edit: string; issues: string[] }[] };
    let got: Hints | null = null; // read once; a redraw of the page puts the same list back
    const show = (box: HTMLElement, j: Hints): void => {
      const L = JSON.parse(box.dataset.labels || '{}') as Record<string, string>;
      if (!j.items || !j.items.length) return;
      const list = box.querySelector('[data-hints-list]');
      if (!list) return;
      list.innerHTML = j.items.map((x) => '<div class="list-group-item z-hint-row"><span class="min-w-0 flex-fill"><a class="d-block text-truncate fw-medium" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a><span class="z-hint-tags">'
        + x.issues.map((i) => '<span>' + esc(i.startsWith('lint:') ? (L.lint || '').replace('{n}', nf(Number(i.slice(5)))) : L[i]) + '</span>').join('') + '</span></span>'
        + '<a class="btn btn-sm btn-ghost-primary" href="' + esc(x.edit) + '" target="_blank" rel="noopener" title="' + esc(L.edit) + '"><i class="ti ti-pencil"></i></a></div>').join('');
      box.hidden = false;
    };
    const run = (box: HTMLElement): void => {
      if (got) return show(box, got);
      fetch(box.dataset.hints || '', { headers: { Accept: 'application/json' }, credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { items: [] })).then((j: Hints) => { got = j; show(box, j); }).catch(() => {});
    };
    appear('[data-hints]', run);
    document.addEventListener(REFRESHED, () => { const box = document.querySelector<HTMLElement>('[data-hints]'); if (box) run(box); });
  }

  // Review target: a personal daily goal, kept in this browser only (click to change).
  appear('[data-goal]', (el) => {
    const KEY = 'zury.reviewGoal';
    const read = (): number => parseInt(load(KEY) || '', 10) || 0;
    const show = (): void => {
      const g = read();
      const today = Number(el.dataset.today) || 0;
      const of = el.querySelector('[data-goal-of]'); if (of) of.textContent = g ? g.toLocaleString(html.lang || undefined) : '—';
      el.classList.toggle('is-met', !!g && today >= g);
    };
    const ask = (): void => {
      const v = window.prompt(el.dataset.ask || '', String(read() || 20));
      if (v === null) return;
      store(KEY, String(Math.max(0, Math.min(1000, parseInt(v, 10) || 0))));
      show();
    };
    el.addEventListener('click', ask);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ask(); } });
    show();
  });

  // Settings: the section menu follows the scroll.
  if ('IntersectionObserver' in window) {
    const on = (id: string): void => document.querySelectorAll('[data-set-link]').forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === '#' + id));
    const io = new IntersectionObserver((es) => { es.filter((en) => en.isIntersecting).forEach((en) => on(en.target.id)); }, { rootMargin: '-30% 0px -60% 0px' });
    appear('[data-set-link]', (a) => { let s: Element | null = null; try { s = document.querySelector(a.getAttribute('href') || ''); } catch { s = null; } if (s) io.observe(s); });
  }

  // Results: how many places each person moved since you last looked (↑ green, ↓ red, • new). The ranking is kept
  // on this device per event; the arrows stay until the ranking changes again.
  appear('[data-rank-key]', (table) => {
    if (table.dataset.rankDone) return;
    table.dataset.rankDone = '1';
    const cells = [...table.querySelectorAll<HTMLElement>('[data-rank-user]')];
    if (!cells.length) return;
    const key = 'zury.rank.' + table.dataset.rankKey;
    const now: Record<string, number> = Object.fromEntries(cells.map((c) => [c.dataset.rankUser || '', Number(c.dataset.rank)]));
    let kept: { base: Record<string, number> | null; now: Record<string, number> } | null = null;
    try { kept = JSON.parse(load(key) || 'null'); } catch { kept = null; }
    const same = (a: Record<string, number> | undefined, b: Record<string, number>): boolean => !!a && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
    // The ranking to compare with: the one before the last change.
    let base: Record<string, number> | null = null;
    if (kept && same(kept.now, now)) base = kept.base;
    else if (kept && kept.now) base = kept.now;
    store(key, JSON.stringify({ base, now }));
    if (!base) return;
    cells.forEach((c) => {
      const was = base![c.dataset.rankUser || ''];
      const moved = was == null ? null : was - now[c.dataset.rankUser || ''];
      if (moved === 0) return;
      const m = document.createElement('span');
      m.className = 'z-rank-mv ' + (moved == null ? 'is-new' : moved > 0 ? 'is-up' : 'is-down');
      m.title = moved == null ? zt('New since your last look') : zt(moved > 0 ? 'Up {n} since your last look' : 'Down {n} since your last look', { n: Math.abs(moved) });
      m.setAttribute('aria-label', m.title);
      m.innerHTML = moved == null ? '<i class="ti ti-point-filled"></i>' : `<i class="ti ti-arrow-${moved > 0 ? 'up' : 'down'}"></i>${nf(Math.abs(moved))}`;
      c.append(m);
    });
  });

  // Photos by participant: each person's row scrolls sideways; the arrow shows while more is hidden.
  {
    const fit = (row: HTMLElement): void => { const go = row.parentElement && row.parentElement.querySelector<HTMLElement>('[data-pstrip-go]'); if (go) go.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4; };
    document.addEventListener('scroll', (e) => { const t = e.target; if (t instanceof HTMLElement && t.matches('[data-pstrip]')) fit(t); }, true);
    document.addEventListener('click', (e) => {
      const go = closestTo(e, '[data-pstrip-go]');
      const row = go && go.parentElement && go.parentElement.querySelector<HTMLElement>('[data-pstrip]');
      if (row) row.scrollBy({ left: row.clientWidth * 0.8, behavior: 'smooth' });
    });
    window.addEventListener('resize', () => document.querySelectorAll<HTMLElement>('[data-pstrip]').forEach(fit));
    appear('[data-pstrip]', (row) => { fit(row); requestAnimationFrame(() => fit(row)); });
  }

  appear('[data-map]', (el) => { void import('./photoMap').then((m) => m.initPhotoMap(el as HTMLElement)); });

  // A reviewer's note: the speech icon by their name. Pointing at it shows the note in a small card by the icon
  // (below, or above when there's no room); a click or tap keeps it open until a click elsewhere, Esc, or the icon
  // again. The card sits on the page, so a scrolling table can't clip it, and follows the icon as things scroll.
  {
    let tip: HTMLDivElement | null = null; let btn: HTMLElement | null = null; let pinned = false; let timer = 0;
    const close = (): void => { if (tip) tip.remove(); if (btn) { btn.classList.remove('is-on'); btn.setAttribute('aria-expanded', 'false'); } tip = null; btn = null; pinned = false; };
    const place = (): void => {
      if (!tip || !btn) return;
      if (!btn.isConnected) return close();
      const r = btn.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const w = tip.offsetWidth; const h = tip.offsetHeight;
      const cx = r.left + r.width / 2;
      const left = Math.max(12, Math.min(cx - 22, vw - w - 12));
      const up = r.bottom + 10 + h > window.innerHeight && r.top - 10 - h > 0;
      tip.classList.toggle('is-up', up);
      tip.style.left = left + 'px';
      tip.style.top = (up ? r.top - 10 - h : r.bottom + 10) + 'px';
      tip.style.setProperty('--ax', Math.max(12, Math.min(cx - left, w - 12)) + 'px');
    };
    const open = (b: HTMLElement): void => {
      if (btn === b) return;
      close();
      const src = document.getElementById(b.dataset.noteOpen || '');
      if (!src) return;
      tip = document.createElement('div');
      tip.className = 'z-tip';
      tip.setAttribute('role', 'tooltip');
      tip.innerHTML = src.innerHTML;
      document.body.append(tip);
      btn = b;
      b.classList.add('is-on');
      b.setAttribute('aria-expanded', 'true');
      place();
    };
    document.addEventListener('click', (e) => {
      const b = closestTo(e, '[data-note-open]');
      if (b) {
        e.preventDefault();
        if (btn === b && pinned) return close();
        open(b); pinned = true;
        return;
      }
      if (tip && !tip.contains(e.target as Node)) close();
    });
    const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
    document.addEventListener('mouseover', (e) => {
      if (!fine.matches || pinned) return;
      const b = closestTo(e, '[data-note-open]');
      const inTip = tip && tip.contains(e.target as Node);
      clearTimeout(timer);
      if (b) timer = window.setTimeout(() => open(b), 120);
      else if (tip && !inTip) timer = window.setTimeout(close, 150);
    });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tip) { const b = btn; close(); b?.focus(); } });
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, { capture: true, passive: true });
    document.addEventListener(REFRESHED, () => {
      if (!btn || btn.isConnected) return place();
      const again = document.querySelector<HTMLElement>('[data-note-open="' + btn.dataset.noteOpen + '"]');
      const keep = pinned;
      close();
      if (again && keep) { open(again); pinned = true; }
    });
  }

  // Tables on a phone: each row a small card, like the events list: the first cell as its title, the others as
  // "label value" (labels from the header). Tables with form fields, and grids, stay tables. Run again when rows
  // are added.
  {
    const skip = '.z-ev-table, .z-perm, .z-ss-matrix, .z-reach-grid, .z-subs-table, .z-no-stack';
    appear('table.card-table, table.z-an-table', (tb) => {
      if (tb.matches(skip) || tb.querySelector('input, select, textarea, form')) return;
      const heads = [...tb.querySelectorAll<HTMLElement>('thead th')];
      if (heads.length < 3) return;
      const label = (th: HTMLElement): string => ((th.textContent || '').trim() || th.getAttribute('title') || th.querySelector<HTMLElement>('[title]')?.title || '');
      tb.querySelectorAll('tbody tr').forEach((tr) => {
        // A heading with data-ic shows as that icon instead of its words; "-" (a badge that says enough): nothing.
        [...tr.children].forEach((td, i) => {
          if (!i || !heads[i] || td.querySelector(':scope > .z-rt-ic')) return;
          const ic = heads[i].dataset.ic;
          if (!ic) { td.setAttribute('data-label', label(heads[i])); return; }
          if (ic === '-') return;
          const el = document.createElement('i');
          el.className = 'ti ti-' + ic + ' z-rt-ic'; el.title = label(heads[i]); el.setAttribute('aria-label', el.title);
          td.prepend(el);
        });
      });
      tb.classList.add('z-rtable');
    }, true);
  }

  // A new event's "Day starts" choice: the organizer's own zone, from this device.
  appear('select[data-tz-auto]', (s) => {
    const sel = s as HTMLSelectElement;
    let zone = '';
    try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* none */ }
    const off = String(-new Date().getTimezoneOffset());
    const opt = [...sel.options].find((o) => o.value === zone) || [...sel.options].find((o) => o.dataset.off === off);
    if (!opt) return;
    if (zone && opt.value !== zone) opt.value = zone;
    sel.value = opt.value;
    sel.removeAttribute('data-tz-auto');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  });
  // Under the time zone: when the event's day starts, in UTC (from the chosen option).
  const dayStart = (): void => {
    document.querySelectorAll('[data-day-start]').forEach((out) => {
      const sel = out.closest('.z-set-control')?.querySelector<HTMLSelectElement>('select[name="timezone"]');
      const opt = sel && sel.selectedOptions[0];
      out.textContent = (opt && opt.dataset.start) || '';
    });
  };
  appear('[data-day-start]', dayStart);
  document.addEventListener('change', (e) => { const t = e.target; if (t instanceof HTMLSelectElement && t.matches('select[name="timezone"]')) dayStart(); });

  installPeople();
  // The date picker's code comes the first time a page has a date field (most pages have none).
  let dates = false;
  appear('input[type="date"], input[type="datetime-local"]', () => { if (dates) return; dates = true; void import('./datePicker').then((m) => m.installDatePicker()); });
}
