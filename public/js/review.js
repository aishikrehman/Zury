// Review window: buttons set the decision; keys A (accept), R (reject), S (skip), 1–9 (values of
// the first mark) and Ctrl+Enter (save). Saving and moving to another entry happen in place.
(function () {
  if (!document.querySelector('[data-review-form]')) return;
  const formNow = () => document.querySelector('[data-review-form]');

  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-decide]');
    if (!btn) return;
    const form = btn.closest('form');
    if (btn.dataset.decide === 'reject') {
      const box = form && form.querySelector('#comment');
      if (box && !box.value.trim()) { e.preventDefault(); const d = box.closest('details'); if (d) d.open = true; const target = box; if (window.innerWidth < 768) document.documentElement.classList.add('z-note-open'); else target.scrollIntoView({ block: 'center' }); target.classList.add('is-invalid'); setTimeout(() => target.focus(), 250); return; }
    }
    const field = form && form.querySelector('[data-decision]');
    if (field) field.value = btn.dataset.decide;
  }, true);

  document.addEventListener('click', (e) => {
    const r = e.target.closest && e.target.closest('[data-reason]');
    if (!r) return;
    const box = document.getElementById('comment');
    if (!box) return;
    const now = box.value.trim(), add = r.dataset.reason;
    if (!now.split(/;s*/).includes(add)) box.value = now ? `${now}; ${add}` : add;
    box.classList.remove('is-invalid');
    box.focus();
  });

  // Swap in another entry (after saving, skipping or picking one) without a page change.
  // Only the latest move counts: a quicker click drops the one still on its way (never two entries at once).
  let swapSeq = 0;
  // Fetched early. When the pointer rests on a link to another entry, its article starts loading (no
  // lock: only the article). When it is pressed, its page too (opening it holds the entry, as a click
  // would a moment later). Kept 30 seconds; a decision clears them.
  const early = new Map();
  const keyOf = (href) => { try { const u = new URL(href, location.href); return u.pathname === location.pathname ? u.pathname + u.search : null; } catch { return null; } };
  function fetchEarly(href, page) {
    const key = keyOf(href);
    if (!key) return;
    const hit = early.get(key);
    if (page && !(hit && Date.now() - hit.at < 30000)) {
    const p = fetch(key, { headers: { 'X-Requested-With': 'fetch' } }).then((r) => r.text().then((t) => ({ url: r.url, text: () => Promise.resolve(t) })));
    p.catch(() => early.delete(key));
    early.set(key, { at: Date.now(), p });
    }
    // The article too (its own address), into the browser's cache.
    const id = new URL(key, location.href).searchParams.get('entry');
    if (id && !document.querySelector(`link[data-early="${id}"]`)) {
      const l = document.createElement('link');
      l.rel = 'prefetch'; l.as = 'document'; l.dataset.early = id;
      l.href = location.pathname.replace(/\/review.*$/, '') + '/review/' + id + '/preview';
      document.head.appendChild(l);
    }
  }
  window.zuryFetchEarly = fetchEarly;
  let hoverT = null;
  document.addEventListener('pointerover', (e) => {
    const a = e.target.closest && e.target.closest('.z-review-card a[href], [data-qrow]');
    if (!a) return;
    clearTimeout(hoverT);
    hoverT = setTimeout(() => fetchEarly(a.href), 60);
  });
  document.addEventListener('pointerdown', (e) => { const a = e.target.closest && e.target.closest('.z-review-card a[href], [data-qrow]'); if (a) fetchEarly(a.href, true); }, true);
  async function swapTo(url, response) {
    const my = ++swapSeq;
    if (!response) { const k = keyOf(url); const hit = k && early.get(k); if (hit && Date.now() - hit.at < 30000) response = await hit.p.catch(() => null); }
    document.querySelectorAll('.z-review-card[data-swap-next]').forEach((n) => n.remove());
    const card = document.querySelector('.z-review-card:not([data-swap-next])');
    if (!card) { location.href = url; return; }
    card.classList.add('z-swapping');
    try {
      const res = response || (await fetch(url, { headers: { 'X-Requested-With': 'fetch' } }));
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      if (my !== swapSeq) return;
      const fresh = doc.querySelector('.z-review-card');
      if (!fresh) { location.href = res.url || url; return; }
      // The new entry is built out of sight next to the old one and shown only once its article has
      // loaded, so the page never flashes white. (It isn't moved afterwards: moving reloads a frame.)
      const next = document.importNode(fresh, true);
      next.className = card.className.replace(/\bz-swapping\b/g, '').trim();
      const hide = { position: 'fixed', left: '-20000px', top: '0', width: card.clientWidth + 'px', height: '100vh', visibility: 'hidden', 'pointer-events': 'none' };
      Object.entries(hide).forEach(([k, v]) => next.style.setProperty(k, v, 'important'));
      next.setAttribute('data-swap-next', '');
      card.after(next);
      const frame = next.querySelector('.z-review-frame iframe');
      // Shown as soon as the article's text is there (not after every picture has loaded).
      if (frame) {
        await new Promise((ok) => {
          let done = false; const end = () => { if (!done) { done = true; ok(); } };
          frame.addEventListener('load', end, { once: true });
          const t0 = Date.now();
          (function poll() {
            let d = null; try { d = frame.contentDocument; } catch (e) { d = null; }
            if (d && d.URL !== 'about:blank' && d.readyState !== 'loading' && d.body && d.body.childElementCount && [...d.querySelectorAll('link[rel=stylesheet]')].every((l) => l.sheet)) return end();
            if (Date.now() - t0 > 1200) return end();
            setTimeout(poll, 25);
          })();
        });
        if (my !== swapSeq) { next.remove(); return; }
        growPreview(frame);
        frame.addEventListener('load', () => growPreview(frame), { once: true });
      }
      if (my !== swapSeq || !next.isConnected) { next.remove(); return; }
      next.removeAttribute('data-swap-next');
      Object.keys(hide).forEach((k) => next.style.removeProperty(k));
      if (!next.getAttribute('style')) next.removeAttribute('style');
      // The queue list: the new one, at the same scroll, with the search kept.
      const oldList = card.querySelector('[data-qside-list]');
      const top = oldList ? oldList.scrollTop : 0;
      const oldFind = card.querySelector('[data-qfind]');
      const q = oldFind ? oldFind.value : '';
      card.remove();
      const list = next.querySelector('[data-qside-list]');
      if (list) list.scrollTop = top;
      const f2 = next.querySelector('[data-qfind]');
      if (f2 && q) { f2.value = q; f2.dispatchEvent(new Event('input', { bubbles: true })); }
      const cur = list && list.querySelector('.is-current');
      if (cur && list) { const r = cur.offsetTop - list.offsetTop; if (r < list.scrollTop || r > list.scrollTop + list.clientHeight - cur.offsetHeight) list.scrollTop = r - list.clientHeight / 3; }
      // The Undo toast lives outside the card: bring the new one along.
      document.querySelectorAll('[data-undo]').forEach((u) => u.remove());
      const undo = doc.querySelector('[data-undo]');
      if (undo) document.body.appendChild(undo);
      history.replaceState(null, '', res.url || url);
      document.dispatchEvent(new CustomEvent('zury:review-swapped'));
    } catch { location.href = url; }
    card.classList.remove('z-swapping');
  }
  window.zuryReviewSwap = swapTo;

  document.addEventListener('submit', async (e) => {
    const form = e.target;
    if (form.id === 'review-filters') { e.preventDefault(); window.zuryFilterList && window.zuryFilterList(); return; }
    if (form.method.toLowerCase() === 'get' && form.closest('.z-review-card')) {
      e.preventDefault();
      // Only the filters actually set go in the address; on phones the filters page closes once applied.
      const q = new URLSearchParams([...new FormData(form)].filter(([, v]) => v !== ''));
      if (form.id === 'review-filters' && window.innerWidth < 768) document.documentElement.classList.add('z-filters-applied');
      // The entry open stays; only the list follows the filters (even when nothing matches).
      const here = form.closest('.z-review-card').dataset.entry;
      if (form.id === 'review-filters' && here) q.set('entry', here);
      swapTo(location.pathname + (q.toString() ? '?' + q : ''));
      return;
    }
    if (!form.matches('[data-review-form]')) return;
    e.preventDefault();
    const body = new URLSearchParams(new FormData(form));
    if (e.submitter && e.submitter.name) body.set(e.submitter.name, e.submitter.value);
    const target = (e.submitter && e.submitter.getAttribute('formaction')) || form.action;
    early.clear();
    const res = await fetch(target, { method: 'POST', body, headers: { 'X-Requested-With': 'fetch' } }).catch(() => null);
    if (!res) { form.submit(); return; }
    swapTo(res.url, res);
  });

  // Links to other entries inside the review card (skip, previous, next): in place.
  document.addEventListener('click', (e) => {
    const link = e.target.closest && e.target.closest('.z-review-card a[href]');
    if (!link || link.target || e.ctrlKey || e.metaKey) return;
    const u = new URL(link.href, location.href);
    if (u.pathname !== location.pathname) return;
    e.preventDefault();
    swapTo(u.href);
  });

  document.addEventListener('keydown', (e) => {
    const form = formNow();
    if (!form) return;
    const decision = form.querySelector('[data-decision]');
    const inField = e.target instanceof Element && e.target.closest('input[type="text"], textarea, select, [contenteditable]');
    if (inField) {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && decision && decision.value) form.requestSubmit();
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // A held key acts once (a leaned-on A must not accept a dozen entries); only the arrows repeat.
    if (e.repeat && !e.key.startsWith('Arrow')) { e.preventDefault(); return; }
    const key = e.key.toLowerCase();
    if (key === 'a' || key === 'r') {
      e.preventDefault();
      try { const id = (form.action.match(/review\/(\d+)/) || [])[1]; if (id) sessionStorage.setItem('zReviewLast', id); } catch { /* private window */ }
      const btn = form.querySelector(`[data-decide="${key === 'a' ? 'accept' : 'reject'}"]`);
      if (btn) btn.click();
    } else if (key === 's' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const skip = document.querySelector('[data-review-skip]');
      if (skip) swapTo(skip.href);
    } else if (key === 'u' && document.querySelector('[data-undo]')) {
      e.preventDefault();
      document.querySelector('[data-undo]').requestSubmit();
    } else if (key === 'u' || e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      // Back to the entry decided last (its decision can be changed there).
      let last = null; try { last = sessionStorage.getItem('zReviewLast'); } catch { last = null; }
      if (last) { const u = new URL(location.href); u.searchParams.set('entry', last); u.searchParams.delete('after'); swapTo(u.toString()); }
    } else if (key === 'h') {
      const hb = form.querySelector('[data-hold]');
      if (hb) { e.preventDefault(); hb.click(); }
    } else if (e.key === '?') {
      toggleKeys();
    } else if (/^[1-9]$/.test(key)) {
      const option = form.querySelectorAll('[data-mark-group="0"] input')[Number(key) - 1];
      if (option) option.checked = true;
    }
  });
})();

// The entry picker on the review page: the queue in order, searchable, a page at a time.
function initReviewPicker() {
  const el = document.querySelector('[data-review-picker]');
  if (!el || !window.TomSelect) return;
  const go = el.dataset.go;
  const url = (q, page) => `${el.dataset.url}&search=${encodeURIComponent(q)}&page=${page}`.replace('?&', '?');
  const esc = window.zEsc;
  // Pages per search: the next page loads when the list is scrolled near its end.
  const state = { query: '', next: null, busy: false, loaded: false };
  const ts = new window.TomSelect(el, {
    dropdownParent: 'body',
    valueField: 'value',
    labelField: 'text',
    // The server searches; show what it sends, in the queue's order.
    searchField: [],
    score: () => () => 1,
    sortField: [{ field: 'position' }],
    maxOptions: null,
    loadThrottle: 250,
    // Load with an empty search too: the list is the whole queue.
    shouldLoad: () => true,
    load(query, callback) {
      state.query = query;
      state.busy = true;
      fetch(url(query, 1), { headers: { Accept: 'application/json' } })
        .then((r) => r.json())
        .then((json) => {
          state.next = json.next;
          // A new search replaces the list (the chosen entry stays).
          this.clearOptions((o) => this.items.includes(o.value));
          callback(json.items);
        })
        .catch(() => callback())
        .finally(() => {
          state.busy = false;
        });
    },
    onDropdownOpen() {
      if (!state.loaded) {
        state.loaded = true;
        this.load('');
      }
    },
    render: {
      option: (it) => `<div class="d-flex gap-2"><span class="flex-fill min-w-0"><span class="d-block text-truncate">${esc(it.text)}</span><span class="d-block small text-secondary text-truncate">${esc(it.participant || '')}</span></span>${it.lockedBy ? `<span class="text-orange small text-nowrap" title="${esc(it.lockedBy)}"><i class="ti ti-lock"></i></span>` : ''}</div>`,
      item: (it) => `<div class="text-truncate">${esc(it.text)}</div>`,
      loading_more: () => `<div class="loading-more-results py-2 d-flex align-items-center"><div class="spinner-border spinner-border-sm me-2"></div>${esc(zt('Loading…'))}</div>`,
      no_more_results: () => '',
      no_results: () => `<div class="no-results">${esc(zt('No matches'))}</div>`,
    },
    onChange(value) {
      if (value) { const to = `${go}&entry=${encodeURIComponent(value)}`.replace('?&', '?'); if (window.zuryReviewSwap) window.zuryReviewSwap(to); else location.href = to; }
    },
  });
  ts.on('focus', () => ts.setTextboxValue(''));
  // Fetched ahead (quietly, once the page is idle), so the list is there when it opens.
  (window.requestIdleCallback || ((fn) => setTimeout(fn, 400)))(() => { if (!state.loaded) { state.loaded = true; ts.load(''); } });
  ts.dropdown_content.addEventListener('scroll', () => {
    const d = ts.dropdown_content;
    if (state.busy || !state.next || d.scrollTop + d.clientHeight < d.scrollHeight - 80) return;
    const query = state.query;
    state.busy = true;
    fetch(url(query, state.next), { headers: { Accept: 'application/json' } })
      .then((r) => r.json())
      .then((json) => {
        if (query !== state.query) return;
        ts.addOptions(json.items);
        state.next = json.next;
        ts.refreshOptions(false);
      })
      .catch(() => {})
      .finally(() => {
        state.busy = false;
      });
  });
}
initReviewPicker();
document.addEventListener('zury:review-swapped', initReviewPicker);

// Full screen: the review frame fills the window; the button again, or Esc, brings the page back.
// Remembered on this device for the next entries.
(function () {
  const btn = document.querySelector('[data-review-full]');
  if (!btn) return;
  const root = document.documentElement;
  const KEY = 'zury.reviewFull';
  const set = (on) => {
    root.classList.toggle('z-review-full', on);
    const b2 = document.querySelector('[data-review-full]');
    if (b2) { b2.setAttribute('aria-pressed', String(on)); b2.title = b2.ariaLabel = zt(on ? 'Leave full screen' : 'Full screen'); b2.querySelector('i').className = 'ti ' + (on ? 'ti-arrow-left' : 'ti-arrows-maximize'); const lb = b2.querySelector('[data-full-label]'); if (lb) lb.textContent = zt(on ? 'Back' : 'Full screen'); }
    try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
  };
  let start = false;
  try { start = localStorage.getItem(KEY) === '1'; } catch { /* default: in the page */ }
  if (start) set(true);
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full]')) set(!root.classList.contains('z-review-full')); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && root.classList.contains('z-review-full') && !(e.target.closest && e.target.closest('input, textarea, select, .ts-wrapper'))) set(false);
  });
})();


// "Ask another reviewer": opens the reviewer list under the buttons.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-open-handover]');
  if (!b) return;
  const d = document.querySelector('.z-review-handover');
  if (!d) return;
  // Phones show the tools in the page (no side sheet): open it there and go to it.
  // The reviewer list shows only when asked for: the button shows it, a second press hides it.
  d.hidden = !d.hidden;
  d.open = !d.hidden;
  if (d.open) { const sel = d.querySelector('select'); if (sel) setTimeout(() => { sel.scrollIntoView({ block: 'center' }); sel.focus(); }, 250); }
});

// Phones: everything but the action buttons sits in a sidebar that slides in.
document.addEventListener('click', (e) => {
  const t = e.target.closest && e.target.closest('[data-side-toggle]');
  if (!t) return;
  document.documentElement.classList.toggle('z-side-open');
});

// Phones and tablets: the article box reaches down to the action buttons.
function fitReviewFrame() {
  return; // the article now takes its full height (see growPreview)
  const box = document.querySelector('.z-review-frame');
  if (!box || window.innerWidth >= 992) { if (box) box.style.height = ''; return; }
  const bar = document.querySelector('.z-decide');
  const bottom = bar && getComputedStyle(bar).position === 'fixed' ? bar.offsetHeight : 0;
  const h = Math.max(260, window.innerHeight - box.getBoundingClientRect().top - window.scrollY + window.scrollY - bottom - 8);
  box.style.setProperty('height', h + 'px', 'important');
}
window.addEventListener('resize', fitReviewFrame);
window.addEventListener('load', fitReviewFrame);
document.addEventListener('zury:review-swapped', fitReviewFrame);
fitReviewFrame();

function fitReviewArea() {
  const wrap = document.querySelector('.z-review-wrap');
  if (!wrap) return;
  document.documentElement.style.setProperty('--z-review-top', Math.round(wrap.getBoundingClientRect().top + window.scrollY + 12) + 'px');
}
window.addEventListener('resize', fitReviewArea);
window.addEventListener('load', fitReviewArea);
fitReviewArea();

// The article frame takes its content's full height (one scrollbar: the page's).
function growPreview(f) {
  try {
    const d = f.contentDocument;
    if (!d || !d.body) return;
    // Up to the end of the article itself (the wiki's styles give the page a minimum height).
    const c = d.querySelector('.mw-body-content') || d.body;
    // Up to the last part that actually shows (hidden or empty trailing blocks left a gap on phones).
    const out = c.querySelector('.mw-parser-output') || c;
    let bottom = 0;
    for (const el of [...out.children].reverse()) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && d.defaultView.getComputedStyle(el).visibility !== 'hidden') { bottom = r.bottom; break; }
    }
    if (!bottom) bottom = c.getBoundingClientRect().bottom;
    const h = Math.ceil(bottom + (d.defaultView ? d.defaultView.scrollY : 0) + 24);
    if (h > 50) { f.style.height = h + 'px'; f.classList.add('is-sized'); }
  } catch { /* other origin: keep the default height */ }
}
function wirePreview() {
  const f = document.querySelector('.z-review-frame iframe');
  if (!f) return;
  f.setAttribute('scrolling', 'no');
  const setup = () => {
    growPreview(f);
    // Re-measure whenever the article's size changes (pictures loading, full screen, window width).
    try { const w = f.contentWindow; const c = f.contentDocument.querySelector('.mw-body-content') || f.contentDocument.body; new w.ResizeObserver(() => growPreview(f)).observe(c); } catch { setTimeout(() => growPreview(f), 1500); }
    let lastW = f.clientWidth;
    new ResizeObserver(() => { if (f.clientWidth !== lastW) { lastW = f.clientWidth; requestAnimationFrame(() => growPreview(f)); } }).observe(f);
  };
  f.addEventListener('load', setup);
  try { if (f.contentDocument && f.contentDocument.readyState === 'complete' && f.contentDocument.querySelector('.mw-body-content')) setup(); } catch { /* not ready */ }
  growPreview(f);
}
wirePreview();
document.addEventListener('zury:review-swapped', wirePreview);

// Full screen on/off or a new window width changes the article's height: measure again.
function regrowPreview() {
  const f = document.querySelector('.z-review-frame iframe');
  if (f) [50, 400, 1200].forEach((ms) => setTimeout(() => growPreview(f), ms));
}
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full]')) regrowPreview(); });
window.addEventListener('resize', regrowPreview);
document.addEventListener('zury:review-swapped', regrowPreview);

// The picker and filter sit in the article box's head (wide screens).
function placeBar() {
  // Phones: the one queue list moves into the Queue tab; wider screens keep it in the side column.
  const qside = document.querySelector('.z-qside');
  const qslot = document.querySelector('.z-mf-nav');
  if (qside && !qside._zHome) qside._zHome = { parent: qside.parentNode, mark: qside.nextSibling };
  if (qside && qslot && PHONE_Q.matches) { if (qside.parentNode !== qslot) qslot.appendChild(qside); }
  else if (qside && qside._zHome && qside.parentNode !== qside._zHome.parent) qside._zHome.parent.insertBefore(qside, qside._zHome.mark);
  const slot = document.querySelector('[data-bar-slot]');
  const bar = document.querySelector('.z-review-bar');
  if (slot && bar && !slot.contains(bar)) slot.append(bar);
  // The filters open right under the article's title bar.
  const head = document.querySelector('.z-entry-head');
  const filters = document.getElementById('review-filters');
  // Beside the queue list (under its search) when that is on screen, or on phones; else the title bar.
  const qtools = document.querySelector('.z-qside-tools');
  const anchor = qtools && (qtools.offsetParent || PHONE_Q.matches) ? qtools : document.querySelector('.z-entry-badges') || head;
  if (anchor && filters && filters.previousElementSibling !== anchor) anchor.after(filters);
}
var PHONE_Q = window.matchMedia('(max-width: 767.98px)');
placeBar();
window.addEventListener('resize', placeBar);
document.addEventListener('zury:review-swapped', placeBar);

document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full]')) setTimeout(placeBar, 50); });

// Phones: the pop-up closes with ×, and by itself once a ready reason is picked.
var closeSheet = () => document.documentElement.classList.remove('z-side-open');
document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-side-close]')) closeSheet(); });

// The bell: picking how to tell the participant sets the hidden field and the bell's icon.
document.addEventListener('click', (e) => {
  const it = e.target.closest && e.target.closest('[data-notify]');
  if (!it) return;
  const wrap = it.closest('.z-notify');
  wrap.querySelector('#notify').value = it.dataset.notify;
  wrap.querySelectorAll('[data-notify]').forEach((x) => x.classList.toggle('active', x === it));
  wrap.querySelector('[data-notify-icon]').className = 'ti ti-' + it.dataset.icon;
});
// Never leave the article hidden: show it after a moment even if it couldn't be measured.
(function () {
  const f = document.querySelector('.z-review-frame iframe');
  if (!f) return;
  const show = () => f.classList.add('is-sized');
  f.addEventListener('load', () => setTimeout(show, 1500));
  setTimeout(show, 4000);
})();
document.addEventListener('zury:review-swapped', () => { const f = document.querySelector('.z-review-frame iframe'); if (f) setTimeout(() => f.classList.add('is-sized'), 3000); });

// Phones: the comment opens as a pop-up from the 💬 button in the bottom bar (write a note, then Accept or Reject).
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-open-comment]');
  const html = document.documentElement;
  if (b) { html.classList.toggle('z-note-open'); if (html.classList.contains('z-note-open')) setTimeout(() => document.getElementById('comment')?.focus(), 50); return; }
  // Closes only with its × (or Escape): a stray tap outside keeps what's being written.
  if (e.target.closest && e.target.closest('[data-close-note]')) html.classList.remove('z-note-open');
  if (e.target.closest && e.target.closest('[data-close-filters]')) document.getElementById('review-filters')?.classList.remove('show');
});
document.addEventListener('input', (e) => {
  if (e.target.id !== 'comment') return;
  document.querySelector('[data-open-comment]')?.classList.toggle('has-note', !!e.target.value.trim());
});

document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.documentElement.classList.remove('z-note-open'); });

// Phones: only the round list icon before the title opens the entry list; the title text itself is just a title.
['mousedown', 'click', 'touchstart', 'focusin'].forEach((type) => document.addEventListener(type, (e) => {
  if (window.innerWidth >= 768) return;
  if (e.target.closest && e.target.closest('.z-entry-head .z-go .ts-control .item')) { e.stopPropagation(); if (type !== 'touchstart') e.preventDefault(); }
}, true));

// Phones: after filters are applied, the new entry shows (the filters page doesn't reopen by itself).
document.addEventListener('zury:review-swapped', () => {
  const html = document.documentElement;
  if (!html.classList.contains('z-filters-applied')) return;
  html.classList.remove('z-filters-applied');
  document.getElementById('review-filters')?.classList.remove('show');
  window.scrollTo(0, 0);
});

// "?" in the review window: the keys, in a small panel.
function toggleKeys() {
  let box = document.getElementById('z-keys');
  if (box) { box.remove(); return; }
  const src = document.querySelector('[data-keys-help]');
  box = document.createElement('div');
  box.id = 'z-keys'; box.className = 'z-keys card';
  box.innerHTML = src ? src.innerHTML : '';
  box.addEventListener('click', (ev) => { if (ev.target.closest('[data-keys-close]')) box.remove(); });
  document.body.appendChild(box);
}
document.addEventListener('submit', (e) => { const m = (e.target.action || '').match(/review\/(\d+)/); if (m) { try { sessionStorage.setItem('zReviewLast', m[1]); } catch { /* */ } } }, true);


// The queue list in the side column: loads a page at a time as it scrolls; a click opens the entry in place.
function initQueueList() {
  const box = document.querySelector('[data-qlist]');
  if (!box || box.dataset.ready) return;
  box.dataset.ready = '1';
  const cur = box.dataset.current;
  const esc = window.zEsc;
  const st = { next: 1, busy: false, q: '' };
  const row = (it) => '<a class="z-qrow' + (String(it.value) === cur ? ' is-current' : '') + '" href="' + box.dataset.go + (/[?&]$/.test(box.dataset.go) ? '' : '&') + 'entry=' + it.value + '" data-id="' + it.value + '"><span class="z-qrow-t">' + esc(it.text) + '</span><span class="z-qrow-p">' + esc(it.participant || '') + (it.lockedBy ? ' <i class="ti ti-lock text-orange"></i>' : '') + '</span></a>';
  async function more() {
    if (st.busy || !st.next) return;
    st.busy = true;
    try {
      const r = await fetch((box.dataset.url + '&search=' + encodeURIComponent(st.q) + '&page=' + st.next).replace('?&', '?'), { headers: { Accept: 'application/json' } });
      const j = await r.json();
      if (st.next === 1) box.innerHTML = '';
      box.insertAdjacentHTML('beforeend', j.items.map(row).join(''));
      st.next = j.next;
      const c = box.querySelector('.is-current');
      if (c && st.next === 2 || (c && !box.dataset.placed)) { box.dataset.placed = '1'; box.scrollTop = c.offsetTop - box.offsetTop; }
      // Keep loading until this entry is in the list (at most a few pages).
      if (!st.q && cur && !c && st.next && st.next < 6) { st.busy = false; return more(); }
      if (st.next === 2 && !j.items.length) box.innerHTML = '<div class="z-qrow text-secondary">' + esc(box.dataset.none || '—') + '</div>';
    } catch { /* the list stays as it is */ }
    st.busy = false;
  }
  const search = document.querySelector('[data-qsearch]');
  let timer = null;
  if (search) search.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { st.q = search.value.trim(); st.next = 1; box.scrollTop = 0; more(); }, 250); });
  box.addEventListener('scroll', () => { if (box.scrollTop + box.clientHeight > box.scrollHeight - 60) more(); });
  box.addEventListener('click', (e) => {
    const a = e.target.closest('.z-qrow');
    if (!a || e.ctrlKey || e.metaKey || !window.zuryReviewSwap) return;
    e.preventDefault();
    window.zuryReviewSwap(a.href);
  });
  more();
}
initQueueList();
document.addEventListener('zury:review-swapped', initQueueList);

document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-keys-open]') && typeof toggleKeys === 'function') toggleKeys(); });

// The plain entry dropdown: choosing an entry opens it in place.
document.addEventListener('change', (e) => {
  const s = e.target.closest && e.target.closest('[data-qselect]');
  if (!s || !s.value) return;
  const url = s.dataset.go + (/[?&]$/.test(s.dataset.go) ? '' : '&') + 'entry=' + s.value;
  if (window.zuryReviewSwap) window.zuryReviewSwap(url); else location.href = url;
});

// The Undo toast leaves after a few seconds (the server allows 30).
function armUndo() { const u = document.querySelector('[data-undo]'); if (u && !u.dataset.armed) { u.dataset.armed = '1'; setTimeout(() => u.remove(), 6000); } }
armUndo();
document.addEventListener('zury:review-swapped', armUndo);

// Live updates: every 8 seconds (when the tab is in view) the counts refresh, and news about the
// open entry (decided by someone else, someone else has it open) shows without reloading.
(function () {
  let timer = null;
  const fmt = (n) => { try { return Number(n).toLocaleString(document.documentElement.lang === 'bn' ? 'bn-BD' : undefined); } catch { return String(n); } };
  async function tick() {
    const box = document.querySelector('[data-live]:not([data-chat])');
    if (!box || document.hidden) return;
    // The open entry, read afresh (moving to another entry swaps only the card).
    const form = document.querySelector('[data-review-form]');
    const id = form && (form.action.match(/review\/(\d+)/) || [])[1];
    if (form) box.dataset.entryStatus = form.dataset.entryStatus || '';
    const q = new URLSearchParams(location.search); q.delete('after'); if (id) q.set('entry', id); else q.delete('entry');
    const url = box.dataset.live.split('?')[0] + '?' + q.toString();
    let d;
    try { d = await (await fetch(url, { headers: { Accept: 'application/json' } })).json(); } catch { return; }
    document.querySelectorAll('[data-live-done]').forEach((el) => { el.textContent = fmt(d.done) + '%'; });
    document.querySelectorAll('[data-live-bar]').forEach((el) => { el.style.width = d.done + '%'; });
    const ring = document.querySelectorAll('[data-live-ring]');
    ring.forEach((r) => { r.style.setProperty('--p', d.done); const b = r.querySelector('b'); if (b) b.textContent = fmt(d.done) + '%'; });
    const before = Number((box.dataset.remaining || ''));
    document.querySelectorAll('[data-live-remaining]').forEach((el) => { el.textContent = fmt(d.remaining); });
    let msg = '';
    if (d.entry && d.entry.decided && ['pending', 'validated', 'under_review'].includes(box.dataset.entryStatus)) {
      msg = box.dataset.tDecided + ' <a href="#" data-live-next>' + box.dataset.tNext + ' →</a>';
    } else if (d.entry && d.entry.lockedBy) {
      msg = '<i class="ti ti-lock me-1"></i>' + box.dataset.tLocked.replace('{name}', d.entry.lockedBy);
    } else if (box.dataset.remaining && d.remaining > before) {
      msg = '<i class="ti ti-bell me-1"></i>' + box.dataset.tNew;
    }
    box.dataset.remaining = d.remaining;
    box.innerHTML = msg;
    box.hidden = !msg;
  }
  function start() { clearInterval(timer); const box = document.querySelector('[data-live]:not([data-chat])'); if (!box) return; box.dataset.remaining = ''; tick(); timer = setInterval(tick, 8000); }
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-live-next]')) return;
    e.preventDefault();
    const skip = document.querySelector('[data-review-skip]');
    if (skip) (window.zuryReviewSwap || ((u) => { location.href = u; }))(skip.href);
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); });
  document.addEventListener('zury:review-swapped', start);
  start();
})();

// Tabs over the article: "List" shows the queue in its place; a row opens that entry in place.
document.addEventListener('click', (e) => {
  const tab = e.target.closest && e.target.closest('[data-qtab]');
  if (tab) {
    e.preventDefault();
    e.stopImmediatePropagation();
    const list = tab.dataset.qtab === 'list';
    document.querySelectorAll('[data-qtab]').forEach((t) => t.classList.toggle('is-active', t.dataset.qtab === tab.dataset.qtab));
    window.scrollTo(0, 0);
    const panel = document.querySelector('.z-mf-nav > .z-qside');
    document.documentElement.classList.toggle('z-qlist-on', list);
    document.querySelectorAll('.z-review-frame, .z-facts-card, .z-mf-bar').forEach((el) => { el.hidden = list; });
    if (list) { const c = panel && panel.querySelector('.is-current'); if (c) c.scrollIntoView({ block: 'nearest' }); }
    return;
  }
  const row = e.target.closest && e.target.closest('[data-qrow]');
  if (row && !e.ctrlKey && !e.metaKey && window.zuryReviewSwap) { e.preventDefault(); e.stopImmediatePropagation(); window.zuryReviewSwap(row.href); }
}, true);

// Opening an entry from the list goes back to the entry view.
document.addEventListener('zury:review-swapped', () => document.documentElement.classList.remove('z-qlist-on'));

// Screen readers: after moving to another entry, its title is announced.
document.addEventListener('zury:review-swapped', () => {
  const live = document.querySelector('[data-sr-announce]');
  const title = document.querySelector('.z-entry-title');
  if (live && title) { live.textContent = ''; setTimeout(() => { live.textContent = (window.zt ? zt('Open: {title}', { title: title.textContent.trim() }) : title.textContent.trim()); }, 50); }
});

// The list's search: hides rows that don't match the title or participant.
document.addEventListener('input', (e) => {
  const f = e.target.closest && e.target.closest('[data-qfind]');
  if (!f) return;
  const q = f.value.trim().toLowerCase();
  document.querySelectorAll('[data-qrow]').forEach((r) => { r.hidden = q !== '' && !r.dataset.find.includes(q); });
});

// Previous / next in the bar open that entry in place.
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[data-review-prev], a[data-review-skip]');
  if (!a || e.ctrlKey || e.metaKey || !window.zuryReviewSwap) return;
  e.preventDefault(); e.stopImmediatePropagation();
  window.zuryReviewSwap(a.href);
}, true);

// Wide screens: the queue list on the left can be hidden (remembered on this device); details likewise.
(function () {
  const root = document.documentElement;
  const flag = (key, cls) => { try { if (localStorage.getItem(key)) root.classList.add(cls); } catch { /* none */ } };
  flag('zury.factsOff', 'z-facts-off');
  const flip = (key, cls) => { const on = root.classList.toggle(cls); try { localStorage.setItem(key, on ? '1' : ''); } catch { /* not remembered */ } };
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    if (e.target.closest('[data-facts-toggle]')) flip('zury.factsOff', 'z-facts-off');
    const w = e.target.closest('[data-wikitext]');
    if (w) {
      // The article frame shows the wikitext instead, and back again.
      const frame = document.querySelector('.z-review-frame iframe');
      if (!frame) return;
      if (!frame.dataset.page) frame.dataset.page = frame.getAttribute('src');
      const raw = frame.getAttribute('src') !== w.dataset.src;
      frame.setAttribute('src', raw ? w.dataset.src : frame.dataset.page);
      w.classList.toggle('active', raw);
      frame.addEventListener('load', regrowPreview, { once: true });
    }
  });
  const list = document.querySelector('[data-qside-list]');
  const cur = list && list.querySelector('.is-current');
  if (cur) list.scrollTop = cur.offsetTop - list.offsetTop - list.clientHeight / 3;
})();

// The article and its wikitext together, in two columns (as Feather shows them); stays on from entry to entry.
(function () {
  const KEY = 'zury.wikiSplit';
  let on = false; try { on = !!localStorage.getItem(KEY); } catch { /* not remembered */ }
  const apply = () => {
    const box = document.querySelector('.z-review-frame');
    const btn = document.querySelector('[data-wikitext-split]');
    const src = (btn || {}).dataset;
    if (btn) { btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (!box || !box.querySelector('iframe')) return;
    let side = box.querySelector('iframe[data-wikitext-side]');
    if (on && src && src.src) {
      if (!side) { side = document.createElement('iframe'); side.dataset.wikitextSide = ''; side.title = 'Wikitext'; side.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'); side.className = 'is-sized'; box.appendChild(side); }
      if (side.getAttribute('src') !== src.src) side.setAttribute('src', src.src);
    } else if (side) side.remove();
    box.classList.toggle('is-split', on && !!side);
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-wikitext-split]')) return;
    on = !on; try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
    apply();
  });
  document.addEventListener('zury:review-swapped', apply);
  apply();
  // How tall the sticky top is, so the wikitext column sits right under it.
  let ro = null;
  const watchTop = () => {
    const top = document.querySelector('.z-entry-top');
    if (ro) ro.disconnect();
    if (!top || !window.ResizeObserver) return;
    ro = new ResizeObserver(() => document.documentElement.style.setProperty('--z-entry-top-h', top.offsetHeight + 'px'));
    ro.observe(top);
  };
  document.addEventListener('zury:review-swapped', watchTop);
  watchTop();

  // Section by section, on a click: with the wikitext open, clicking anywhere in the article brings the
  // wikitext to that place (the paragraph or heading clicked, found by its words) and lights it up. The two
  // scroll on their own otherwise. The wikitext is cleaned of templates, references and link markup to compare.
  const key = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '');
  const cleanWiki = (s) => {
    let t = String(s || '').replace(/<!--[\s\S]*?(-->|$)/g, '').replace(/<ref[^>]*\/>/gi, '').replace(/<ref[^>]*>[\s\S]*?(<\/ref>|$)/gi, '');
    for (let i = 0; i < 6; i++) { const n = t.replace(/\{\{[^{}]*\}\}/g, ''); if (n === t) break; t = n; }
    return t.replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, '$1').replace(/\[https?:\/\/\S+\s*([^\]]*)\]/g, '$1').replace(/<[^>]+>/g, '').replace(/'{2,}/g, '').replace(/^=+|=+\s*$/g, '');
  };
  const textOf = (el) => { const c = el.cloneNode(true); c.querySelectorAll('.mw-editsection, .mw-headline-number, .e, sup.reference, .reference').forEach((x) => x.remove()); return c.textContent; };
  const sideOf = () => {
    const f = document.querySelector('.z-review-frame.is-split iframe[data-wikitext-side]');
    try { return f && f.contentDocument && f.contentDocument.body ? f.contentDocument : null; } catch { return null; }
  };
  // The words around the click (what was clicked on, more exactly than its whole paragraph).
  const wordsAt = (doc, x, y) => {
    try {
      const r = doc.caretRangeFromPoint ? doc.caretRangeFromPoint(x, y) : null;
      if (!r || r.startContainer.nodeType !== 3) return '';
      const s = r.startContainer.textContent; const i = r.startOffset;
      return key(s.slice(Math.max(0, i - 25), i + 25));
    } catch { return ''; }
  };
  const goTo = (sd, el) => {
    const se = sd.scrollingElement || sd.documentElement;
    se.scrollTop = Math.max(0, el.getBoundingClientRect().top + se.scrollTop - 40);
    sd.querySelectorAll('.on').forEach((x) => x.classList.remove('on'));
    el.classList.add('on');
  };
  const onArticleClick = (e, ad) => {
    const sd = sideOf();
    if (!sd || e.button !== 0 || e.target.closest('a, button, input, select, textarea, summary, audio, video')) return;
    const root = ad.querySelector('.mw-parser-output') || ad.querySelector('.mw-body-content') || ad.body;
    const block = e.target.closest('h1, h2, h3, h4, h5, h6, p, li, dd, dt, td, th, caption, figcaption, blockquote, pre, div');
    if (!block || !root.contains(block)) return;
    const lines = [...sd.querySelectorAll('.h, .l')].map((el) => ({ el, head: el.classList.contains('h'), k: key(cleanWiki(textOf(el))) }));
    if (!lines.length) return;
    // The section clicked in: its heading in the article, then the same heading in the wikitext.
    const heads = [...root.querySelectorAll('h2, h3, h4, h5, h6')].filter((h) => !h.closest('table, .toc, #toc, .navbox'));
    let mine = null;
    for (const h of heads) { if (h === block || h.contains(block) || (h.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING)) mine = h; else break; }
    let from = 0; let to = lines.length;
    if (mine) {
      const hk = key(textOf(mine));
      const at = lines.findIndex((l) => l.head && l.k === hk);
      if (at >= 0) {
        if (/^H\d$/.test(block.tagName) || block.querySelector('h2, h3, h4, h5, h6') === mine) return goTo(sd, lines[at].el);
        from = at; const next = lines.findIndex((l, i) => i > at && l.head); to = next > 0 ? next : lines.length;
      }
    }
    const find = (probe, a, b) => { if (!probe || probe.length < 6) return null; for (let i = a; i < b; i++) if (!lines[i].head && lines[i].k.includes(probe)) return lines[i]; return null; };
    const near = wordsAt(ad, e.clientX, e.clientY);
    const whole = key(textOf(block));
    // The words clicked on, then the start of the paragraph; within the section first, then anywhere.
    const probes = [near.slice(10, 40), near.slice(0, 24), whole.slice(0, 30), whole.slice(0, 16)];
    for (const [a, b] of [[from, to], [0, lines.length]]) for (const p of probes) { const hit = find(p, a, b); if (hit) return goTo(sd, hit.el); }
    if (from > 0) goTo(sd, lines[from].el);
  };
  const hook = (f) => {
    try {
      const ad = f && f.contentDocument;
      if (!ad || !ad.body || ad._zClick) return;
      ad._zClick = true;
      ad.addEventListener('click', (e) => onArticleClick(e, ad));
    } catch { /* not ready */ }
  };
  document.addEventListener('load', (e) => { const f = e.target; if (f && f.tagName === 'IFRAME' && !f.matches('[data-wikitext-side]')) hook(f); }, true);
  document.addEventListener('zury:review-swapped', () => hook(document.querySelector('.z-review-frame iframe:not([data-wikitext-side])')));
  hook(document.querySelector('.z-review-frame iframe:not([data-wikitext-side])'));
})();

// The list's tabs (queue / my reviews) switch in place; the choice stays while moving between entries.
(function () {
  // Entries given to this reviewer by hand (while the event's queue is open to all) come first.
  let tab = (document.querySelector('[data-qside-start]') || { dataset: {} }).dataset.qsideStart || 'queue';
  const apply = () => {
    if (tab === 'assigned' && !document.querySelector('[data-qside-tab="assigned"]')) tab = 'queue';
    document.querySelectorAll('[data-qside-tab]').forEach((a) => a.classList.toggle('is-active', a.dataset.qsideTab === tab));
    document.querySelectorAll('[data-qside-mine]').forEach((l) => { l.hidden = tab !== 'mine'; });
    document.querySelectorAll('[data-qside-assigned]').forEach((l) => { l.hidden = tab !== 'assigned'; });
    document.querySelectorAll('[data-qside-appeals]').forEach((l) => { l.hidden = tab !== 'appeals'; });
    document.querySelectorAll('[data-qside-list]').forEach((l) => { l.hidden = tab !== 'queue'; });
    // An appeals tab that is gone (all settled): back to the queue.
    if (tab === 'appeals' && !document.querySelector('[data-qside-tab="appeals"]')) { tab = 'queue'; apply(); }
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('[data-qside-tab]');
    if (!a || e.ctrlKey || e.metaKey) return;
    e.preventDefault(); e.stopImmediatePropagation();
    tab = a.dataset.qsideTab; apply();
  }, true);
  document.addEventListener('zury:review-swapped', apply);
  apply();
})();

// Discussion: a conversation with the entry's participant in a panel at the side (their direct
// messages; the first message starts with the entry's title and link).
(function () {
  let panel = null;
  const close = () => { if (!panel) return; panel.classList.remove('is-open'); const b = panel.querySelector('[data-chat]'); if (b && b._es) { try { b._es.close(); } catch (e) { /* gone */ } } if (b && b._sweep) clearInterval(b._sweep); };
  const withChat = (done) => { if (window.zuryChat) return done(); const s = document.createElement('script'); s.src = '/js/chat.js'; s.onload = done; document.body.appendChild(s); };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-dm-open]');
    if (btn) {
      e.preventDefault();
      if (!panel || !panel.isConnected) { panel = document.createElement('aside'); panel.className = 'z-dm-panel'; document.body.appendChild(panel); }
      panel.innerHTML = '<div class="z-dm-wait"><span class="spinner-border spinner-border-sm"></span></div>';
      panel.classList.add('is-open');
      fetch(btn.dataset.dmOpen, { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : Promise.reject(r.status))).then((html) => {
        panel.innerHTML = html;
        withChat(() => {
          const box = panel.querySelector('[data-chat]');
          if (box && window.zuryChat) window.zuryChat.init(box);
          const ta = panel.querySelector('textarea');
          // A new conversation (or one about another entry): the entry is named at the start.
          if (ta && !ta.value && !panel.querySelector('.z-chat-msg')) { let about = btn.dataset.dmAbout; try { about = decodeURI(about); } catch (err) { /* as it is */ } ta.value = about; }
          if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
        });
      }).catch(() => { panel.innerHTML = '<div class="z-dm-wait text-secondary">' + (window.zt ? zt('Could not open the conversation.') : 'Could not open the conversation.') + '</div>'; });
      return;
    }
    if (panel && e.target.closest && e.target.closest('.z-dm-panel [data-bs-dismiss]')) { e.preventDefault(); close(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel && panel.classList.contains('is-open')) close(); });
  document.addEventListener('zury:review-swapped', close);
})();

// The entry's less needed badges (size, revision, dates…) stay behind ⋯; the choice is remembered.
(function () {
  const root = document.documentElement;
  try { if (localStorage.getItem('zury.bdgOpen')) root.classList.add('z-bdg-open'); } catch { /* none */ }
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-bdg-more]')) return;
    const on = root.classList.toggle('z-bdg-open');
    try { localStorage.setItem('zury.bdgOpen', on ? '1' : ''); } catch { /* not remembered */ }
  });
})();

// Filters apply on their own, each as it is chosen: only the queue list (and its count) follows;
// the entry open stays as it is, with no page change.
(function () {
  let seq = 0; let timer = null;
  async function run() {
    const form = document.getElementById('review-filters');
    const card = form && form.closest('.z-review-card');
    if (!form || !card) return;
    const my = ++seq;
    const q = new URLSearchParams([...new FormData(form)].filter(([, v]) => v !== ''));
    const set = q.toString();
    if (card.dataset.entry) q.set('entry', card.dataset.entry);
    const url = location.pathname + '?' + q;
    const list = card.querySelector('[data-qside-list]');
    if (list) list.classList.add('z-swapping');
    try {
      const res = await fetch(url, { headers: { 'X-Requested-With': 'fetch' } });
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      if (my !== seq) return;
      const fresh = doc.querySelector('[data-qside-list]');
      if (list && fresh) { list.innerHTML = fresh.innerHTML; list.scrollTop = 0; }
      const n = doc.querySelector('[data-live-remaining]');
      if (n) document.querySelectorAll('[data-live-remaining]').forEach((el) => { el.textContent = n.textContent; });
      const fIn = doc.querySelector('[data-review-form] input[name="filters"]');
      const fNow = document.querySelector('[data-review-form] input[name="filters"]');
      if (fIn && fNow) fNow.value = fIn.value;
      // The filter button shows that something is set; the clear button only then.
      document.querySelectorAll('.z-qside-filter').forEach((b) => {
        b.classList.toggle('is-on', !!set);
        let dot = b.querySelector('b');
        if (set && !dot) { dot = document.createElement('b'); b.appendChild(dot); } else if (!set && dot) dot.remove();
      });
      form.querySelectorAll('[data-rf-clear]').forEach((b) => { b.hidden = !set; });
      const find = card.querySelector('[data-qfind]');
      if (find && find.value) find.dispatchEvent(new Event('input', { bubbles: true }));
      history.replaceState(null, '', url);
    } catch { /* the list stays as it was */ }
    if (list) list.classList.remove('z-swapping');
  }
  window.zuryFilterList = run;
  document.addEventListener('change', (e) => { if (e.target.closest && e.target.closest('#review-filters')) { clearTimeout(timer); run(); } });
  document.addEventListener('input', (e) => {
    if (e.target.matches && e.target.matches('#review-filters input[type="number"]')) { clearTimeout(timer); timer = setTimeout(run, 500); }
  });
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-rf-clear]')) return;
    const form = document.getElementById('review-filters');
    if (!form) return;
    form.querySelectorAll('input[type="checkbox"]').forEach((i) => { i.checked = false; });
    form.querySelectorAll('input[type="number"]').forEach((i) => { i.value = ''; });
    form.querySelectorAll('select').forEach((s) => { s.selectedIndex = 0; });
    run();
  });
})();

// Common problems in the article (a bar under the article on wide screens, above the decision on phones): no sources, paragraphs without one,
// "citation needed" tags, maintenance notices, red (missing) templates, errors in sources, "work in progress"
// tags, untranslated paragraphs, links out in the text,
// empty sections, bare links as sources, no categories, few links to other articles. Clicking one shows
// the next of them in the article; "+" adds it to the comment.
(function () {
  const esc = window.zEsc;
  let found = [];
  const latin = (s) => { const l = (s.match(/[A-Za-z]/g) || []).length; const all = (s.match(/\p{L}/gu) || []).length; return all ? l / all : 0; };
  const check = (doc, wikitext, wk) => {
    wk = wk || {};
    const root = doc.querySelector('.mw-parser-output') || doc.querySelector('.mw-body-content') || doc.body;
    const out = [];
    const add = (id, icon, label, els, tone) => { if (els === true || (els && els.length)) out.push({ id, icon, label: zt(label, { n: Array.isArray(els) ? els.length : '' }), els: Array.isArray(els) ? els : [], tone: tone || 'warn' }); };
    // Where each block sits: the lead (before the first section) and the closing sections (sources, links out).
    const heads = [...root.querySelectorAll('h2')].filter((h) => !h.closest('table, .toc, #toc'));
    const firstH = heads[0] || null;
    const refList = root.querySelector('.reflist, ol.references, .mw-references-wrap');
    const tailH = refList ? heads.filter((h) => h.compareDocumentPosition(refList) & Node.DOCUMENT_POSITION_FOLLOWING).pop() || null : null;
    const before = (el, h) => !!h && !!(el.compareDocumentPosition(h) & Node.DOCUMENT_POSITION_FOLLOWING);
    const after = (el, h) => !!h && !!(h.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);
    const body = (el) => !el.closest('table, .infobox, .navbox, .reflist, .references, .thumb, figure, .toc, .ambox, .mbox-small, .hatnote');
    const paras = [...root.querySelectorAll('p')].filter((p) => body(p) && p.textContent.trim().length > 0);
    const refs = root.querySelectorAll('sup.reference, .reference');
    if (!refs.length) add('norefs', 'book-off', 'No sources', true, 'bad');
    else add('uncited', 'quote-off', '{n} paragraphs without a source', paras.filter((p) => p.textContent.trim().length > 160 && !p.querySelector('sup.reference, .reference') && !before(p, firstH) && !after(p, tailH)));
    add('cn', 'help-circle', '{n} “citation needed” tags', [...root.querySelectorAll('.Template-Fact, sup.noprint.Inline-Template')]);
    add('notice', 'alert-triangle', '{n} maintenance notices', [...root.querySelectorAll('.ambox, .mbox-small, table.metadata.plainlinks')].filter((e) => !e.closest('.navbox')), 'bad');
    // Paragraphs still in English (on a wiki whose text is mostly in another script).
    const total = paras.map((p) => p.textContent).join(' ');
    if (latin(total) < 0.5) add('english', 'language', '{n} paragraphs not translated', paras.filter((p) => p.textContent.trim().length > 60 && latin(p.textContent) > 0.6));
    // Red templates: a template the wiki doesn't have shows as a red link to its template page.
    const missing = wk.missingTemplates || [];
    if (missing.length) {
      const redLinks = [...root.querySelectorAll('a.new')];
      const at = missing.map((name) => redLinks.find((x) => (x.getAttribute('title') || '').split(' (')[0].replace(/^[^:]+:/, '') === name)).filter(Boolean);
      out.push({ id: 'redtpl', icon: 'template-off', label: zt('{n} red templates', { n: missing.length }) + ': ' + missing.slice(0, 3).join(', '), els: at, tone: 'bad' });
    }
    // Errors in the sources (broken citation templates, reference errors).
    add('referr', 'book-2', '{n} errors in sources', [...root.querySelectorAll('.mw-ext-cite-error, .cs1-visible-error, .citation-error, span.error, strong.error, .reference-error')].filter((e) => !e.closest('.navbox')), 'bad');
    add('ext', 'external-link', '{n} links out in the text', [...root.querySelectorAll('a.external')].filter((a) => body(a) && !a.closest('.reference, cite, .citation') && !after(a, tailH)), 'info');
    // A heading followed straight away by another of the same level or higher: an empty section.
    const hs = [...root.querySelectorAll('h2, h3, h4')].filter((h) => !h.closest('table, .toc, #toc'));
    add('empty', 'section', '{n} empty sections', hs.filter((h) => {
      const box = h.closest('.mw-heading') || h;
      let n = box.nextElementSibling;
      while (n && !n.textContent.trim() && !n.querySelector('img')) n = n.nextElementSibling;
      const nh = n && (n.matches('h2, h3, h4') ? n : n.matches('.mw-heading') ? n.querySelector('h2, h3, h4') : null);
      return !n || (!!nh && Number(nh.tagName[1]) <= Number(h.tagName[1]));
    }));
    const links = [...root.querySelectorAll('a[href*="/wiki/"]:not(.new):not(.external)')].filter((a) => {
      if (!body(a)) return false;
      let t = (a.getAttribute('href') || '').split('/wiki/')[1] || '';
      try { t = decodeURIComponent(t); } catch { /* as is */ }
      return !t.includes(':');
    });
    if (paras.length && links.length < 3) add('fewlinks', 'unlink', 'Few links to other articles', true, 'info');
    if (wikitext) {
      const bare = (wikitext.match(/<ref[^>/]*>\s*\[?\s*https?:\/\/[^\s<\]]+\s*\]?\s*<\/ref>/gi) || []).length;
      if (bare) out.push({ id: 'bare', icon: 'link', label: zt('{n} bare links as sources', { n: bare }), els: [...root.querySelectorAll('.references a.external')].slice(0, 1), tone: 'warn' });
    }
    // From the wiki itself (works in every language).
    if (wk.wip && wk.wip.length) out.unshift({ id: 'wip', icon: 'barrier-block', label: zt('Marked as work in progress ({name})', { name: wk.wip.join(', ') }), els: [...root.querySelectorAll('.ambox, .mbox-small')].slice(0, 1), tone: 'bad' });
    if (wk.categories === 0) add('nocat', 'category', 'No categories', true, 'info');
    // What a good article usually has: an infobox, a picture, a Wikidata item; and the event's word minimum.
    if (!root.querySelector('.infobox, table.infobox, .infobox_v2, .infobox-full-data')) add('noinfobox', 'layout-sidebar-right', 'No infobox', true, 'info');
    if (![...root.querySelectorAll('img')].some((i) => (i.width || Number(i.getAttribute('width')) || 0) >= 60 && !i.closest('.navbox, .ambox, .mbox-small, .noprint'))) add('nopic', 'photo-off', 'No picture', true, 'info');
    if (wk.wikidata === false) add('nowd', 'database-off', 'No Wikidata item', true, 'info');
    if (wk.minWords > 0 && wk.words != null && wk.words < wk.minWords) out.unshift({ id: 'words', icon: 'abc', label: zt('Fewer words than the minimum: {n}/{min}', { n: wk.words, min: wk.minWords }), els: [], tone: 'bad' });
    (wk.tracked || []).forEach((t) => {
      if (t.kind === 'cite-tracking-category-cite-error' && out.some((o) => o.id === 'referr')) return;
      out.push({ id: 'trk-' + t.kind, icon: t.kind.startsWith('broken-file') ? 'photo-off' : 'flag', label: t.name, els: t.kind.startsWith('broken-file') ? [...root.querySelectorAll('a.new[href*="File"], a.new[href*="%3A"], .mw-file-element.mw-broken-media, .mw-broken-media')].slice(0, 5) : [], tone: 'bad' });
    });
    (wk.lint || []).forEach((l) => out.push({ id: 'lint-' + l.kind, icon: 'code-dots', label: `${l.label} (${l.n})`, els: [], tone: ['obsolete-tag', 'night-mode-unaware-background-color', 'large-tables', 'missing-image-alt-text', 'duplicate-ids'].includes(l.kind) ? 'info' : 'warn' }));
    return out;
  };
  const flash = (doc, el) => {
    if (!doc.getElementById('z-flash-css')) { const st = doc.createElement('style'); st.id = 'z-flash-css'; st.textContent = '.z-flash{outline:3px solid #f59f00!important;outline-offset:2px;background:#fff3bf!important;transition:background .4s}'; doc.head.appendChild(st); }
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    el.classList.add('z-flash');
    setTimeout(() => el.classList.remove('z-flash'), 2200);
  };
  // One icon: a warning sign in the phone tools row, the stethoscope elsewhere.
  const icon = (box) => { const i = box.querySelector("[data-issues-ico]"); if (i) { const chip = box.classList.contains("is-chip"); i.classList.toggle("ti-alert-triangle", chip); i.classList.toggle("ti-stethoscope", !chip); } };
  // Wide screens: a bar at the bottom of the article (in the middle); phones: above the decision.
  const place = (box) => {
    const entry = document.querySelector('.z-review-entry');
    const form = document.querySelector('[data-review-form]');
    if (window.matchMedia('(min-width: 992px)').matches && entry) { if (box.parentElement !== entry) entry.appendChild(box); box.classList.add('is-bar'); }
    else { const bar = document.querySelector('.z-entry-top > .z-mf-bar'); if (bar) { if (bar.firstElementChild !== box) bar.prepend(box); box.classList.remove('is-bar'); box.classList.add('is-chip'); icon(box); return; } if (form) { if (box.nextElementSibling !== form) form.before(box); box.classList.remove('is-bar'); } }
    box.classList.remove('is-chip'); icon(box);
  };
  window.addEventListener('resize', () => { const b = document.querySelector('[data-issues]'); if (b && !b.hidden) place(b); });
  const render = (box, doc) => {
    place(box);
    box.hidden = false;
    box._doc = doc;
    const real = found.filter((f) => !f.quiet).length;
    if (!found.length) { setTimeout(() => document.dispatchEvent(new Event('zury:issues')), 0); box.innerHTML = `<div class="z-issues-ok" title="${esc(zt('No common problems found'))}"><i class="ti ti-circle-check" aria-label="${esc(zt('No common problems found'))}"></i></div>`; return; }
    const addT = esc(zt('Add to the comment'));
    // The copy check's answer stays in sight beside the 🩺 button, even with the list folded or closed;
    // a tap opens the whole check.
    const copies = found.filter((f) => f.act === 'copy');
    let copyPill = '';
    if (copies.length) {
      const hits = copies.filter((f) => !f.quiet);
      const n = (x) => Number(x).toLocaleString(window.zuryLocale || undefined);
      const web = hits.find((f) => f.id === 'copy-web');
      const pct = web && /(\d+)%/.exec(web.label);
      const tone = copies[0].busy ? 'busy' : hits.some((f) => f.tone === 'bad') ? 'bad' : hits.length ? 'warn' : copies[0].tone === 'ok' ? 'ok' : 'info';
      const short = copies[0].busy ? zt('Checking for copying…') : pct ? zt('{n}% copied', { n: n(pct[1]) }) : hits.length ? zt('{n} copy matches', { n: n(hits.length) }) : tone === 'ok' ? zt('No copying found') : zt('Copy check');
      copyPill = `<button type="button" class="z-issues-copy is-${tone}" data-copycheck data-wiki="${esc(box.dataset.copyWiki || '')}" data-title="${esc(box.dataset.copyTitle || '')}" title="${esc(hits.map((f) => f.label).join('\n') || short)}" aria-label="${esc(short)}"><i class="ti ti-${tone === 'busy' ? 'loader-2' : 'copy-check'}"></i>${hits.length ? `<b>${n(hits.length)}</b>` : ''}</button>`;
    }
    box.innerHTML = `<div class="z-issues-head" title="${esc(zt('Problems in the article'))}"><i class="ti ti-stethoscope" data-issues-ico></i><span>${esc(zt('Problems in the article'))}</span><b>${real}</b><button type="button" class="z-issues-fold" data-issues-fold aria-label="${esc(zt('Close'))}"><i class="ti ti-chevron-down"></i></button></div>${copyPill}<div class="z-issues-list" data-title="${esc(zt('Problems in the article'))}">` +
      found.map((f, i) => `<div class="z-issue is-${f.tone}${f.quiet ? ' is-quiet' : ''}"><button type="button" class="z-issue-go" ${f.act === 'copy' ? `data-copycheck data-wiki="${esc(box.dataset.copyWiki || '')}" data-title="${esc(box.dataset.copyTitle || '')}"` : `data-issue="${i}"${f.els.length ? '' : ' disabled'}`}><i class="ti ti-${f.icon}"></i><span>${esc(f.label)}</span></button>${f.quiet ? '' : `<button type="button" class="z-issue-add" data-issue-add="${i}" title="${addT}" aria-label="${addT}"><i class="ti ti-plus"></i></button>`}</div>`).join('') + '</div>';
    icon(box);
    try { if (localStorage.getItem('zury.issuesFolded')) box.classList.add('is-folded'); } catch { /* none */ }
    document.dispatchEvent(new Event('zury:issues'));
  };
  const run = async () => {
    const box = document.querySelector('[data-issues]');
    const f = document.querySelector('.z-review-frame iframe:not([data-wikitext-side])');
    if (!box || !f) return;
    let doc; try { doc = f.contentDocument; } catch { return; }
    if (!doc || !doc.body || !doc.body.childElementCount) return;
    const btn = document.querySelector('[data-wikitext-split]');
    let wikitext = ''; let wk = {};
    const checksUrl = btn && btn.dataset.src ? btn.dataset.src.replace(/\/wikitext(\?.*)?$/, '/checks') : '';
    const wkP = checksUrl ? fetch(checksUrl, { credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : {})).catch(() => ({})) : Promise.resolve({});
    if (btn && btn.dataset.src) {
      try {
        const html = await fetch(btn.dataset.src, { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : ''));
        wikitext = new DOMParser().parseFromString(html, 'text/html').body.textContent || '';
      } catch { wikitext = ''; }
    }
    wk = await wkP;
    if (box !== document.querySelector('[data-issues]')) return;
    if (box.dataset.words !== '') wk = { ...wk, words: Number(box.dataset.words), minWords: Number(box.dataset.minWords) || 0 };
    // A check that failed shows nothing (never a false "no problems").
    try { found = check(doc, wikitext, wk); } catch { box.hidden = true; return; }
    // The copy check runs only when asked for (a tap on its button); until then the button just offers it.
    if (box.dataset.copyTitle) found.unshift({ id: 'copy', icon: 'copy-check', label: zt('Copy check'), els: [], tone: 'idle', act: 'copy', quiet: true });
    render(box, doc);
  };
  // Copying, through Earwig's copy check (the web) and the wiki's own search (its other articles): only when
  // the reviewer taps the copy button. Its answer then shows on the button and in the list.
  const copyBusy = () => {
    setTimeout(() => {
      const box = document.querySelector('[data-issues]');
      const res = document.querySelector('[data-copy-res]');
      const row = found.find((x) => x.id === 'copy');
      if (!box || !box._doc || !row || !res || res.hidden || row.tone !== 'idle') return;
      row.busy = true; row.label = zt('Checking for copying…');
      render(box, box._doc);
    }, 0);
  };
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.z-issues [data-copycheck]')) copyBusy(); });
  document.addEventListener('zury:copy-done', (e) => {
    const box = document.querySelector('[data-issues]');
    if (!box || !box._doc || !e.detail || !e.detail.q || e.detail.q.title !== box.dataset.copyTitle) return;
    copyAnswer(box, box._doc, e.detail.v);
  });
  const copyAnswer = (box, doc, v) => {
    const row = found.find((x) => x.id === 'copy');
    if (!v) { if (row) { row.label = zt('Copy check'); row.busy = false; render(box, doc); } return; }
    const items = [];
    if (v.web) items.push({ id: 'copy-web', icon: 'copy', label: zt('{n}% match on the web', { n: v.web.pct }) + ': ' + v.web.host, els: [], tone: v.web.tone === 'red' ? 'bad' : 'warn', act: 'copy' });
    (v.wiki || []).slice(0, 2).forEach((p) => items.push({ id: 'copy-wiki', icon: 'files', label: zt('Same sentences as «{title}» ({n}/{all})', { title: p.title, n: p.n, all: v.checked }), els: [], tone: p.n > 1 ? 'bad' : 'info', act: 'copy' }));
    // The copy row: what Earwig said, or "probably fine"; one tap opens the whole check.
    const top = v.web || null;
    const okRow = { id: 'copy', icon: 'copy-check', label: v.failed ? zt('Copy check') : zt('Copy check') + ': ' + zt('Probably fine'), els: [], tone: v.failed ? 'info' : 'ok', act: 'copy', quiet: true };
    found = found.filter((x) => x.act !== 'copy');
    if (top) items[0].label = zt('{n}% match on the web', { n: top.pct }) + ': ' + top.host;
    found.unshift(...(items.length ? items : [okRow]));
    render(box, doc);
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const go = e.target.closest('[data-issue]');
    const plus = e.target.closest('[data-issue-add]');
    const fold = e.target.closest('[data-issues-fold], .z-issues-head');
    const box = document.querySelector('[data-issues]');
    if (go && box && box._doc) {
      const f = found[Number(go.dataset.issue)];
      if (!f || !f.els.length) return;
      f.at = ((f.at == null ? -1 : f.at) + 1) % f.els.length; // each click: the next one
      flash(box._doc, f.els[f.at]);
    } else if (plus) {
      const f = found[Number(plus.dataset.issueAdd)];
      const c = document.getElementById('comment');
      if (!f || !c) return;
      const now = c.value.trim();
      if (!now.split(/;\s*/).includes(f.label)) c.value = now ? `${now}; ${f.label}` : f.label;
      c.dispatchEvent(new Event('input', { bubbles: true }));
      plus.classList.add('is-added');
    } else if (fold && box && (box.classList.contains('is-chip') || (box.classList.contains('is-bar') && document.documentElement.classList.contains('z-dock-on')))) {
      // Wide screens: the 🩺 button opens the list above the bar, and closes it again.
      box.classList.toggle('is-open');
    } else if (fold && box) {
      const on = box.classList.toggle('is-folded');
      try { localStorage.setItem('zury.issuesFolded', on ? '1' : ''); } catch { /* not remembered */ }
    }
  });
  // The open list closes on a click elsewhere or Esc.
  document.addEventListener('click', (e) => { const b = document.querySelector('.z-issues.is-open'); if (b && e.target.closest && !e.target.closest('.z-issues')) b.classList.remove('is-open'); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { const b = document.querySelector('.z-issues.is-open'); if (b) b.classList.remove('is-open'); } });
  document.addEventListener('load', (e) => { if (e.target && e.target.tagName === 'IFRAME' && !e.target.matches('[data-wikitext-side]')) run(); }, true);
  document.addEventListener('zury:review-swapped', () => setTimeout(run, 50));
  run();
})();

// Wide screens: the comment and the decision buttons sit in one bar at the bottom of the article column
// (in the middle, as Feather has it), with the problems just above. They stay inside the review form (so
// saving and the shortcuts work as before); only their place on screen changes. Phones keep their own bar.
(function () {
  const WIDE = window.matchMedia('(min-width: 992px)');
  const root = document.documentElement;
  const measure = () => {
    const entry = document.querySelector('.z-review-entry');
    const on = WIDE.matches && !!entry && !!document.querySelector('.z-review-side .z-decide');
    root.classList.toggle('z-dock-on', on);
    if (!on) return;
    const r = entry.getBoundingClientRect();
    root.style.setProperty('--z-mid-l', Math.round(r.left) + 'px');
    root.style.setProperty('--z-mid-w', Math.round(r.width) + 'px');
    const dec = document.querySelector('.z-review-side .z-decide');
    const com = document.querySelector('.z-review-side .z-review-comment');
    root.style.setProperty('--z-decide-w', Math.ceil(dec.getBoundingClientRect().width) + 'px');
    // The problems sit at the start of the same line: the comment takes what is left between them and the buttons.
    const iss = document.querySelector('.z-issues.is-bar');
    root.style.setProperty('--z-issues-w', iss && !iss.hidden ? Math.ceil(iss.getBoundingClientRect().width + 8) + 'px' : '0px');
    const h = Math.max(dec.offsetHeight, com ? com.offsetHeight : 0);
    root.style.setProperty('--z-dock-h', Math.ceil(h + 18) + 'px');
  };
  let raf = 0;
  const later = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; measure(); }); };
  window.addEventListener('resize', later);
  WIDE.addEventListener && WIDE.addEventListener('change', later);
  document.addEventListener('zury:review-swapped', () => setTimeout(measure, 30));
  document.addEventListener('zury:issues', () => setTimeout(measure, 0));
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full], [data-issues-fold], .z-issues-head')) setTimeout(measure, 60); });
  if (window.ResizeObserver) { const ro = new ResizeObserver(later); const watch = () => { ro.disconnect(); const en = document.querySelector('.z-review-entry'); if (en) ro.observe(en); const d = document.querySelector('.z-review-side .z-decide'); if (d) ro.observe(d); const c = document.querySelector('.z-review-side .z-review-comment'); if (c) ro.observe(c); }; watch(); document.addEventListener('zury:review-swapped', () => setTimeout(watch, 30)); }
  measure();
})();

// Phones: tools that do not fit on the tools row move into the ⋯ menu (last first), and come back when there is room.
(function () {
  const fit = () => {
    const bar = document.querySelector('.z-entry-top > .z-mf-bar');
    const menu = bar && bar.querySelector('.z-review-more .dropdown-menu');
    if (!bar || !menu) return;
    // Put everything back first, then measure.
    menu.querySelectorAll('.z-tool-moved').forEach((el) => { const home = el._zHome; el.classList.remove('z-tool-moved'); if (home) home.parent.insertBefore(el, home.mark); });
    menu.querySelectorAll('.z-tool-sep').forEach((el) => el.remove());
    if (window.matchMedia('(min-width: 992px)').matches) return;
    const links = bar.querySelector('.z-entry-links');
    if (!links) return;
    const right = () => Math.max(...[...bar.querySelectorAll('.z-entry-links > *, .z-review-more, .z-issues')].map((e) => e.getBoundingClientRect().right));
    const limit = () => bar.getBoundingClientRect().right + 1;
    const moved = [];
    while (right() > limit()) {
      const items = [...links.children].filter((e) => e.offsetParent);
      if (items.length <= 3) break;
      const el = items[items.length - 1];
      el._zHome = { parent: links, mark: el.nextSibling };
      el.classList.add('z-tool-moved');
      moved.unshift(el);
      el.remove();
    }
    if (!moved.length) return;
    const sep = document.createElement('div'); sep.className = 'dropdown-divider z-tool-sep';
    menu.prepend(sep);
    moved.reverse().forEach((el) => menu.prepend(el));
  };
  let t = 0;
  const later = () => { clearTimeout(t); t = setTimeout(fit, 80); };
  window.addEventListener('resize', later);
  window.addEventListener('load', later);
  document.addEventListener('zury:review-swapped', later);
  document.addEventListener('zury:issues', later);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(later);
  later();
})();

// Phones: opening the filters from the queue list brings its search row (and the filters under it) into view.
document.addEventListener('shown.bs.collapse', (e) => {
  if (!e.target || e.target.id !== 'review-filters' || !PHONE_Q.matches) return;
  const q = document.querySelector('.z-mf-nav > .z-qside');
  if (q) q.scrollIntoView({ block: 'start', behavior: 'smooth' });
});
