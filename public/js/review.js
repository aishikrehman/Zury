// Review window: buttons set the decision; keys A (accept), R (reject), S (skip), 1–9 (values of
// the first mark) and Ctrl+Enter (save). Saving and moving to another entry happen in place.
(function () {
  if (!document.querySelector('[data-review-form], .z-review-card')) return;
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
    // A ready reason toggles: picked once it is added to the comment, picked again it is taken out.
    const parts = box.value.split(/;\s*/).map((x) => x.trim()).filter(Boolean), add = r.dataset.reason;
    const at = parts.indexOf(add);
    if (at >= 0) parts.splice(at, 1); else parts.push(add);
    box.value = parts.join('; ');
    markReasons();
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
    if (a.href) hoverT = setTimeout(() => fetchEarly(a.href), 60);
  });
  document.addEventListener('pointerdown', (e) => { const a = e.target.closest && e.target.closest('.z-review-card a[href], [data-qrow]'); if (a && a.href) fetchEarly(a.href, true); }, true);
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
      // A message from the server (a review that could not be saved, say) lives outside the card too.
      doc.querySelectorAll('.z-toast').forEach((tm) => { document.querySelectorAll('.z-toast').forEach((o) => o.remove()); document.body.appendChild(tm); });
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
    if (b2) { b2.setAttribute('aria-pressed', String(on)); b2.title = b2.ariaLabel = zt(on ? 'Leave full screen' : 'Full screen'); b2.querySelector('i').className = 'ti ' + (on ? 'ti-arrow-left' : 'ti-arrows-maximize'); const lb = b2.querySelector('[data-full-label]'); if (lb) lb.textContent = on ? (b2.dataset.event || zt('Back')) : zt('Full screen'); if (on && b2.dataset.event) b2.title = zt('Leave full screen') + ' · ' + b2.dataset.event; }
    try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
  };
  let start = false;
  try { start = localStorage.getItem(KEY) === '1'; } catch { /* default: in the page */ }
  // Settings → Accessibility: always open the review in full screen.
  if (root.classList.contains('zury-review-full')) start = true;
  if (start) set(true);
  // A quiet refresh or a swapped entry brings the button back as the server drew it ("Full screen"): set it again.
  ['zury:refreshed', 'zury:review-swapped'].forEach((ev) => document.addEventListener(ev, () => { if (root.classList.contains('z-review-full')) set(true); }));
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
  let row = e.target.closest && e.target.closest('[data-qrow]');
  // A row with its own vote buttons (My reviews): only its picture or name opens the photo.
  if (row && row.matches('[data-mv]')) row = e.target.closest('.z-mv-open');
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
  // The contents list brings the wikitext to the same heading.
  window.zuryWikiHead = (h) => {
    const sd = sideOf(); if (!sd) return;
    const hk = key(h ? textOf(h) : '');
    if (!hk) { const se = sd.scrollingElement || sd.documentElement; se.scrollTop = 0; return; }
    const hit = [...sd.querySelectorAll('.h')].find((el) => key(cleanWiki(textOf(el))) === hk);
    if (hit) goTo(sd, hit);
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
    document.querySelectorAll('[data-qside-faves]').forEach((l) => { l.hidden = tab !== 'faves'; });
    document.querySelectorAll('[data-qside-assigned]').forEach((l) => { l.hidden = tab !== 'assigned'; });
    document.querySelectorAll('[data-qside-appeals]').forEach((l) => { l.hidden = tab !== 'appeals'; });
    document.querySelectorAll('[data-qside-list]').forEach((l) => { l.hidden = tab !== 'queue'; });
    if (tab === 'toc' && !document.querySelector('[data-qside-tab="toc"]')) tab = 'queue';
    document.querySelectorAll('[data-qside-toc]').forEach((l) => { l.hidden = tab !== 'toc'; });
    // An appeals tab that is gone (all settled): back to the queue.
    if (tab === 'appeals' && !document.querySelector('[data-qside-tab="appeals"]')) { tab = 'queue'; apply(); return; }
    // The open tab, for the page's look (the queue's figures show under the queue only) and for others to follow.
    document.querySelectorAll('[data-qside]').forEach((q) => { q.dataset.qsideOn = tab; });
    document.dispatchEvent(new CustomEvent('zury:qside-tab', { detail: tab }));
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

// Discussion: a conversation with the entry's participant in a small chat window at the bottom right (like a site's live chat) (their direct
// messages; the first message starts with the entry's title and link).
(function () {
  let panel = null;
  const close = () => { document.querySelectorAll('[data-dm-open]').forEach((b) => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('is-on'); }); if (!panel) return; panel.classList.remove('is-open'); const b = panel.querySelector('[data-chat]'); if (b && b._es) { try { b._es.close(); } catch (e) { /* gone */ } } if (b && b._sweep) clearInterval(b._sweep); };
  const withChat = (done) => { if (window.zuryChat) return done(); const s = document.createElement('script'); s.src = '/js/chat.js'; s.onload = done; document.body.appendChild(s); };
  document.addEventListener('click', (e) => {
    const btn = e.target.closest && e.target.closest('[data-dm-open]');
    if (btn) {
      e.preventDefault();
      // The same button again closes it (a toggle).
      if (panel && panel.isConnected && panel.classList.contains('is-open')) { close(); return; }
      btn.setAttribute('aria-pressed', 'true'); btn.classList.add('is-on');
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
    if (panel && e.target.closest && e.target.closest('.z-dm-panel [data-dm-close]')) { e.preventDefault(); close(); }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && panel && panel.classList.contains('is-open')) close(); });
  document.addEventListener('zury:review-swapped', close);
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
  const icon = (box) => { const i = box.querySelector("[data-issues-ico]"); if (i) { i.classList.remove("ti-alert-triangle"); i.classList.add("ti-stethoscope"); } };
  // One icon on the tools bar (every screen), with the number of problems; the list opens under it.
  const place = (box) => {
    const form = document.querySelector('[data-review-form]');
    { const bar = document.querySelector('.z-entry-top > .z-mf-bar'); if (bar) { if (bar.firstElementChild !== box) bar.prepend(box); box.classList.remove('is-bar'); box.classList.add('is-chip'); icon(box); return; } if (form) { if (box.nextElementSibling !== form) form.before(box); box.classList.remove('is-bar'); } }
    box.classList.remove('is-chip'); icon(box);
  };
  window.addEventListener('resize', () => { const b = document.querySelector('[data-issues]'); if (b && !b.hidden) place(b); });
  const render = (box, doc) => {
    place(box);
    box.hidden = false;
    box._doc = doc;
    const real = found.filter((f) => !f.quiet).length;
    if (!found.length) { setTimeout(() => document.dispatchEvent(new Event('zury:issues')), 0); box.innerHTML = `<div class="z-issues-head is-ok" title="${esc(zt('No common problems found'))}" aria-label="${esc(zt('No common problems found'))}"><i class="ti ti-stethoscope" data-issues-ico></i><b><i class="ti ti-check"></i></b></div>`; icon(box); return; }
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

// Medium-wide screens (992–1199px): the comment and the decision buttons sit in one bar at the bottom of the article column
// (in the middle, as Feather has it), with the problems just above. They stay inside the review form (so
// saving and the shortcuts work as before); only their place on screen changes. Phones keep their own bar.
(function () {
  const WIDE = window.matchMedia('(min-width: 992px) and (max-width: 1199.98px)');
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

// A photo entry: click (or Z) to see it at full size where clicked; again to fit it back.
(function () {
  const toggle = (x, y) => {
    const box = document.querySelector('[data-photo]');
    if (!box) return;
    const img = box.querySelector('[data-photo-img]');
    if (!box.dataset.fit) box.dataset.fit = img.src;
    const fit = box.dataset.fit;
    const on = !box.classList.contains('is-zoomed');
    const r = img.getBoundingClientRect();
    const fx = x == null ? 0.5 : Math.min(Math.max((x - r.left) / r.width, 0), 1);
    const fy = y == null ? 0.5 : Math.min(Math.max((y - r.top) / r.height, 0), 1);
    box.classList.toggle('is-zoomed', on);
    if (!on) { img.src = fit; box.scrollTo(0, 0); return; }
    const go = () => box.scrollTo(img.offsetWidth * fx - box.clientWidth / 2, img.offsetHeight * fy - box.clientHeight / 2);
    if (img.src !== box.dataset.full) { box.classList.add('is-busy'); img.addEventListener('load', () => { box.classList.remove('is-busy'); go(); }, { once: true }); img.src = box.dataset.full; } else go();
  };
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-photo]') && !e.target.closest('[data-view-open]')) toggle(e.clientX, e.clientY); });
  document.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() === 'v' && !e.ctrlKey && !e.metaKey && !e.altKey && !(e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .ts-wrapper'))) {
      const p = document.querySelector('[data-photo][data-view]');
      if (p && window.zuryViewPhoto) { e.preventDefault(); window.zuryViewPhoto(p); }
      return;
    }
    if (e.key.toLowerCase() !== 'z' || e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input, textarea, select, [contenteditable], .ts-wrapper'))) return;
    e.preventDefault(); toggle();
  });
})();

// Photo events: changing the award category saves at once, without leaving the entry.
document.addEventListener('change', async (e) => {
  const form = e.target.closest && e.target.closest('[data-award-form]');
  if (!form) return;
  form.classList.add('is-saving');
  try {
    const r = await fetch(form.action, { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(new FormData(form)), credentials: 'same-origin' });
    form.classList.toggle('is-bad', !r.ok);
  } catch { form.classList.add('is-bad'); }
  form.classList.remove('is-saving');
});

// The event's checklist: a failing answer marks the row, and the entry can only be rejected.
document.addEventListener('change', (e) => {
  const row = e.target.closest && e.target.closest('[data-check-row]');
  if (!row) return;
  row.classList.toggle('is-fail', e.target.value === row.dataset.reject);
  row.classList.toggle('is-pass', e.target.value !== row.dataset.reject);
  const form = document.querySelector('[data-review-form]');
  if (!form) return;
  const fails = [...document.querySelectorAll('[data-check-row].is-fail')];
  const ok = form.querySelector('[data-decide="accept"]');
  if (ok) ok.disabled = fails.length > 0;
  // Stars or score: not needed once a check fails; the save button then says it rejects.
  const failing = fails.length > 0;
  form.querySelectorAll('[name="score"]').forEach((i) => { i.required = !failing; if (failing) i.checked = false; });
  const marks = document.querySelector('.z-bar-stars, .z-bar-score');
  if (marks) marks.classList.toggle('is-off', failing);
  const save = document.querySelector('[data-decide="score"]');
  if (save) {
    if (!save.dataset.label) save.dataset.label = save.innerHTML;
    save.classList.toggle('btn-danger', failing); save.classList.toggle('btn-primary', !failing);
    save.innerHTML = failing ? '<i class="ti ti-x me-1"></i>' + (save.dataset.rejectLabel || '') : save.dataset.label;
  }
  const note = form.querySelector('#comment');
  const auto = fails.map((r) => r.querySelector('.z-check-q').textContent.trim()).join(' · ');
  if (note && (!note.value.trim() || note.dataset.auto === note.value)) { note.value = auto; note.dataset.auto = auto; }
});

// Stars in the marking bar: the chosen value (halves too) shown beside them.
document.addEventListener('change', (e) => {
  if (!e.target.matches || !e.target.matches('[data-stars] input')) return;
  const out = e.target.closest('[data-stars]').querySelector('[data-star-val]');
  if (out) out.textContent = new Intl.NumberFormat(document.documentElement.lang || undefined).format(Number(e.target.value));
});

// Photos: details and metadata beside the photo (Metadata in the top bar); stays open from photo to photo.
(function () {
  const KEY = 'zury.photoMeta';
  let on = false; try { on = !!localStorage.getItem(KEY); } catch { /* not remembered */ }
  const apply = async () => {
    const btn = document.querySelector('[data-photo-meta]');
    const box = document.querySelector('.z-review-frame');
    if (btn) { btn.classList.toggle('active', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    if (!box) return;
    let side = box.querySelector('.z-photo-meta');
    if (!on || !btn) { if (side) side.remove(); box.classList.remove('has-meta'); return; }
    if (!side) { side = document.createElement('aside'); side.className = 'z-photo-meta'; box.appendChild(side); }
    box.classList.add('has-meta');
    if (side.dataset.src === btn.dataset.photoMeta) return;
    side.dataset.src = btn.dataset.photoMeta;
    side.innerHTML = '<div class="z-pm-wait"><span class="spinner-border spinner-border-sm"></span></div>';
    try { side.innerHTML = await fetch(btn.dataset.photoMeta, { credentials: 'same-origin' }).then((r) => (r.ok ? r.text() : '')); } catch { side.innerHTML = ''; }
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-photo-meta]')) return;
    on = !on; try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
    apply();
  });
  document.addEventListener('zury:review-swapped', apply);
  apply();
})();

// Photo events: the queue as a gallery of thumbnails, or as a list (remembered on this device).
(function () {
  const KEY = 'zury.qGallery';
  const root = document.documentElement;
  let on = true; try { on = localStorage.getItem(KEY) !== '0'; } catch { /* not remembered */ }
  const apply = () => {
    const btn = document.querySelector('[data-qside-gallery]');
    root.classList.toggle('z-qgal', !!btn && on);
    if (btn) { btn.classList.toggle('is-on', on); btn.setAttribute('aria-pressed', on ? 'true' : 'false'); }
    const cur = document.querySelector('[data-qside-list] .is-current');
    // Bring the current row into view inside the list only (scrollIntoView would also scroll the page
    // down to the queue where it sits under the article, on tablets).
    const box = cur && cur.closest('[data-qside-list]');
    if (cur && box && box.scrollHeight > box.clientHeight) { const r = cur.getBoundingClientRect(), br = box.getBoundingClientRect(); if (r.top < br.top || r.bottom > br.bottom) box.scrollTop += r.top - br.top - (box.clientHeight - r.height) / 2; }
  };
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-qside-gallery]')) return;
    on = !on; try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* not remembered */ }
    apply();
  });
  document.addEventListener('zury:review-swapped', apply);
  apply();
})();

// Phones: a photo swiped right is accepted, left rejected (only with Yes/No buttons, not zoomed).
// The photo leans and its edge turns green or red as it goes; a short swipe springs back.
(function () {
  let s = null;
  const box = (e) => e.target.closest && e.target.closest('[data-photo]');
  document.addEventListener('touchstart', (e) => {
    const b = box(e);
    if (!b || e.touches.length !== 1 || b.classList.contains('is-zoomed') || window.innerWidth >= 992) { s = null; return; }
    if (!document.querySelector('[data-decide="accept"]')) { s = null; return; }
    s = { b, x: e.touches[0].clientX, y: e.touches[0].clientY, dx: 0, img: b.querySelector('img') };
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (!s) return;
    const dx = e.touches[0].clientX - s.x; const dy = e.touches[0].clientY - s.y;
    if (Math.abs(dy) > Math.abs(dx) * 1.2) { reset(); s = null; return; }
    s.dx = dx;
    if (s.img) s.img.style.transform = 'translateX(' + dx * 0.6 + 'px) rotate(' + dx / 40 + 'deg)';
    s.b.classList.toggle('is-swipe-yes', dx > 70);
    s.b.classList.toggle('is-swipe-no', dx < -70);
  }, { passive: true });
  function reset() { if (!s) return; if (s.img) s.img.style.transform = ''; s.b.classList.remove('is-swipe-yes', 'is-swipe-no'); }
  document.addEventListener('touchend', () => {
    if (!s) return;
    const dx = s.dx; reset(); s = null;
    if (Math.abs(dx) < 90) return;
    const btn = document.querySelector('[data-decide="' + (dx > 0 ? 'accept' : 'reject') + '"]');
    if (btn && !btn.disabled) btn.click();
  });
  document.addEventListener('touchcancel', () => { reset(); s = null; });
})();

// Low bandwidth (photo events): the photo and the large view come in smaller sizes. Kept per browser.
(function () {
  const KEY = 'zury.lowbw';
  const on = () => { try { return localStorage.getItem(KEY) === '1'; } catch { return false; } };
  const small = (u, px) => (u && /\/\d+px-/.test(u) ? u.replace(/\/\d+px-/, '/' + px + 'px-') : u);
  // Each picture keeps its full address in data-full-src / data-full-view, so turning it off needs no reload.
  function apply() {
    const low = on();
    const img = document.querySelector('[data-photo-img]');
    if (img) { if (!img.dataset.fullSrc) img.dataset.fullSrc = img.getAttribute('src'); const want = low ? small(img.dataset.fullSrc, 640) : img.dataset.fullSrc; if (img.getAttribute('src') !== want) img.src = want; }
    document.querySelectorAll('[data-view]').forEach((el) => { if (!el.dataset.fullView) el.dataset.fullView = el.getAttribute('data-view'); el.setAttribute('data-view', low ? small(el.dataset.fullView, 1024) : el.dataset.fullView); });
  }
  document.addEventListener('change', (e) => {
    const c = e.target.closest && e.target.closest('[data-lowbw]');
    if (!c) return;
    try { localStorage.setItem(KEY, c.checked ? '1' : '0'); } catch { /* none */ }
    apply();
  });
  const sync = () => { document.querySelectorAll('[data-lowbw]').forEach((c) => { c.checked = on(); }); apply(); };
  sync();
  document.addEventListener('zury:review-swapped', sync);
})();

// My reviews (photo events): change a vote right in the list. Rejecting asks for a reason in the row
// when there is none yet. The row shows the new vote at once; a failure puts it back.
(function () {
  const csrf = () => (document.querySelector('meta[name="csrf-token"]') || {}).content || (document.querySelector('input[name="_csrf"]') || {}).value || '';
  async function send(row, fields) {
    const body = new URLSearchParams({ _csrf: csrf(), comment: row.dataset.mvComment || '', ...fields });
    row.classList.add('is-busy');
    const r = await fetch(row.dataset.mv, { method: 'POST', body, headers: { Accept: 'application/json', 'x-csrf-token': csrf() }, credentials: 'same-origin' }).catch(() => null);
    row.classList.remove('is-busy');
    const d = r ? await r.json().catch(() => null) : null;
    if (d && d.ok) { row.classList.add('is-saved'); setTimeout(() => row.classList.remove('is-saved'), 900); return true; }
    if (d && d.needReason) { const box = row.querySelector('[data-mv-reason]'); box.hidden = false; box.querySelector('input').focus(); return false; }
    if (window.zDialog) zDialog.alert((d && d.message) || 'Not saved.'); else alert((d && d.message) || 'Not saved.');
    return false;
  }
  const paint = (row, decision, score) => {
    row.querySelectorAll('[data-mv-decision]').forEach((b) => b.classList.toggle('is-on', b.dataset.mvDecision === decision));
    row.querySelectorAll('[data-mv-score]').forEach((b) => { const on = Number(b.dataset.mvScore) <= score; b.classList.toggle('is-on', on); });
  };
  document.addEventListener('click', async (e) => {
    const row = e.target.closest && e.target.closest('[data-mv]');
    if (!row) return;
    const d = e.target.closest('[data-mv-decision]');
    const st = e.target.closest('[data-mv-score]');
    const go = e.target.closest('[data-mv-reason-go]');
    if (d) {
      const was = row.querySelector('[data-mv-decision].is-on'); paint(row, d.dataset.mvDecision);
      if (!(await send(row, { decision: d.dataset.mvDecision })) && d.dataset.mvDecision !== 'reject') paint(row, was && was.dataset.mvDecision);
    } else if (st) {
      const was = row.querySelectorAll('[data-mv-score].is-on').length; paint(row, null, Number(st.dataset.mvScore));
      if (!(await send(row, { score: st.dataset.mvScore }))) paint(row, null, was);
    } else if (go) {
      const box = row.querySelector('[data-mv-reason]'); const why = box.querySelector('input').value.trim();
      if (!why) { box.querySelector('input').focus(); return; }
      row.dataset.mvComment = why;
      if (await send(row, { decision: 'reject' })) box.hidden = true;
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest && e.target.closest('[data-mv-reason] input')) { e.preventDefault(); e.target.closest('[data-mv]').querySelector('[data-mv-reason-go]').click(); } });
  document.addEventListener('change', (e) => { const n = e.target.closest && e.target.closest('[data-mv-number]'); if (n && n.value !== '') send(n.closest('[data-mv]'), { score: n.value }); });
})();

// A favourite (♥, or F): the juror's own list of photos; and "Report a problem" to the organizers.
(function () {
  const csrf = () => (document.querySelector('meta[name="csrf-token"]') || {}).content || (document.querySelector('input[name="_csrf"]') || {}).value || '';
  const post = (url, data) => fetch(url, { method: 'POST', body: new URLSearchParams({ _csrf: csrf(), ...data }), headers: { Accept: 'application/json', 'x-csrf-token': csrf() }, credentials: 'same-origin' }).then((r) => r.json()).catch(() => ({ ok: false }));
  async function toggleFave(b) {
    const on = !b.classList.contains('is-on');
    b.classList.toggle('is-on', on); b.setAttribute('aria-pressed', on);
    const d = await post(b.dataset.fave, { on: on ? '1' : '0' });
    if (!d.ok) { b.classList.toggle('is-on', !on); }
  }
  document.addEventListener('click', async (e) => {
    const f = e.target.closest && e.target.closest('[data-fave]');
    if (f) { toggleFave(f); return; }
    const fl = e.target.closest && e.target.closest('[data-flag]');
    if (!fl) return;
    const why = window.zDialog ? await zDialog.prompt(fl.dataset.flagAsk, { min: 3 }) : prompt(fl.dataset.flagAsk);
    if (!why) return;
    const d = await post(fl.dataset.flag, { reason: why });
    if (window.zDialog) zDialog.alert(d.ok ? fl.dataset.flagDone : (d.message || 'Not sent.'));
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'f' && e.key !== 'F') return;
    if (e.ctrlKey || e.metaKey || e.altKey || (e.target.closest && e.target.closest('input, textarea, select, [contenteditable]'))) return;
    const b = document.querySelector('[data-fave]'); if (b) { e.preventDefault(); toggleFave(b); }
  });
})();

// Wide screens (1200px and up): the right column is the decision desk. It always reaches the bottom of the
// window, wherever it starts, so Accept / Reject stay in view.
(function () {
  const WIDE = window.matchMedia('(min-width: 1200px)');
  let raf = 0;
  const set = () => {
    raf = 0;
    const side = document.querySelector('.z-review-layout > .z-review-side');
    if (!side) return;
    if (!WIDE.matches) { side.style.removeProperty('--z-desk-h'); return; }
    const top = Math.max(0, side.getBoundingClientRect().top);
    side.style.setProperty('--z-desk-h', Math.max(360, Math.floor(window.innerHeight - top - 12)) + 'px');
  };
  const later = () => { if (!raf) raf = requestAnimationFrame(set); };
  window.addEventListener('scroll', later, { passive: true });
  window.addEventListener('resize', later);
  document.addEventListener('zury:review-swapped', () => setTimeout(set, 30));
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full]')) setTimeout(set, 60); });
  set();
})();

// Select many, right in the queue: the ✓✓ button turns ticking on; a tap on a row ticks it instead of
// opening it; one verdict for all the ticked rows, then the list comes back in place (no reload).
(function () {
  const side = () => document.querySelector('[data-qside]');
  const rows = () => [...document.querySelectorAll('[data-qside-list] [data-qrow][data-id]')];
  const sync = () => {
    const bar = document.querySelector('[data-qpick-bar]');
    if (!bar) return;
    bar.querySelectorAll('input[name="ids"]').forEach((i) => i.remove());
    const on = rows().filter((r) => r.classList.contains('is-picked'));
    on.forEach((r) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = 'ids'; i.value = r.dataset.id; bar.appendChild(i); });
    const n = bar.querySelector('[data-qpick-n]');
    if (n) n.textContent = on.length.toLocaleString(window.zuryLocale || undefined);
    bar.querySelectorAll('button[name="decision"]').forEach((b) => { b.disabled = !on.length; });
  };
  const set = (on) => {
    const s = side(); const btn = document.querySelector('[data-qpick]'); const bar = document.querySelector('[data-qpick-bar]');
    if (!s || !btn || !bar) return;
    s.classList.toggle('is-picking', on);
    btn.setAttribute('aria-pressed', String(on)); btn.classList.toggle('is-on', on);
    bar.hidden = !on;
    if (!on) rows().forEach((r) => r.classList.remove('is-picked'));
    sync();
  };
  // On window, so it runs before the row's own handler (which opens the entry).
  window.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    if (e.target.closest('[data-qpick]')) { set(!side().classList.contains('is-picking')); return; }
    if (e.target.closest('[data-qpick-all]')) {
      const vis = rows().filter((r) => !r.hidden);
      const all = vis.every((r) => r.classList.contains('is-picked'));
      vis.forEach((r) => r.classList.toggle('is-picked', !all));
      sync(); return;
    }
    const row = e.target.closest('[data-qside-list] [data-qrow][data-id]');
    if (row && side() && side().classList.contains('is-picking')) {
      e.preventDefault(); e.stopImmediatePropagation();
      row.classList.toggle('is-picked'); sync();
    }
  }, true);
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (!f.matches || !f.matches('[data-qpick-bar]')) return;
    e.preventDefault();
    const data = new FormData(f, e.submitter || undefined);
    const ids = data.getAll('ids');
    if (!ids.length) return;
    const card = document.querySelector('.z-review-card');
    const cur = card ? card.dataset.entry : '';
    f.querySelectorAll('button').forEach((b) => { b.disabled = true; });
    try {
      const res = await fetch(f.action, { method: 'POST', body: new URLSearchParams(data), headers: { Accept: 'application/json', 'X-Requested-With': 'zury' }, credentials: 'same-origin' });
      if (!res.ok) throw new Error(String(res.status));
      // The current entry decided too: open the next one; else this one again, with the new list.
      const back = f.querySelector('[name="back"]').value;
      const url = ids.includes(cur) ? back : location.href;
      if (window.zuryReviewSwap) window.zuryReviewSwap(url); else location.href = url;
    } catch { f.submit(); }
  });
  document.addEventListener('zury:review-swapped', () => set(false));
})();

// Contents (Vector-style): the article's headings under a button on the tools bar; a click goes to that part, and the
// part being read is marked while scrolling.
(function () {
  const frame = () => document.querySelector('.z-review-frame iframe:not([data-wikitext-side])');
  let heads = [];
  const offset = () => { const t = document.querySelector('.z-entry-top'); return (t ? Math.max(0, t.getBoundingClientRect().bottom) : 0) + 16; };
  const inner = (doc) => { const se = doc && doc.scrollingElement; return se && se.scrollHeight - se.clientHeight > 200; };
  // What scrolls the page: the window, or (full screen) the card around the article.
  const scroller = (f) => {
    for (let el = f.parentElement; el && el !== document.body; el = el.parentElement) {
      const o = getComputedStyle(el).overflowY;
      if ((o === 'auto' || o === 'scroll') && el.scrollHeight - el.clientHeight > 4) return el;
    }
    return null;
  };
  const scrollBy = (f, dy) => {
    const box = scroller(f);
    if (box) box.scrollTo({ top: Math.max(0, box.scrollTop + dy), behavior: 'smooth' });
    else window.scrollTo({ top: Math.max(0, scrollY + dy), behavior: 'smooth' });
  };
  const go = (i) => {
    const f = frame(); const h = i < 0 ? {} : heads[i]; if (!f || !h) return;
    const doc = f.contentDocument;
    if (window.zuryWikiHead) window.zuryWikiHead(i < 0 ? null : h.el);
    if (i < 0 || !h.el) { if (inner(doc)) doc.scrollingElement.scrollTo({ top: 0, behavior: 'smooth' }); scrollBy(f, f.getBoundingClientRect().top - offset() - 60); return; }
    if (inner(doc)) { doc.scrollingElement.scrollTo({ top: h.el.getBoundingClientRect().top + doc.scrollingElement.scrollTop - 8, behavior: 'smooth' }); return; }
    scrollBy(f, f.getBoundingClientRect().top + h.el.getBoundingClientRect().top - offset());
  };
  const mark = () => {
    const nav = document.querySelector('[data-qside-toc]'); const f = frame();
    if (!nav || nav.hidden || !f || !heads.length) return;
    const doc = f.contentDocument;
    const line = inner(doc) ? 12 : offset() + 8 - f.getBoundingClientRect().top;
    let at = 0;
    heads.forEach((h, i) => { if (h.el && h.el.getBoundingClientRect().top <= line) at = i; });
    nav.querySelectorAll('[data-toc]').forEach((b) => b.classList.toggle('is-on', Number(b.dataset.toc) === at));
  };
  const build = () => {
    const nav = document.querySelector('[data-qside-toc]'); const f = frame();
    if (!nav) return;
    let doc = null; try { doc = f && f.contentDocument; } catch { doc = null; }
    if (!doc || !doc.body) return;
    const list = [...doc.querySelectorAll('h2, h3, h4')].filter((el) => !el.closest('#toc, .toc, .navbox, .catlinks, .mw-references-wrap'));
    heads = [{ el: null, text: zt('(Top)'), lv: 1 }].concat(list.map((el) => { const c = el.cloneNode(true); c.querySelectorAll('.mw-editsection, sup').forEach((x) => x.remove()); return { el, text: c.textContent.replace(/\s+/g, ' ').trim(), lv: Number(el.tagName[1]) - 1 }; }).filter((h) => h.text));
    const esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    nav.innerHTML = heads.map((h, i) => `<button type="button" class="z-toc-i is-l${h.lv}" data-toc="${i}" title="${esc(h.text)}">${esc(h.text)}</button>`).join('');
    try { doc.defaultView.addEventListener('scroll', mark, { passive: true }); } catch { /* none */ }
    mark();
  };
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-toc]');
    const nav = document.querySelector('[data-qside-toc]');
    const open = e.target.closest && e.target.closest('[data-toc-open]');
    const show = (on) => { if (!nav) return; nav.hidden = !on; const ob = document.querySelector('[data-toc-open]'); if (ob) ob.setAttribute('aria-expanded', String(on)); if (on) mark(); };
    if (b) { go(Number(b.dataset.toc) === 0 ? -1 : Number(b.dataset.toc)); show(false); return; }
    if (open) { show(nav && nav.hidden); return; }
    if (nav && !nav.hidden && !(e.target.closest && e.target.closest('[data-qside-toc]'))) show(false);
  });
  document.addEventListener('scroll', mark, { passive: true, capture: true });
  document.addEventListener('keydown', (e) => { const nav = document.querySelector('[data-qside-toc]'); if (e.key === 'Escape' && nav && !nav.hidden) { nav.hidden = true; const ob = document.querySelector('[data-toc-open]'); if (ob) ob.setAttribute('aria-expanded', 'false'); } });
  document.addEventListener('load', (e) => { if (e.target && e.target.tagName === 'IFRAME' && !e.target.matches('[data-wikitext-side]')) build(); }, true);
  document.addEventListener('zury:review-swapped', () => setTimeout(build, 50));
  build();
})();

// Full screen: one icon hides the side column (and brings it back); remembered on this device.
// The icon sits on the side column's left border (a small round tab that follows it); hidden, at the
// article's right edge. Icons: ti-chevron-right, ti-chevron-left.
(function () {
  const root = document.documentElement;
  const KEY = 'zury.sideHidden';
  const mark = () => {
    const on = root.classList.contains('z-side-hidden');
    document.querySelectorAll('[data-side-hide]').forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.title = b.ariaLabel = zt(on ? 'Show the side panel' : 'Hide the side panel'); b.querySelector('i').className = 'ti ti-chevron-' + (on ? 'left' : 'right'); });
    pin();
  };
  let raf = 0;
  const pin = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const b = document.querySelector('[data-side-hide]');
      if (!b || getComputedStyle(b).display === 'none') return;
      const side = document.querySelector('.z-review-side');
      const entry = document.querySelector('.z-review-entry');
      const s = side && side.getClientRects().length ? side.getBoundingClientRect() : null;
      const e = entry ? entry.getBoundingClientRect() : null;
      const head = document.querySelector('.z-review-entry > .z-entry-top');
      // Hidden: just inside the scrolling box, never over its scroll bar.
      const box = document.querySelector('.z-review-card');
      const br = box ? box.getBoundingClientRect() : null;
      const inner = br ? br.left + box.clientLeft + box.clientWidth : document.documentElement.clientWidth;
      const x = s ? s.left : Math.min(document.documentElement.clientWidth, inner) - 2;
      const lead = document.querySelector('.z-full-lead');
      const lr = lead && lead.getClientRects().length ? lead.getBoundingClientRect() : null;
      const top = lr ? lr.top + lr.height / 2 - 40 : (s ? s.top : (head ? head.getBoundingClientRect().bottom - 26 : (e ? e.top : 0)));
      root.style.setProperty('--z-sidetab-x', Math.round(x) + 'px');
      root.style.setProperty('--z-sidetab-y', Math.round(Math.max(top + 40, 20)) + 'px');
    });
  };
  window.addEventListener('resize', pin);
  window.addEventListener('scroll', pin, { passive: true });
  try { if (localStorage.getItem(KEY)) root.classList.add('z-side-hidden'); } catch { /* none */ }
  mark();
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-side-hide]')) return;
    const on = root.classList.toggle('z-side-hidden');
    try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
    mark();
    window.dispatchEvent(new Event('resize'));
  });
  document.addEventListener('zury:review-swapped', mark);
})();

// Tablets and wide screens: the decision is a bar at the bottom of the article (it stays in sight at the foot of the
// window while reading); smaller screens keep it where it was written.
(function () {
  const WIDE = window.matchMedia('(min-width: 768px)');
  const place = () => {
    const form = document.querySelector('[data-review-form], [data-review-foot]');
    const entry = document.querySelector('.z-review-entry');
    if (!form || !entry) return;
    if (!form._zHome) form._zHome = { parent: form.parentNode, mark: form.nextSibling };
    if (WIDE.matches) { if (form.parentNode !== entry) entry.appendChild(form); form.classList.add('is-foot'); }
    else if (form.parentNode !== form._zHome.parent) { form._zHome.parent.insertBefore(form, form._zHome.mark && form._zHome.mark.parentNode === form._zHome.parent ? form._zHome.mark : null); form.classList.remove('is-foot'); }
  };
  place();
  WIDE.addEventListener('change', place);
  document.addEventListener('zury:review-swapped', place);
})();

// Wide screens: the full-screen / back button sits at the right end of the tools, just left of the
// side-panel icon; phones keep it beside the title.
(function () {
  const WIDE = window.matchMedia('(min-width: 992px)');
  const place = () => {
    const btn = document.querySelector('.z-full-lead');
    const bar = document.querySelector('.z-entry-top > .z-mf-bar');
    if (!btn || !bar) return;
    if (!btn._zHome) btn._zHome = { parent: btn.parentNode, mark: btn.nextSibling };
    if (WIDE.matches) { const side = bar.querySelector(':scope > [data-side-hide]'); if (btn.parentNode !== bar || (side && btn.nextElementSibling !== side)) bar.insertBefore(btn, side); btn.classList.add('is-end'); }
    else if (btn.parentNode !== btn._zHome.parent) { btn._zHome.parent.insertBefore(btn, btn._zHome.mark); btn.classList.remove('is-end'); }
  };
  place();
  WIDE.addEventListener('change', place);
  document.addEventListener('zury:review-swapped', place);
})();

// Phones: the figures box folds to its first line with one icon; the choice is remembered in this browser.
(function () {
  const root = document.documentElement;
  const KEY = 'zury.bdgShut';
  const mark = () => { const shut = root.classList.contains('z-bdg-shut'); document.querySelectorAll('[data-bdg-fold]').forEach((b) => { b.setAttribute('aria-expanded', String(!shut)); b.title = b.ariaLabel = zt(shut ? 'Expand' : 'Collapse'); b.querySelector('i').className = 'ti ti-chevron-' + (shut ? 'down' : 'up'); }); };
  try { if (localStorage.getItem(KEY)) root.classList.add('z-bdg-shut'); } catch { /* none */ }
  mark();
  document.addEventListener('click', (e) => {
    if (!e.target.closest || !e.target.closest('[data-bdg-fold]')) return;
    const on = root.classList.toggle('z-bdg-shut');
    try { localStorage.setItem(KEY, on ? '1' : ''); } catch { /* not remembered */ }
    mark();
  });
  document.addEventListener('zury:review-swapped', mark);
})();

// Wide screens: the marking bar is fixed at the foot of the window, lined up with the article column, so it
// never shifts at the top or the end of the page; everything in ⋯ (hold, hand over, report, remove) comes out as labelled buttons.
(function () {
  const WIDE = window.matchMedia('(min-width: 768px)');
  const ROOM = window.matchMedia('(min-width: 1200px)');
  const fit = () => {
    const form = document.querySelector('[data-review-form].is-foot, [data-review-foot].is-foot');
    const entry = document.querySelector('.z-review-entry');
    if (!form || !entry || !WIDE.matches) { document.documentElement.style.removeProperty('--z-foot-w'); return; }
    const r = entry.getBoundingClientRect();
    const root = document.documentElement.style;
    // Narrower than 1200px with the queue beside the article: the bar runs under both, so it stays one row.
    const side = document.querySelector('.z-review-shell > .z-review-side, .z-review-side');
    const s = side && side.getClientRects().length ? side.getBoundingClientRect() : null;
    const right = !ROOM.matches && s && s.left >= r.right - 2 ? s.right : r.right;
    root.setProperty('--z-foot-l', Math.round(r.left) + 'px');
    root.setProperty('--z-foot-w', Math.round(right - r.left) + 'px');
    root.setProperty('--z-foot-h', Math.ceil(form.getBoundingClientRect().height) + 'px');
  };
  const tools = () => {
    const decide = document.querySelector('[data-review-form] .z-decide');
    const more = decide && decide.querySelector('.z-decide-more');
    if (!more) return;
    const menu = more.querySelector('.dropdown-menu');
    const items = [...menu.querySelectorAll('.dropdown-item'), ...decide.querySelectorAll(':scope > .z-decide-tool')];
    items.forEach((el) => {
      if (!el._zHome) el._zHome = { parent: el.parentNode, mark: el.nextSibling, cls: el.className };
      if (ROOM.matches) {
        if (el.parentNode !== decide) { decide.insertBefore(el, more); el.className = 'btn z-decide-tool' + (/text-danger/.test(el._zHome.cls) ? ' is-danger' : ''); el.title = el.textContent.trim(); }
      } else if (el.parentNode !== el._zHome.parent) { el._zHome.parent.insertBefore(el, el._zHome.mark); el.className = el._zHome.cls; }
    });
    more.hidden = ROOM.matches && !menu.querySelector('.dropdown-item');
  };
  const all = () => { tools(); fit(); };
  all();
  window.addEventListener('resize', fit);
  WIDE.addEventListener('change', all); ROOM.addEventListener('change', all);
  document.addEventListener('zury:review-swapped', () => setTimeout(all, 0));
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-review-full], [data-side-hide]')) setTimeout(fit, 80); });
  if (window.ResizeObserver) { const ro = new ResizeObserver(fit); const watch = () => { ro.disconnect(); const en = document.querySelector('.z-review-entry'); const fm = document.querySelector('[data-review-form], [data-review-foot]'); if (en) ro.observe(en); if (fm) ro.observe(fm); }; watch(); document.addEventListener('zury:review-swapped', watch); }
})();

// The reviewer list (ask / hand to another reviewer) closes on a click elsewhere or Esc.
(function () {
  const shut = () => { const d = document.querySelector('.z-review-handover'); if (d && !d.hidden) { d.hidden = true; d.open = false; } };
  document.addEventListener('click', (e) => { if (e.target.closest && !e.target.closest('.z-review-handover, [data-open-handover]')) shut(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });
})();

// Phones: the figures sit open under the title at the start; the info icon in the tools (always there) hides
// or shows them in place, and further down opens them as a panel right under the title bar (closed by the
// icon again, a tap elsewhere, Esc or scrolling on). Icon: ti-info-circle.
(function () {
  const root = document.documentElement;
  const PHONE = window.matchMedia('(max-width: 767.98px)');
  root.classList.remove('z-bdg-shut');
  const box = () => document.querySelector('.z-review-entry > .z-entry-badges');
  const edge = () => { const t = document.querySelector('.z-review-entry > .z-entry-top'); return t ? t.getBoundingClientRect().bottom : 0; };
  // Where the page scrolls (in full screen it is the review card, not the window).
  const scroller = () => { const c = document.querySelector('.z-review-card'); return c && c.scrollHeight > c.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(c).overflowY) ? c : null; };
  const down = () => { const c = scroller(); return c ? c.scrollTop : (window.scrollY || 0); };
  let limit = 0, from = 0, raf = 0;
  const mark = () => { const on = root.classList.contains('z-info-float') || (!root.classList.contains('z-info-away') && !root.classList.contains('z-info-hide')); document.querySelectorAll('[data-info-open]').forEach((b) => { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('is-on', on); }); };
  const shut = () => { if (!root.classList.contains('z-info-float')) return; root.classList.remove('z-info-float'); mark(); };
  const check = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const b = box();
      if (!b || !PHONE.matches) { root.classList.remove('z-info-away', 'z-info-float'); return; }
      root.style.setProperty('--z-info-top', Math.round(edge()) + 'px');
      if (!root.classList.contains('z-info-float')) limit = b.getBoundingClientRect().bottom - edge() + down();
      const away = down() > Math.max(limit, 0) + 4;
      const was = root.classList.contains('z-info-away');
      root.classList.toggle('z-info-away', away);
      if (!away) shut();
      if (was !== away) mark();
      else if (root.classList.contains('z-info-float') && Math.abs(down() - from) > 60) shut();
    });
  };
  document.addEventListener('click', (e) => {
    const t = e.target.closest && e.target.closest('[data-info-open]');
    const b = box();
    if (!t) {
      if (b && !b.contains(e.target)) shut();
      // One tool open at a time: opening another menu folds the info away.
      if (b && PHONE.matches && e.target.closest && e.target.closest('.z-mf-bar :is([data-toc-open], .z-issues-head, [data-issues-fold], [data-bs-toggle="dropdown"], [data-dm-open])') && !root.classList.contains('z-info-away') && !root.classList.contains('z-info-hide')) { root.classList.add('z-info-hide'); mark(); }
      return;
    }
    if (!b || !PHONE.matches) return;
    if (root.classList.contains('z-info-float')) { shut(); return; }
    if (!root.classList.contains('z-info-away')) { root.classList.toggle('z-info-hide'); mark(); return; }
    root.style.setProperty('--z-info-top', Math.round(edge()) + 'px');
    root.classList.add('z-info-float');
    from = down();
    mark();
  });
  document.addEventListener('scroll', check, { passive: true, capture: true });
  window.addEventListener('resize', check);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') shut(); });
  document.addEventListener('zury:review-swapped', () => { root.classList.remove('z-info-float'); mark(); check(); });
  PHONE.addEventListener('change', check);
  mark(); check();
})();

// The queue's tabs stay on top, its search right under them: tell CSS how tall the tabs are.
(function () {
  const set = () => { const h = document.querySelector('.z-qside > .z-qside-head'); if (h) document.documentElement.style.setProperty('--z-qhead-h', h.offsetHeight + 'px'); };
  set();
  window.addEventListener('resize', set);
  document.addEventListener('zury:review-swapped', set);
  const h = document.querySelector('.z-qside > .z-qside-head');
  if (h && window.ResizeObserver) new ResizeObserver(set).observe(h);
})();

// Ready reasons already in the comment show as picked (a tick, tinted).
function markReasons() {
  const box = document.getElementById('comment');
  const parts = box ? box.value.split(/;\s*/).map((x) => x.trim()) : [];
  document.querySelectorAll('[data-reason]').forEach((b) => { const on = parts.includes(b.dataset.reason); b.classList.toggle('is-active', on); b.setAttribute('aria-pressed', String(on)); });
}
document.addEventListener('input', (e) => { if (e.target && e.target.id === 'comment') markReasons(); });
document.addEventListener('zury:review-swapped', markReasons);
markReasons();

// The soft white edge under the title bar shows only over the article scrolling beneath it, never over the
// figures right under the bar.
(function () {
  let raf = 0;
  const check = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const top = document.querySelector('.z-review-entry > .z-entry-top');
      if (!top) return;
      const b = document.querySelector('.z-review-entry > .z-entry-badges');
      const r = b && b.getClientRects().length ? b.getBoundingClientRect() : null;
      document.documentElement.classList.toggle('z-top-fade', !r || r.bottom <= top.getBoundingClientRect().bottom + 1);
    });
  };
  document.addEventListener('scroll', check, { passive: true, capture: true });
  window.addEventListener('resize', check);
  document.addEventListener('zury:review-swapped', check);
  check();
})();

// Tablets and wide screens: the open entry's appeal and the other reviewers' decisions sit right under its row in
// the queue list (in sight at the top), not at the far end of the side column; phones keep them in place.
(function () {
  const WIDE = window.matchMedia('(min-width: 768px)');
  const boxes = () => [...document.querySelectorAll('.z-appeal-here, .z-others-card')];
  const place = () => {
    const items = boxes();
    if (!items.length) return;
    items.forEach((el) => { if (!el._zHome) el._zHome = { parent: el.parentNode, mark: el.nextSibling }; });
    let wrap = document.querySelector('.z-qs-detail');
    const list = document.querySelector('.z-qside .z-qside-list:not([hidden])');
    const cur = WIDE.matches && list ? list.querySelector('.z-qsrow.is-current') : null;
    if (!cur) {
      items.forEach((el) => { if (el.parentNode !== el._zHome.parent) el._zHome.parent.insertBefore(el, el._zHome.mark && el._zHome.mark.parentNode === el._zHome.parent ? el._zHome.mark : null); });
      if (wrap) wrap.remove();
      return;
    }
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'z-qs-detail'; }
    if (wrap.previousElementSibling !== cur) cur.after(wrap);
    items.forEach((el) => { if (el.parentNode !== wrap) wrap.appendChild(el); });
  };
  document.addEventListener('zury:qside-tab', () => setTimeout(place, 0));
  WIDE.addEventListener('change', place);
  document.addEventListener('zury:review-swapped', () => setTimeout(place, 0));
  place();
})();
