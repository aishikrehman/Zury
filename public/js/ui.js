// Small behaviours that would otherwise need inline handlers (blocked by the CSP).
document.addEventListener('click', (e) => {
  if (e.target.closest('[data-print]')) window.print();
});
// A list loads in place: filters, search, page numbers, sorting and the view switch fetch the new list and swap
// it in, with no page reload; while it comes, the old rows turn into grey placeholders (only if it takes a moment,
// so a quick answer doesn't flash). A search box keeps its cursor; only the latest answer is shown.
var zuryLiveSeq = 0;
function zuryLiveLoad(card, url, opts = {}) {
  const pick = card.matches('[data-live]') ? '[data-live]:not([data-chat])' : 'main';
  if (card.matches('main')) card = document.querySelector('main');
  const seq = ++zuryLiveSeq;
  const typing = opts.typing || null;
  const wait = setTimeout(() => card.classList.add('is-loading'), 150);
  return fetch(url, { headers: { Accept: 'text/html' } }).then((r) => r.text()).then((html) => {
    clearTimeout(wait);
    if (seq !== zuryLiveSeq) return;
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const next = doc.querySelector(pick);
    if (!next || (pick === 'main' && window.zuryHeavy && next.querySelector(window.zuryHeavy))) { location.href = url; return; }
    if (pick === 'main' && doc.title) document.title = doc.title;
    const q = typing ? typing.value : null, at = typing ? typing.selectionStart : 0;
    card.replaceWith(next);
    if (opts.push) history.pushState({ zNav: 1 }, '', url); else history.replaceState(history.state, '', url);
    if (window.zuryNavShown) window.zuryNavShown();
    next.dispatchEvent(new CustomEvent('zury:refreshed', { bubbles: true }));
    if (typing) { const box = next.querySelector('[data-live-search][name="' + typing.name + '"]'); if (box) { box.value = q; box.focus(); try { box.setSelectionRange(at, at); } catch (_) {} } }
    // A new page of the list: its top comes into view if it was scrolled away.
    if (opts.push) { const top = next.getBoundingClientRect().top; if (top < 0) window.scrollBy({ top: top - 70, behavior: 'smooth' }); }
  }).catch(() => { clearTimeout(wait); location.href = url; });
}
// The live card a form sits in, or else the page's main area (for a search box on a page without one).
var zuryLiveCard = (form) => form.closest('[data-live]:not([data-chat])') || ((form.method || 'get').toLowerCase() === 'get' && form.closest('main'));
function zuryLiveSubmit(form) {
  const card = zuryLiveCard(form);
  if (!card || !window.fetch) { form.submit(); return; }
  const to = new URL(form.getAttribute('action') || location.pathname, location.href);
  const url = to.pathname + '?' + new URLSearchParams([...new FormData(form)].filter(([, v]) => v !== '')).toString() + to.hash;
  const typing = document.activeElement && form.contains(document.activeElement) && document.activeElement.matches('[data-live-search]') ? document.activeElement : null;
  zuryLiveLoad(card, url, { typing });
}
document.addEventListener('change', (e) => {
  if (e.target.matches('[data-autosubmit]')) zuryLiveSubmit(e.target.form);
});
// A search box searches as you type (a short pause after the last key); Enter or the phone's search key does the
// same at once.
var zuryLiveTimer;
document.addEventListener('input', (e) => {
  if (!e.target.matches('[data-live-search]')) return;
  clearTimeout(zuryLiveTimer);
  const form = e.target.form;
  zuryLiveTimer = setTimeout(() => zuryLiveSubmit(form), 400);
});
document.addEventListener('submit', (e) => {
  const box = e.target.querySelector && e.target.querySelector('[data-live-search]');
  if (!box || !zuryLiveCard(e.target) || !window.fetch) return;
  e.preventDefault(); clearTimeout(zuryLiveTimer); zuryLiveSubmit(e.target);
});
// Links inside a list that only change the list (page numbers, sorting, the view switch, reset) load it in place.
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('a[href]');
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || !window.fetch) return;
  if ((a.target && a.target !== '_self') || a.hasAttribute('download') || a.hasAttribute('data-bs-toggle') || a.hasAttribute('data-no-live')) return;
  if (a.origin !== location.origin || a.getAttribute('href').startsWith('#') || !a.closest('main, .z-evhead-tabs')) return;
  if (/\.(csv|json|zip|pdf|xlsx?|txt)$|\/(export|download|login|auth|preferences)\b|^\/notifications\/\d/.test(a.pathname)) return;
  const samePage = a.pathname === location.pathname;
  const tab = a.closest('.z-evhead-tabs, .nav-tabs, [role="tablist"], .z-ptabs, .z-config-tabs, .z-set-nav');
  if (!samePage && !tab) return;
  if (samePage && a.search === location.search && a.hash) return;
  // (Other pages and tabs: nav.js loads the whole page in place, when it is there.)
  const card = (samePage && a.closest('[data-live]:not([data-chat])')) || (!window.__zNav && document.querySelector('main'));
  if (!card) return;
  e.preventDefault();
  zuryLiveLoad(card, a.pathname + a.search + a.hash, { push: true });
});
// Back and forward after an in-place load: show that address's page.
if (!window.__zNav) window.addEventListener('popstate', () => location.reload());

// "/" jumps to the search box, as on GitHub (not while typing in a field).
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.target instanceof Element && e.target.closest('input, textarea, select, [contenteditable]')) return;
  const search = document.querySelector('[data-hotkey="/"]');
  if (search) {
    e.preventDefault();
    search.focus();
  }
});

// One popup for every question and warning, instead of the browser's own alert, confirm and prompt boxes:
// zDialog.confirm(text) and zDialog.prompt(text, { min }) give a Promise; zDialog.alert(text) shows a note.
window.zDialog = (() => {
  const tr = (s) => (window.zt ? window.zt(s) : s);
  let dlg = null;
  const build = () => {
    dlg = document.createElement('dialog');
    dlg.className = 'z-dlg';
    dlg.innerHTML = '<form method="dialog"><div class="z-dlg-body"><span class="z-dlg-ico"><i class="ti"></i></span><div class="z-dlg-text"></div></div><textarea class="form-control z-dlg-input" rows="3"></textarea><div class="z-dlg-foot"><button type="button" class="btn z-dlg-no"></button><button type="submit" class="btn z-dlg-yes"></button></div></form>';
    document.body.appendChild(dlg);
  };
  // kind: 'confirm' | 'prompt' | 'alert'. Resolves with true/false, the text typed (or null), or nothing.
  const open = (kind, text, o = {}) => new Promise((resolve) => {
    if (!dlg) build();
    const danger = !!o.danger;
    dlg.classList.toggle('is-danger', danger);
    dlg.querySelector('.z-dlg-ico .ti').className = 'ti ti-' + (kind === 'prompt' ? 'pencil' : kind === 'alert' ? 'info-circle' : danger ? 'alert-triangle' : 'help-circle');
    dlg.querySelector('.z-dlg-text').textContent = text || '';
    const input = dlg.querySelector('.z-dlg-input');
    input.hidden = kind !== 'prompt'; input.value = ''; input.minLength = o.min || 0; input.required = kind === 'prompt';
    const yes = dlg.querySelector('.z-dlg-yes'); const no = dlg.querySelector('.z-dlg-no');
    yes.textContent = kind === 'alert' ? tr('Close') : tr('Continue');
    yes.className = 'btn z-dlg-yes ' + (danger ? 'btn-danger' : 'btn-primary');
    no.textContent = tr('Cancel'); no.hidden = kind === 'alert';
    let done = false;
    const finish = (v) => { if (done) return; done = true; dlg.close(); resolve(v); };
    no.onclick = () => finish(kind === 'prompt' ? null : false);
    dlg.onsubmit = (e) => { e.preventDefault(); if (kind === 'prompt' && input.value.trim().length < (o.min || 1)) { input.classList.add('is-invalid'); input.focus(); return; } finish(kind === 'prompt' ? input.value.trim() : true); };
    dlg.oncancel = (e) => { e.preventDefault(); finish(kind === 'prompt' ? null : kind === 'alert' ? undefined : false); };
    dlg.onclick = (e) => { if (e.target === dlg) finish(kind === 'prompt' ? null : kind === 'alert' ? undefined : false); };
    input.oninput = () => input.classList.remove('is-invalid');
    dlg.showModal();
    (kind === 'prompt' ? input : yes).focus();
  });
  // A form or button that removes or deletes something gets a red button.
  const looksDanger = (el) => !!(el && (el.matches('.btn-danger, .btn-ghost-danger, .is-danger, .text-danger') || el.querySelector('.ti-trash, .ti-x')));
  return { confirm: (t, o) => open('confirm', t, o), prompt: (t, o) => open('prompt', t, o), alert: (t, o) => open('alert', t, o), looksDanger };
})();

// Forms that undo or remove something ask first: <form data-confirm="Remove this entry?">.
// The question is held back (nothing else hears the submit) until the popup is answered; then it is sent again.
document.addEventListener('submit', (e) => {
  const form = e.target;
  // The button pressed may ask its own question (a Delete button inside an edit form).
  const ask = (e.submitter && e.submitter.dataset.confirm) || (form instanceof HTMLFormElement && form.dataset.confirm);
  if (!ask || form._zAsked) return;
  e.preventDefault(); e.stopImmediatePropagation();
  const by = e.submitter || null;
  zDialog.confirm(ask, { danger: zDialog.looksDanger(by) || zDialog.looksDanger(form) }).then((ok) => {
    if (!ok) return;
    form._zAsked = true;
    form.requestSubmit(by && by.form === form ? by : undefined);
  });
}, true);

// Once a submit has been heard (sent, or handled by a script), the next one asks again.
document.addEventListener('submit', (e) => { if (e.target) e.target._zAsked = false; });

// Links that leave for another site ask first: <a data-confirm="Open it on Fountain?">.
document.addEventListener('click', (e) => {
  const a = e.target instanceof Element && e.target.closest('a[data-confirm]');
  if (!a) return;
  e.preventDefault();
  zDialog.confirm(a.dataset.confirm).then((ok) => {
    if (!ok) return;
    if (a.target === '_blank') window.open(a.href, '_blank', 'noopener'); else window.location.href = a.href;
  });
});

// Coming back from one of the Manage popup's buttons (#manage) opens it again.
if (window.location.hash === '#manage') {
  window.addEventListener('load', () => {
    const btn = document.querySelector('[data-bs-target="#event-controls"]');
    if (btn) btn.click();
    history.replaceState(null, '', window.location.pathname + window.location.search);
  });
}

// The chat list's box: filters the conversations as one types, and suggests usernames to start a new one.
(function () {
  const box = document.querySelector('[data-msg-search]');
  if (!box) return;
  const list = document.getElementById(box.getAttribute('list'));
  let timer = null;
  box.addEventListener('input', () => {
    const q = box.value.trim().toLowerCase();
    document.querySelectorAll('.z-msg-row[data-name]').forEach((row) => { row.hidden = q !== '' && !row.dataset.name.includes(q); });
    clearTimeout(timer);
    if (!list || q.length < 2) return;
    timer = setTimeout(() => {
      fetch('/api/users?q=' + encodeURIComponent(box.value.trim()), { headers: { Accept: 'application/json' } })
        .then((r) => (r.ok ? r.json() : [])).catch(() => [])
        .then((items) => { list.innerHTML = ''; items.slice(0, 10).forEach((it) => { const o = document.createElement('option'); o.value = it.value; list.appendChild(o); }); });
    }, 250);
  });
  // Enter with nothing typed does nothing.
  box.form.addEventListener('submit', (e) => { if (!box.value.trim()) e.preventDefault(); });
}());

// A search box that hides table rows not matching it: <input data-filter-rows="#table">.
// Rows carry their text in data-filter-text; a detail row right after a row follows it.
document.addEventListener('input', (e) => {
  const box = e.target;
  if (!(box instanceof HTMLInputElement) || !box.dataset.filterRows) return;
  const q = box.value.trim().toLowerCase();
  document.querySelectorAll(`${box.dataset.filterRows} tbody tr[data-filter-text]`).forEach((row) => {
    const hide = q !== '' && !row.dataset.filterText.includes(q);
    row.hidden = hide;
    const next = row.nextElementSibling;
    if (next && !next.dataset.filterText && next.classList.contains('collapse')) next.hidden = hide;
  });
});


// Row checkboxes with a "select all" box and a bar that appears when something is picked.
document.addEventListener('change', (e) => {
  const box = e.target;
  if (!(box instanceof HTMLInputElement)) return;
  const group = box.dataset.checkAll || box.dataset.check;
  if (!group) return;
  const boxes = [...document.querySelectorAll(`[data-check="${group}"]`)];
  if (box.dataset.checkAll) boxes.forEach((b) => { b.checked = box.checked; });
  const n = boxes.filter((b) => b.checked).length;
  // The select-all box shows the rows: ticked when all are, half when some are.
  document.querySelectorAll(`[data-check-all="${group}"]`).forEach((a) => { a.checked = n > 0 && n === boxes.length; a.indeterminate = n > 0 && n < boxes.length; });
  let bar = document.querySelector(`[data-live] [data-bulk-bar="${group}"]`) || document.querySelector(`[data-bulk-bar="${group}"]`);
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


// Display options: switch at once (class on <html>), save in the background, keep the panel open.
document.addEventListener('click', (e) => {
  const sw = e.target instanceof Element && e.target.closest('[data-ui-switch], [data-ui-theme], [data-ui-palette]');
  if (!sw) return;
  e.preventDefault();
  const html = document.documentElement;
  let query;
  if (sw.dataset.uiTheme) {
    html.classList.remove('z-theme-light', 'z-theme-dark');
    if (sw.dataset.uiTheme !== 'auto') html.classList.add(`z-theme-${sw.dataset.uiTheme}`);
    document.querySelectorAll('[data-ui-theme]').forEach((b) => { const on = b.dataset.uiTheme === sw.dataset.uiTheme; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    query = `theme=${sw.dataset.uiTheme}`;
  } else if (sw.dataset.uiPalette) {
    // Colours: full, soft or one, everywhere at once.
    const p = sw.dataset.uiPalette;
    html.classList.remove('z-pal-soft', 'z-pal-mono', 'z-mono');
    if (p !== 'multi') html.classList.add(`z-pal-${p}`);
    if (p === 'mono') html.classList.add('z-mono');
    document.querySelectorAll('[data-ui-palette]').forEach((b) => { const on = b.dataset.uiPalette === p; b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
    query = `palette=${p}`;
  } else {
    const on = sw.getAttribute('aria-checked') !== 'true';
    html.classList.toggle(sw.dataset.uiClass, on);
    // The menu's icon and the settings switch are the same choice: keep both in step.
    document.querySelectorAll(`[data-ui-switch="${sw.dataset.uiSwitch}"]`).forEach((b) => {
      b.setAttribute('aria-checked', String(on));
      const box = b.querySelector('input');
      if (box) box.checked = on;
    });
    query = `${sw.dataset.uiSwitch}=${on ? 1 : 0}`;
  }
  fetch(`/preferences/display?${query}`, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {});
});

// Settings → Accessibility: each switch applies at once (class on <html>) and saves in the background.
document.addEventListener('change', (e) => {
  const box = e.target;
  if (!(box instanceof HTMLInputElement) || !box.dataset.uiSet) return;
  document.documentElement.classList.toggle(box.dataset.uiClass, box.checked);
  fetch(`/preferences/display?${box.dataset.uiSet}=${box.checked ? 1 : 0}`, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {});
});

// Messages after an action float in a corner; good news fades by itself.
// Also one brought in later (the review window loads the next entry in place).
(function () {
  const hide = (toast) => { toast.classList.add('is-hiding'); setTimeout(() => toast.remove(), 300); };
  const arm = (toast) => { if (toast.dataset.armed) return; toast.dataset.armed = '1'; if (toast.hasAttribute('data-autohide')) setTimeout(() => hide(toast), 5000); };
  document.querySelectorAll('.z-toast').forEach(arm);
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-toast-close]'); if (b && b.closest('.z-toast')) hide(b.closest('.z-toast')); });
  document.addEventListener('zury:review-swapped', () => document.querySelectorAll('.z-toast').forEach(arm));
})();

// Import from Fountain: the event type only matters for a new event.
(function () {
  const target = document.querySelector('[data-import-target]');
  const only = document.querySelector('[data-new-only]');
  if (target && only) target.addEventListener('change', () => { only.hidden = Boolean(target.value); });
})();

// Links marked data-swap="<id>" (the calendar's arrows) load the next view of that part
// only: no page reload, and the address follows so Back works.
(function () {
  async function swap(url, id, push) {
    const target = document.getElementById(id);
    if (!target) return (window.location.href = url);
    target.style.opacity = '0.55';
    try {
      const res = await fetch(url, { headers: { 'X-Requested-With': 'zury' } });
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const fresh = doc.getElementById(id);
      if (!fresh) throw new Error('missing');
      target.replaceWith(fresh);
      if (push) history.pushState({ swap: id }, '', url);
    } catch {
      window.location.href = url;
    }
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[data-swap]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    swap(a.href, a.dataset.swap, true);
  });
  window.addEventListener('popstate', (e) => { if (e.state && e.state.swap) swap(location.href, e.state.swap, false); });
})();

// In-place editing: [data-inline] forms show their value with a pencil; the pencil turns
// them into fields, Cancel puts the value back. One pattern for every such field.
document.addEventListener('click', (e) => {
  const open = e.target.closest('[data-inline-open]');
  const cancel = e.target.closest('[data-inline-cancel]');
  const form = (open || cancel)?.closest('[data-inline]');
  if (!form) return;
  if (open) {
    form.classList.add('is-editing');
    form.querySelector('.z-inline-edit input, .z-inline-edit textarea, .z-inline-edit select')?.focus();
  } else {
    form.reset();
    form.classList.remove('is-editing');
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  const form = e.target.closest && e.target.closest('[data-inline].is-editing');
  if (form) { form.reset(); form.classList.remove('is-editing'); }
});

// New series: is the name free? Checked a moment after typing stops.
(function () {
  const status = document.querySelector('[data-series-address-status]');
  const input = status && document.getElementById('slug');
  if (!input) return;
  let timer = null;
  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!input.value.trim()) { status.textContent = ''; return; }
      try {
        const r = await (await fetch('/api/address?kind=series&slug=' + encodeURIComponent(input.value.trim()))).json();
        status.className = 'small mt-1 ' + (r.free ? 'text-success' : 'text-danger');
        status.textContent = r.free ? zt('Free: {path}', { path: r.path }) : r.reason === 'form' ? zt('Use lowercase letters, numbers and hyphens.') : zt('Taken.');
      } catch { status.textContent = ''; }
    }, 350);
  });
})();

// A select that opens another page when changed (data-nav: the address, the value appended).
document.querySelectorAll('select[data-nav]').forEach((sel) => sel.addEventListener('change', () => { location.search = sel.dataset.nav + encodeURIComponent(sel.value); }));
// Boxes that only make sense with another one ticked (data-needs-event needs [data-needed-by]).
document.querySelectorAll('[data-needed-by]').forEach((main) => {
  const sync = () => document.querySelectorAll('[data-needs-event]').forEach((b) => { b.disabled = !main.checked; if (!main.checked) b.checked = false; });
  main.addEventListener('change', sync);
  // The event list under it (copying an edition): shown only with it ticked, every event ticked again when it comes back.
  main.addEventListener('change', () => document.querySelectorAll('[data-pick-events]').forEach((box) => { box.hidden = !main.checked; if (main.checked) box.querySelectorAll('input[type="checkbox"]').forEach((b) => { b.checked = true; }); }));
});

// Fountain imports: while the import runs, how many of its articles are in.
document.querySelectorAll('form').forEach((form) => {
  const code = form.querySelector('input[name="code"]');
  if (!code || !/fountain/.test(form.action)) return;
  form.addEventListener('submit', () => {
    const btn = form.querySelector('button[type="submit"]');
    const out = document.createElement('div');
    out.className = 'small text-secondary mt-2';
    out.setAttribute('aria-live', 'polite');
    form.appendChild(out);
    if (btn) btn.disabled = true;
    const raw = code.value.trim();
    const key = (raw.match(/editathons\/([^/?#]+)/) || [null, raw])[1];
    const tick = async () => {
      try {
        const p = await (await fetch('/api/fountain-progress?code=' + encodeURIComponent(key))).json();
        out.textContent = p && p.total ? `${p.done} / ${p.total}` : '…';
      } catch { /* next time */ }
    };
    tick();
    setInterval(tick, 1000);
  });
});

(() => {
  // Lists that refresh themselves (not a chat: its own script brings new messages, and its box keeps what is typed).
  const live = document.querySelector('[data-live=""]');
  if (!live) return;
  let busy = false;
  let lastHtml = null; // the list as the server last gave it
  // A quiet refresh keeps what the reader set: which groups are open or folded, and the people's order.
  const keep = () => {
    const folded = new Map([...live.querySelectorAll('[data-group-toggle]')].map((r) => [r.dataset.groupToggle, r.classList.contains('is-folded')]));
    const s = live.querySelector('.z-psort[aria-sort]');
    const ex = live.querySelector('[data-pexpand]');
    const only = new Map([...live.querySelectorAll('[data-group-toggle][data-only]')].map((r) => [r.dataset.groupToggle, r.dataset.only]));
    return { only, folded, sort: s ? { i: s.dataset.psort, dir: s.getAttribute('aria-sort') } : null, all: ex ? ex.getAttribute('aria-pressed') : null };
  };
  const restore = ({ only, folded, sort, all }) => {
    if (only) only.forEach((v, id) => { const r = live.querySelector(`[data-group-toggle="${id}"]`); if (r) r.dataset.only = v; });
    const ex = all && live.querySelector('[data-pexpand]');
    if (ex) { const on = all === 'true'; ex.setAttribute('aria-pressed', String(on)); ex.querySelector('.ti').className = 'ti ' + (on ? 'ti-chevrons-up' : 'ti-chevrons-down'); const lb = ex.querySelector('[data-pexpand-label]'); if (lb) lb.textContent = zt(on ? 'Close all' : 'Open all'); }
    live.querySelectorAll('[data-group-toggle]').forEach((r) => {
      const id = r.dataset.groupToggle;
      if (!folded.has(id)) return;
      const f = folded.get(id);
      r.classList.toggle('is-folded', f);
      live.querySelectorAll(`tr[data-group="${id}"]`).forEach((x) => { x.hidden = f; });
    });
    const b = sort && live.querySelector(`.z-group-head .z-psort[data-psort="${sort.i}"]`);
    if (b) { b.closest('tr').querySelectorAll('.z-psort').forEach((x) => x.removeAttribute('aria-sort')); b.setAttribute('aria-sort', sort.dir === 'descending' ? 'ascending' : 'descending'); b.click(); }
  };
  async function load(url, push) {
    if (busy) return;
    busy = true;
    try {
      const res = await fetch(url, { headers: { 'X-Requested-With': 'fetch' } });
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const fresh = doc.querySelector('[data-live=""]');
      // A quiet refresh changes nothing on screen unless the list itself changed since it was last read.
      const html = fresh && fresh.innerHTML;
      const same = !push && html === lastHtml;
      if (fresh) lastHtml = html;
      if (fresh && !same) {
        const was = push ? null : keep();
        // A quiet refresh redraws the list: no opening animation for what was already open.
        if (!push) { live.classList.add('z-no-anim'); setTimeout(() => live.classList.remove('z-no-anim'), 3000); }
        live.innerHTML = fresh.innerHTML;
        if (push) history.pushState(null, '', String(url).replace(/\?$/, ''));
        // Open groups first, then tell the page: the open people's entries are loaded again on that signal.
        if (was) restore(was);
        live.dispatchEvent(new CustomEvent('zury:refreshed', { bubbles: true }));
        if (window.zuryCharts) window.zuryCharts(live);
      }
    } catch { /* keep the list as it is */ }
    busy = false;
  }
  const sameList = (href) => { try { const u = new URL(href, location.href); return u.pathname === location.pathname; } catch { return false; } };
  live.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (a && !a.target && sameList(a.href) && !e.ctrlKey && !e.metaKey) { e.preventDefault(); load(a.href, true); }
  });
  live.addEventListener('submit', (e) => {
    const form = e.target;
    if (form.method.toLowerCase() === 'get') { e.preventDefault(); load(`${location.pathname}?${new URLSearchParams(new FormData(form))}`, true); return; }
    // Other forms (withdraw, remove, review) go the normal way: their confirmation and message show.
  }, true);
  window.addEventListener('popstate', () => load(location.href, false));
  // No timer of its own: the list is read again when the reader comes back to it (from the review tab,
  // another window, or Back), and redrawn only if it changed. "Live" keeps it updating every 20 seconds.
  let liveTimer = null;
  const quiet = () => {
    if (!live.isConnected) { clearInterval(liveTimer); return; } // left for another page
    if (document.hidden || live.querySelector('input[type=checkbox]:checked') || live.contains(document.activeElement) && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) return;
    load(location.href, false);
  };
  // On leaving, the list as it stands is read once, so the first return redraws only if something changed.
  const note = () => { if (lastHtml !== null || busy || !live.isConnected) return; fetch(location.href, { headers: { 'X-Requested-With': 'fetch' } }).then((r) => r.text()).then((t) => { const f = new DOMParser().parseFromString(t, 'text/html').querySelector('[data-live=""]'); if (f && lastHtml === null) lastHtml = f.innerHTML; }).catch(() => {}); };
  document.addEventListener('visibilitychange', () => { if (document.hidden) note(); else quiet(); });
  window.addEventListener('blur', note);
  window.addEventListener('focus', quiet);
  window.addEventListener('pageshow', (e) => { if (e.persisted) quiet(); });
  // "Live updates" (display menu): while on, the list is read again every 20 seconds.
  const setTimer = () => { clearInterval(liveTimer); let on = false; try { on = localStorage.getItem('zury.live') === '1'; } catch { /* off */ } liveTimer = on ? setInterval(quiet, 20000) : null; };
  document.addEventListener('zury:live', () => { setTimer(); if (liveTimer) quiet(); });
  setTimer();

})();

// Inside the quick-look popup: only the page itself, without the site's header and footer.
if (window.self !== window.top) document.documentElement.classList.add('z-embed');

// Copy buttons.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-copy]');
  if (!b || !navigator.clipboard) return;
  navigator.clipboard.writeText(b.dataset.copy.startsWith('/') ? location.origin + b.dataset.copy : b.dataset.copy).then(() => {
    const i = b.querySelector('i');
    b.classList.add('is-copied');
    if (i && !i.dataset.was) { i.dataset.was = i.className; i.className = 'ti ti-check' + (/\bme-1\b/.test(i.className) ? ' me-1' : ''); }
    setTimeout(() => { b.classList.remove('is-copied'); if (i && i.dataset.was) { i.className = i.dataset.was; delete i.dataset.was; } }, 1500);
  });
});

// Title suggestions while typing (from the event's wikis), in our own list.
(() => {
  const input = document.querySelector('input[data-suggest]');
  if (!input || !input.dataset.suggest) return;
  const hosts = input.dataset.suggest.split(','); const ns = input.dataset.suggestNs || '0';
  const list = input.parentElement.querySelector('.z-suggest-list');
  let timer; let n = 0; let active = -1;
  const hide = () => { list.hidden = true; active = -1; };
  input.addEventListener('input', () => {
    clearTimeout(timer);
    const q = input.value.trim();
    if (!q || /^https?:/i.test(q)) return hide();
    timer = setTimeout(async () => {
      const my = ++n;
      const all = await Promise.all(hosts.map((h) => fetch(`https://${h}/w/api.php?action=query&list=prefixsearch&pssearch=${encodeURIComponent(q)}&psnamespace=${ns}&pslimit=8&format=json&origin=*`).then((r) => r.json()).then((j) => (j.query?.prefixsearch || []).map((p) => ({ title: p.title, host: h }))).catch(() => [])));
      if (my !== n) return;
      const items = all.flat().slice(0, 8);
      list.innerHTML = '';
      items.forEach((it) => {
        const b = document.createElement('button');
        b.type = 'button'; b.className = 'list-group-item list-group-item-action';
        b.textContent = it.title;
        if (hosts.length > 1) { const s = document.createElement('small'); s.className = 'text-secondary ms-2'; s.textContent = it.host; b.append(s); }
        b.addEventListener('mousedown', (e) => { e.preventDefault(); input.value = hosts.length > 1 ? `https://${it.host}/wiki/${encodeURIComponent(it.title.replace(/ /g, '_'))}` : it.title; hide(); });
        list.append(b);
      });
      list.hidden = !items.length; active = -1;
    }, 200);
  });
  input.addEventListener('keydown', (e) => {
    const els = [...list.children]; if (list.hidden || !els.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); active = (active + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length; els.forEach((x, i) => x.classList.toggle('active', i === active)); }
    else if (e.key === 'Enter' && active >= 0) { e.preventDefault(); els[active].dispatchEvent(new MouseEvent('mousedown')); }
    else if (e.key === 'Escape') hide();
  });
  input.addEventListener('blur', () => setTimeout(hide, 100));
})();

// Forms that ask one thing first (an appeal's reason).
document.addEventListener('submit', (e) => {
  const f = e.target;
  const src = e.submitter && e.submitter.dataset.ask ? e.submitter : f;
  if (!src.dataset || !src.dataset.ask) return;
  const field = f.querySelector(`[name="${src.dataset.ask}"]`);
  if (field && !field.value) {
    e.preventDefault(); e.stopImmediatePropagation();
    const by = e.submitter || null;
    zDialog.prompt(src.dataset.askText || '', { min: src.dataset.ask === 'reason' ? 10 : 1 }).then((v) => {
      if (!v) return;
      field.value = v;
      f.requestSubmit(by && by.form === f ? by : undefined);
    });
  }
}, true);

// Submitting: each requirement is checked off on screen, one after another, while the entries are checked.
(() => {
  const form = document.querySelector('form[data-check-anim]');
  const holder = document.querySelector('[data-check-steps]');
  if (!form || !holder) return;
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    // The step bar: title done, checking now.
    const steps = document.querySelector('[data-steps]');
    if (steps) { steps.children[0].className = 'is-done'; steps.children[1].className = 'is-now'; steps.children[2].className = ''; }
    const rules = [...document.querySelectorAll('[data-check-rules] [data-rule], [data-check-rules] .z-rule-where')].map((x) => x.textContent.trim()).filter(Boolean);
    const box = document.createElement('div');
    box.className = 'z-checking';
    box.innerHTML = '<div class="z-checking-card"><div class="fw-bold mb-3"></div><ul class="list-unstyled m-0"></ul></div>';
    box.querySelector('.fw-bold').textContent = holder.dataset.title;
    const ul = box.querySelector('ul');
    rules.forEach((r) => { const li = document.createElement('li'); li.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span><span></span>'; li.lastChild.textContent = r; ul.append(li); });
    // In the page under the form (old results make way), not as a pop-up.
    const slot = document.querySelector('[data-check-slot]');
    if (slot) { box.classList.add('is-inline'); slot.replaceChildren(box); document.querySelectorAll('.z-result-wrap, [data-check-slot] ~ .card').forEach((el) => el.remove()); box.scrollIntoView({ block: 'center', behavior: 'smooth' }); } else document.body.append(box);
    [...ul.children].forEach((li, i) => setTimeout(() => { li.classList.add('is-done'); li.firstChild.className = 'ti ti-circle-check text-green me-2'; }, 450 * (i + 1)));
    // Checked in the background: the page stays, only the steps, the form's top line and the result change.
    const started = Date.now();
    const minWait = 450 * (rules.length + 1);
    fetch(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)), headers: { Accept: 'text/html' } })
      .then((r) => r.text())
      .then((html) => new Promise((ok) => setTimeout(() => ok(html), Math.max(0, minWait - (Date.now() - started)))))
      .then((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const newForm = doc.querySelector('form[data-check-anim]');
        if (!newForm) throw new Error('no form');
        const newSteps = doc.querySelector('[data-steps]');
        if (steps && newSteps) steps.replaceWith(newSteps);
        form.className = newForm.className;
        form.querySelector('.z-folded-line')?.remove();
        const line = newForm.querySelector('.z-folded-line');
        if (line) form.prepend(line);
        form.querySelectorAll('.card-body > .alert').forEach((x) => x.remove());
        const body = form.querySelector('.card-body');
        [...newForm.querySelectorAll('.card-body > .alert')].reverse().forEach((x) => body.prepend(x));
        // Everything after the form in the column comes from the answer.
        const col = form.parentElement;
        while (form.nextElementSibling) form.nextElementSibling.remove();
        let n = newForm.nextElementSibling;
        while (n) { const next = n.nextElementSibling; col.append(n); n = next; }
        (col.querySelector('.z-result-wrap, .z-result, [data-check-slot] ~ .card') || form).scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      })
      .catch(() => { form.removeAttribute('data-check-anim'); HTMLFormElement.prototype.submit.call(form); });
  });
})();

// By participant: open or fold everyone's entries at once.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-pexpand]');
  if (!b) return;
  const open = b.getAttribute('aria-pressed') !== 'true';
  b.setAttribute('aria-pressed', String(open));
  b.querySelector('.ti').className = 'ti ' + (open ? 'ti-chevrons-up' : 'ti-chevrons-down');
  const lb = b.querySelector('[data-pexpand-label]'); if (lb) lb.textContent = zt(open ? 'Close all' : 'Open all');
  const body = document.querySelector('.z-subs-table.is-people tbody');
  if (!body) return;
  body.querySelectorAll('tr.z-group-row[data-group-toggle]').forEach((row) => {
    row.classList.toggle('is-folded', !open);
    body.querySelectorAll(`tr[data-group="${row.dataset.groupToggle}"]`).forEach((r) => { r.hidden = !open; });
  });
  if (open) zuryPeopleRows(body.closest('table'), null);
  if (e.isTrusted) { try { localStorage.setItem('zury.popen', open ? '1' : '0'); } catch (err) { /* fine */ } }
});

// By participant: every other person (and their entries) gets the second shade, and each
// person's last entry is marked, so where one block ends and the next starts is clear.
// Runs again after a sort or a quiet refresh, since the order changes.
function zuryStripe() {
  document.querySelectorAll('.z-subs-table.is-people tbody').forEach((body) => {
    let k = 0;
    body.querySelectorAll('tr.z-group-row[data-group-toggle]').forEach((row) => {
      const alt = k++ % 2 === 1;
      row.classList.toggle('is-alt', alt);
      const only = row.dataset.only || '';
      const all = [...body.querySelectorAll(`tr[data-group="${row.dataset.groupToggle}"]`)];
      all.forEach((r) => r.classList.toggle('is-off', !!only && r.dataset.st !== only));
      const rows = all.filter((r) => !r.classList.contains('is-off'));
      rows.forEach((r, i) => { r.classList.toggle('is-alt', alt); r.classList.toggle('is-last', i === rows.length - 1); r.style.setProperty('--z-i', Math.min(i, 12)); });
    });
  });
}
zuryStripe();
document.addEventListener('zury:refreshed', zuryStripe);

// By participant: the page comes with the people only; a person's entries are fetched the first
// time they are opened (ids: those people; null: everyone not loaded yet, in one request).
var zuryRowsCache = window.zuryRowsCache || (window.zuryRowsCache = new Map());
function zuryRowsFetch(src, which) {
  const k = src + '|' + which;
  if (!zuryRowsCache.has(k)) {
    zuryRowsCache.set(k, fetch(src + (src.includes('?') ? '&' : '?') + 'rows=' + encodeURIComponent(which), { credentials: 'same-origin' })
      .then((res) => { if (!res.ok) throw new Error(String(res.status)); return res.text(); })
      .catch((err) => { zuryRowsCache.delete(k); throw err; }));
  }
  return zuryRowsCache.get(k);
}
// A finger or pointer on a closed person starts fetching their entries, so the tap opens them at once.
['pointerenter', 'touchstart', 'focusin'].forEach((ev) => document.addEventListener(ev, (e) => {
  const head = e.target.closest && e.target.closest('tr.z-group-row[data-lazy="1"]');
  const table = head && head.closest('.z-subs-table[data-rows-src]');
  if (table) zuryRowsFetch(table.dataset.rowsSrc, head.dataset.groupToggle).catch(() => {});
}, { capture: true, passive: true }));
async function zuryPeopleRows(table, ids) {
  if (!table || !table.dataset.rowsSrc) return;
  const heads = [...table.querySelectorAll('tr.z-group-row[data-lazy="1"]')].filter((x) => !ids || ids.includes(x.dataset.groupToggle));
  if (!heads.length) return;
  heads.forEach((x) => { x.dataset.lazy = 'busy'; x.setAttribute('aria-busy', 'true'); });
  const src = table.dataset.rowsSrc;
  const which = heads.length === 1 ? heads[0].dataset.groupToggle : 'all';
  try {
    const doc = new DOMParser().parseFromString(await zuryRowsFetch(src, which), 'text/html');
    const tick = !!table.querySelector('thead .z-c-tick');
    const byGroup = new Map();
    doc.querySelectorAll('.z-subs-table tbody tr[data-group]').forEach((r) => {
      // The tick column only when this table has one.
      const cell = r.querySelector('td.z-c-tick');
      if (cell && !tick) r.removeChild(cell);
      if (!cell && tick) { const td = document.createElement('td'); td.className = 'z-c-tick'; r.prepend(td); }
      const id = r.dataset.group;
      if (!byGroup.has(id)) byGroup.set(id, []);
      byGroup.get(id).push(document.importNode(r, true));
    });
    heads.forEach((x) => {
      let at = x;
      (byGroup.get(x.dataset.groupToggle) || []).forEach((r) => { r.hidden = x.classList.contains('is-folded'); at.after(r); at = r; });
      x.dataset.lazy = '0';
      x.removeAttribute('aria-busy');
    });
    zuryStripe();
  } catch (err) {
    heads.forEach((x) => { x.dataset.lazy = '1'; x.removeAttribute('aria-busy'); });
  }
}
// After a quiet refresh the list comes back without entries: load those of the people left open.
document.addEventListener('zury:refreshed', () => {
  zuryRowsCache.clear();
  document.querySelectorAll('.z-subs-table[data-rows-src]').forEach((table) => {
    const open = [...table.querySelectorAll('tr.z-group-row[data-lazy="1"]:not(.is-folded)')].map((x) => x.dataset.groupToggle);
    if (open.length) zuryPeopleRows(table, open);
  });
});
window.addEventListener('load', zuryStripe);


// By participant: the reader's last choices (everyone open, the order) come back on this device.
(() => {
  // refreshed: a quiet refresh, which keeps each person open or closed as the reader left them (only the order is set again).
  const apply = (refreshed) => {
    const table = document.querySelector('.z-subs-table.is-people');
    if (!table) return;
    let open = null, sort = null;
    try { open = localStorage.getItem('zury.popen'); sort = JSON.parse(localStorage.getItem('zury.psort') || 'null'); } catch (e) { /* fine */ }
    const ex = document.querySelector('[data-pexpand]');
    if (ex && open === '1' && refreshed !== true && ex.getAttribute('aria-pressed') !== 'true') ex.click();
    const b = sort && table.querySelector(`.z-group-head .z-psort[data-psort="${Number(sort.i)}"]`);
    if (b && b.getAttribute('aria-sort') !== sort.dir) { b.setAttribute('aria-sort', sort.dir === 'descending' ? 'ascending' : 'descending'); b.click(); }
    // With no order of the reader's own, people stand by rank (first place on top).
    const byRank = !b && table.querySelector('.z-group-head .z-psort[data-psort="1"]');
    if (byRank && !byRank.hasAttribute('aria-sort')) byRank.click();
  };
  apply();
  window.addEventListener('load', () => apply());
  document.addEventListener('zury:refreshed', () => apply(true));
})();

// By participant: a click on a person's row folds or unfolds their entries.
document.addEventListener('click', (e) => {
  const head = e.target.closest && e.target.closest('[data-group-toggle]');
  if (!head || e.target.closest('a, button:not(.z-ptab-all), input, select, label')) return;
  const id = head.dataset.groupToggle;
  // A tap on one of the person's status cells (accepted, not accepted, pending) shows only those entries;
  // the same cell again shows them all. Closing the person lets go of it.
  if (e.target.closest('.z-ptab-all')) {
    delete head.dataset.only;
    if (head.classList.contains('is-folded')) {
      head.classList.remove('is-folded');
      document.querySelectorAll(`tr[data-group="${id}"]`).forEach((r) => { r.hidden = false; });
      if (head.dataset.lazy === '1') zuryPeopleRows(head.closest('table'), [id]);
    }
    zuryStripe();
    return;
  }
  const cell = e.target.closest('.z-pcell:is(.is-ok, .is-bad, .is-wait)');
  if (cell && cell.dataset.n !== '0') {
    const st = ['is-ok', 'is-bad', 'is-wait'].find((c) => cell.classList.contains(c));
    if (head.dataset.only === st && !head.classList.contains('is-folded')) delete head.dataset.only; else head.dataset.only = st;
    if (head.classList.contains('is-folded')) {
      head.classList.remove('is-folded');
      document.querySelectorAll(`tr[data-group="${id}"]`).forEach((r) => { r.hidden = false; });
      if (head.dataset.lazy === '1') zuryPeopleRows(head.closest('table'), [id]);
    }
    zuryStripe();
    return;
  }
  const open = !head.classList.toggle('is-folded');
  if (!open && head.dataset.only) { delete head.dataset.only; zuryStripe(); }
  document.querySelectorAll(`tr[data-group="${id}"]`).forEach((r) => { r.hidden = !open; });
  if (open && head.dataset.lazy === '1') zuryPeopleRows(head.closest('table'), [id]);
});

// Quick action "Review": the first selected entry opens in the review window (popup); the rest follow with Skip/next.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-review-selected]');
  if (!b) return;
  const ids = [...document.querySelectorAll('[data-check="bulk-ids"]:checked')].map((c) => c.value).filter(Boolean);
  if (!ids.length) return;
  location.href = `${b.dataset.reviewSelected}?entry=${ids[0]}`;
});

// Forms marked data-once: the first submit goes, repeated clicks don't send it again.
document.addEventListener('submit', (e) => {
  const form = e.target;
  if (!(form instanceof HTMLFormElement) || !form.hasAttribute('data-once') || e.defaultPrevented) return;
  if (form.dataset.sent) { e.preventDefault(); return; }
  // After the other handlers (a confirm may cancel it): only a submit that goes locks the form.
  setTimeout(() => { if (e.defaultPrevented) return; form.dataset.sent = '1'; form.querySelectorAll('button[type=submit]').forEach((b) => { b.disabled = true; }); });
});

// Phones: the review filters sheet closes with its × or Escape (not a stray tap).
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') document.querySelector('.z-review-filters.show')?.classList.remove('show'); });

// Submit page: after a check the form folds to one line; Change opens it again.
document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-unfold]'); if (!b) return; const f = document.querySelector('form[data-check-anim]'); if (!f) return; f.classList.remove('z-form-folded'); f.scrollIntoView({ block: 'center', behavior: 'smooth' }); f.querySelector('#entries')?.focus(); });

// Sortable tables (table[data-sortable]): a click on a heading sorts by that column; again reverses.
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('[data-sort-col]');
  if (!btn) return;
  const th = btn.closest('th');
  const table = th.closest('table[data-sortable]');
  if (!table) return;
  const col = [...th.parentElement.children].indexOf(th);
  const dir = th.getAttribute('aria-sort') === 'descending' ? 'ascending' : 'descending';
  table.querySelectorAll('thead th').forEach((x) => x.setAttribute('aria-sort', 'none'));
  th.setAttribute('aria-sort', dir);
  const body = table.tBodies[0];
  const val = (tr) => { const c = tr.children[col]; return c ? (c.dataset.v ?? c.textContent.trim()) : ''; };
  const rows = [...body.rows];
  rows.sort((x, y) => {
    const a = val(x); const b = val(y);
    const na = Number(a); const nb = Number(b);
    const cmp = a !== '' && b !== '' && !Number.isNaN(na) && !Number.isNaN(nb) ? na - nb : String(a).localeCompare(String(b));
    return dir === 'ascending' ? cmp : -cmp;
  });
  body.append(...rows);
});

// Import page: the source tabs, and a file loaded into the text box.
document.addEventListener('change', (e) => {
  if (e.target.matches && e.target.matches('[data-imp-tab]')) {
    e.target.closest('.z-imp-tabs').querySelectorAll('.nav-link').forEach((l) => l.classList.toggle('active', l.contains(e.target)));
  }
  if (e.target.matches && e.target.matches('[data-imp-file]') && e.target.files[0]) {
    const box = document.getElementById(e.target.dataset.impFile || 'imp-text');
    e.target.files[0].text().then((txt) => { box.value = txt; box.focus(); });
  }
});

// By participant: a click on a heading sorts the people (each keeps their entries under them).
document.addEventListener('click', (e) => {
  const btn = e.target.closest && e.target.closest('.z-psort');
  if (!btn) return;
  const head = btn.closest('tr');
  const body = head.parentNode;
  const i = Number(btn.dataset.psort);
  const desc = btn.dataset.kind === 'num' && i !== 1 ? btn.getAttribute('aria-sort') !== 'descending' : btn.getAttribute('aria-sort') === 'ascending';
  head.querySelectorAll('.z-psort').forEach((b) => { b.removeAttribute('aria-sort'); const ic = b.querySelector('.ti'); if (ic) ic.className = 'ti ti-selector'; });
  btn.setAttribute('aria-sort', desc ? 'descending' : 'ascending');
  const ico = btn.querySelector('.ti'); if (ico) ico.className = 'ti ' + (desc ? 'ti-arrow-down' : 'ti-arrow-up');
  // The sorted figure stands out in every row (phones show it as a tinted chip).
  const tbl = btn.closest('table'); if (tbl) tbl.dataset.psorted = String(i);
  if (e.isTrusted) { try { localStorage.setItem('zury.psort', JSON.stringify({ i, dir: desc ? 'descending' : 'ascending' })); } catch (err) { /* fine */ } }
  const groups = [...body.querySelectorAll('tr.z-group-row')].map((row) => ({ row, rows: [...body.querySelectorAll(`tr[data-group="${row.dataset.groupToggle}"]`)] }));
  const key = btn.dataset.key;
  const seen = (r) => { const b = r.getBoundingClientRect(); return b.bottom > 0 && b.top < innerHeight; };
  const keep = e.isTrusted && [...body.querySelectorAll('tr.z-group-row:not(.is-folded)')].find(seen);
  // The person's cells in heading order (name, rank, all, accepted, not accepted, pending); the row also holds
  // phone-only pieces, so cells are found by kind, not by place.
  const cellsOf = (row) => [...row.querySelectorAll('.z-pgrid > :is(.z-pg-name, [data-v], .z-pcell)')];
  const val = (g) => {
    const cell = cellsOf(g.row)[i];
    if (!cell) return btn.dataset.kind === 'num' ? 0 : '';
    if (btn.dataset.kind !== 'num') { const n = cell.querySelector('a, span:not(.z-pg-sub)') || cell; return n.textContent.trim().toLowerCase(); }
    return Number((key ? cell.dataset[key] : cell.dataset.v) || 0);
  };
  groups.sort((a, b) => { const x = val(a), y = val(b); const c = typeof x === 'number' ? x - y : x.localeCompare(y); return desc ? -c : c; });
  groups.forEach((g) => { body.appendChild(g.row); g.rows.forEach((r) => body.appendChild(r)); });
  if (typeof zuryStripe === 'function') zuryStripe();
  if (keep && !seen(keep)) { keep.scrollIntoView({ block: 'center', behavior: 'smooth' }); keep.classList.remove('is-flash'); void keep.offsetWidth; keep.classList.add('is-flash'); }
});


// A dropdown marked data-submit-on-change sends its form as soon as it changes.
document.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('select[data-submit-on-change]')) zuryLiveSubmit(e.target.form); });

// By participant: show words, articles, or both (remembered on this device); the column headings
// sort by what is shown.
// The table and buttons are looked up each time, so this still works after a quiet refresh of the list.
(() => {
  const set = (v, resort) => {
    const table = document.querySelector('.z-subs-table[data-show]');
    if (!table) return;
    table.dataset.show = v;
    document.querySelectorAll('[data-pshow]').forEach((b) => { const on = b.dataset.pshow === v; b.classList.toggle('active', on); b.setAttribute('aria-pressed', on ? 'true' : 'false'); });
    let active = null;
    table.querySelectorAll('.z-psort[data-key]').forEach((b) => { b.dataset.key = v === 'w' ? 'w' : 'n'; if (b.hasAttribute('aria-sort')) active = b; });
    if (resort && active) { const dir = active.getAttribute('aria-sort'); active.setAttribute('aria-sort', dir === 'descending' ? 'ascending' : 'descending'); active.click(); }
  };
  const saved = () => { try { const s = localStorage.getItem('zury.pshow'); return ['w', 'n', 'b'].includes(s) ? s : null; } catch (e) { return null; } };
  const init = () => { const table = document.querySelector('.z-subs-table[data-show]'); if (table && document.querySelector('[data-pshow]')) set(saved() || table.dataset.show, false); };
  init();
  document.addEventListener('zury:refreshed', init);
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-pshow]');
    if (!b) return;
    set(b.dataset.pshow, true);
    try { localStorage.setItem('zury.pshow', b.dataset.pshow); } catch (err) { /* fine */ }
  });
})();


// Big figures count up once when they come into view (skipped for people who prefer less motion).
(() => {
  const els = document.querySelectorAll('[data-count]');
  if (!els.length || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const fmt = (n, el) => { const shown = el.textContent; const bn = /[০-৯]/.test(shown); const s = Math.round(n).toLocaleString(bn ? 'bn-BD' : 'en-US'); return s; };
  const io = new IntersectionObserver((entries) => {
    entries.forEach((e) => {
      if (!e.isIntersecting) return;
      io.unobserve(e.target);
      const el = e.target; const end = Number(el.dataset.count) || 0; const final = el.textContent;
      if (end < 10) return;
      const t0 = performance.now();
      const step = (now) => { const p = Math.min(1, (now - t0) / 900); el.textContent = fmt(end * (1 - Math.pow(1 - p, 3)), el); if (p < 1) requestAnimationFrame(step); else el.textContent = final; };
      el.textContent = fmt(0, el);
      requestAnimationFrame(step);
    });
  }, { threshold: 0.4 });
  els.forEach((el) => io.observe(el));
})();

// Sections rise in as they come into view.
(() => {
  const els = document.querySelectorAll('.z-reveal');
  if (!els.length) return;
  if (!('IntersectionObserver' in window)) { els.forEach((el) => el.classList.add('is-in')); return; }
  const io = new IntersectionObserver((entries) => entries.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('is-in'); io.unobserve(e.target); } }), { threshold: 0.12 });
  els.forEach((el) => io.observe(el));
})();

// Home: all time / this month.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-stat-tab]');
  if (!b) return;
  const box = b.closest('section');
  box.querySelectorAll('[data-stat-tab]').forEach((x) => { x.classList.toggle('is-on', x === b); x.setAttribute('aria-selected', x === b ? 'true' : 'false'); });
  box.querySelectorAll('[data-stat-pane]').forEach((p) => { p.hidden = p.dataset.statPane !== b.dataset.statTab; });
});
// First visit: the site's language from where the visitor is (their time zone), unless they chose one.
(() => {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone || '';
    const had = (document.cookie.match(/(?:^|;\s*)zury_tz=([^;]*)/) || [])[1];
    // Kept up to date (travel, a changed clock): times on the site are shown in this zone.
    if (had !== undefined) { if (tz && decodeURIComponent(had) !== tz) document.cookie = 'zury_tz=' + encodeURIComponent(tz) + '; path=/; max-age=31536000; samesite=lax'; return; }
    document.cookie = 'zury_tz=' + encodeURIComponent(tz) + '; path=/; max-age=31536000; samesite=lax';
    const want = tz === 'Asia/Dhaka' ? 'bn' : null;
    if (want && document.documentElement.lang !== want && !document.documentElement.dataset.langChosen) location.reload();
  } catch (e) { /* stays as it is */ }
})();

// Configuration checklist: a link opens that section's tab.
document.addEventListener('click', (e) => {
  const a = e.target.closest && e.target.closest('[data-open-step]');
  if (!a) return;
  const link = document.querySelector('[data-step-link][href="#step-' + a.dataset.openStep + '"]');
  if (link) { e.preventDefault(); link.click(); }
});

// Busy states: a thin bar at the top while the next page loads, and a sent form's buttons are
// switched off (with a spinner on the pressed one) so nothing is sent twice.
(() => {
  const busy = () => {};
  const idle = () => {
    document.querySelectorAll('.is-going').forEach((a) => a.classList.remove('is-going'));
    document.querySelectorAll('.z-was-busy').forEach((b) => { b.disabled = false; b.classList.remove('btn-loading', 'z-was-busy'); });
  };
  document.addEventListener('submit', (e) => {
    const form = e.target;
    if (e.defaultPrevented || !(form instanceof HTMLFormElement) || form.target === '_blank' || form.hasAttribute('data-no-busy')) return;
    busy();
    // after the browser has taken the pressed button's value
    setTimeout(() => form.querySelectorAll('button, input[type=submit]').forEach((b) => {
      if (b.disabled) return;
      b.disabled = true;
      b.classList.add('z-was-busy');
      if (b === e.submitter && b.classList.contains('btn')) b.classList.add('btn-loading');
    }), 0);
  });
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target && a.target !== '_self') return;
    if (a.hasAttribute('download') || a.origin !== location.origin || a.getAttribute('href').startsWith('#')) return;
    if (a.pathname === location.pathname && a.search === location.search && a.hash) return;
    a.classList.add('is-going');
  });
  // Fetch a page ahead: a pointer resting on its link for a moment, or a finger touching it.
  const ahead = new Set();
  const skip = /\.(csv|json|zip|pdf|xlsx?|txt)$|\/(export|download|login|logout|auth|preferences|api)\b|^\/notifications\/\d/;
  const fetchAhead = (a) => {
    if (!a || a.origin !== location.origin || a.hasAttribute('download') || a.hasAttribute('data-no-prefetch') || (a.target && a.target !== '_self')) return;
    const u = a.pathname + a.search;
    if (ahead.has(u) || u === location.pathname + location.search || skip.test(a.pathname) || ahead.size > 40) return;
    ahead.add(u);
    const l = document.createElement('link'); l.rel = 'prefetch'; l.href = u; l.as = 'document';
    document.head.appendChild(l);
  };
  let restT;
  document.addEventListener('pointerover', (e) => {
    if (e.pointerType !== 'mouse') return;
    const a = e.target.closest && e.target.closest('a[href]');
    clearTimeout(restT);
    if (a) restT = setTimeout(() => fetchAhead(a), 80);
  }, { passive: true });
  document.addEventListener('touchstart', (e) => fetchAhead(e.target.closest && e.target.closest('a[href]')), { passive: true, capture: true });
  // back/forward from the cache: nothing is loading any more
  window.addEventListener('pageshow', idle);
})();

// A frame (the article in review) shows a spinner until it has loaded.
// A frame already loaded (often: articles are built ahead) gets no spinner; one that never reports
// loading loses it after a few seconds anyway.
var zFrameSpin = (f) => {
  const box = f.parentElement;
  if (!box) return;
  const done = () => box.classList.remove('z-frame-loading');
  let ready = false;
  try { const d = f.contentDocument; ready = !!(d && d.readyState === 'complete' && d.URL !== 'about:blank' && d.body && d.body.childElementCount); } catch { ready = true; }
  if (ready) return done();
  box.classList.add('z-frame-loading');
  f.addEventListener('load', done, { once: true });
  setTimeout(done, 8000);
};
document.querySelectorAll('iframe[data-loading]').forEach(zFrameSpin);

// A select whose options are addresses: choosing one goes there.
document.addEventListener('change', (e) => {
  const s = e.target;
  if (s instanceof HTMLSelectElement && s.hasAttribute('data-nav-select') && s.value) location.href = s.value;
});
// "Show more" on a list with hidden rows.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-show-more]');
  if (!b) return;
  const box = b.parentElement;
  box.classList.add('is-open');
  b.remove();
});

// Links that leave Zury get a small ↗ after their text (not buttons, images or icon-only links).
(() => {
  const mark = (root) => root.querySelectorAll('a[href]').forEach((a) => {
    if (a.classList.contains('z-ext') || a.classList.contains('btn') || a.closest('.btn-group, .dropdown-menu, .z-ext-off')) return;
    let u; try { u = new URL(a.href, location.href); } catch (e) { return; }
    if (!/^https?:$/.test(u.protocol) || u.hostname === location.hostname) return;
    if (a.querySelector('img') || !a.textContent.trim()) return;
    if (a.querySelector('.ti-external-link')) return;
    a.classList.add('z-ext');
    if (!a.title) a.title = u.hostname;
  });
  mark(document);
  new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => { if (n.nodeType === 1) mark(n); }))).observe(document.body, { childList: true, subtree: true });
})();

// Import page: Fountain or CampWiz shows its own fields.
document.addEventListener('change', (e) => {
  const r = e.target;
  if (!(r instanceof HTMLInputElement || r instanceof HTMLSelectElement) || r.name !== 'source' || !r.closest('[data-import-form]')) return;
  const form = r.closest('form');
  form.querySelectorAll('[data-only]').forEach((el) => { el.hidden = !el.dataset.only.split(' ').includes(r.value); });
  form.querySelectorAll('.z-seg label').forEach((l) => l.classList.toggle('active', l.contains(r)));
});

// Scrolling tab strips (event tabs on phones): the open tab stays in view after the page changes.
(function () {
  // Arrows and faded edges show there are more tabs to the side; a tap on an arrow slides along.
  document.querySelectorAll('.z-evhead-tabs, .z-lvl-nav').forEach(function (nav) {
    var wrap = document.createElement('div');
    wrap.className = 'z-tabs-wrap';
    nav.parentNode.insertBefore(wrap, nav);
    wrap.appendChild(nav);
    var mk = function (dir) {
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'z-tabs-more is-' + dir; b.tabIndex = -1; b.setAttribute('aria-hidden', 'true');
      b.innerHTML = '<i class="ti ti-chevron-' + (dir === 'l' ? 'left' : 'right') + '"></i>';
      b.addEventListener('click', function () { nav.scrollBy({ left: (dir === 'l' ? -1 : 1) * nav.clientWidth * 0.7, behavior: 'smooth' }); });
      wrap.appendChild(b);
    };
    mk('l'); mk('r');
    var edges = function () {
      var max = nav.scrollWidth - nav.clientWidth;
      var rtl = getComputedStyle(nav).direction === 'rtl';
      var x = rtl ? -nav.scrollLeft : nav.scrollLeft;
      wrap.classList.toggle('has-l', max > 2 && x > 2);
      wrap.classList.toggle('has-r', max > 2 && x < max - 2);
    };
    var center = function () {
      var on = nav.querySelector('a.active, a[aria-current="page"]');
      if (!on || nav.scrollWidth <= nav.clientWidth) return edges();
      var nr = nav.getBoundingClientRect(); var r = on.getBoundingClientRect();
      nav.scrollLeft += (r.left - nr.left) - (nr.width - r.width) / 2;
      edges();
    };
    nav.addEventListener('scroll', edges, { passive: true });
    window.addEventListener('resize', edges);
    center();
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(center);
    window.addEventListener('load', center);
  });
})();

// Side-scrolling rows (tab strips, badge rows): a mouse can move them too, with the wheel or by dragging.
(function () {
  var SEL = '.z-evhead-tabs, .z-lvl-nav, .z-review-entry > .z-entry-badges, .z-subs-table.is-people tr.z-group-head .z-pgrid';
  var canSide = function (el) { return el.scrollWidth > el.clientWidth + 2; };
  document.addEventListener('wheel', function (e) {
    var el = e.target.closest && e.target.closest(SEL);
    if (!el || !canSide(el) || e.ctrlKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    var max = el.scrollWidth - el.clientWidth;
    var x = Math.abs(el.scrollLeft);
    if ((e.deltaY < 0 && x <= 0) || (e.deltaY > 0 && x >= max - 1)) return; // at the end: the page scrolls on
    e.preventDefault();
    var rtl = getComputedStyle(el).direction === 'rtl';
    el.scrollLeft += (rtl ? -1 : 1) * e.deltaY;
  }, { passive: false });
  var drag = null;
  document.addEventListener('pointerdown', function (e) {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    var el = e.target.closest && e.target.closest(SEL);
    if (el && canSide(el)) drag = { el: el, x: e.clientX, left: el.scrollLeft, moved: false };
  });
  document.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x;
    if (!drag.moved && Math.abs(dx) < 5) return;
    drag.moved = true;
    drag.el.classList.add('is-dragging');
    drag.el.scrollLeft = drag.left - dx;
  });
  document.addEventListener('pointerup', function () {
    if (!drag) return;
    var d = drag; drag = null;
    d.el.classList.remove('is-dragging');
    // A drag is not a click on the tab under the mouse.
    if (!d.moved) return;
    var stop = function (ev) { ev.preventDefault(); ev.stopPropagation(); };
    document.addEventListener('click', stop, { capture: true, once: true });
    setTimeout(function () { document.removeEventListener('click', stop, { capture: true }); }, 0);
  });
  // Links in these rows are not dragged out as links.
  document.addEventListener('dragstart', function (e) { if (e.target.closest && e.target.closest(SEL)) e.preventDefault(); });
})();

// Submit page: "My articles from the event" lists the pages this person created during it; a click checks one.
document.addEventListener('click', async (e) => {
  const load = e.target.closest && e.target.closest('[data-mine-load]');
  const pick = e.target.closest && e.target.closest('[data-mine-pick]');
  if (pick) {
    const input = document.getElementById('entries');
    if (!input) return;
    input.value = pick.dataset.minePick;
    input.form.requestSubmit ? input.form.requestSubmit() : input.form.submit();
    return;
  }
  if (!load) return;
  const box = load.closest('[data-mine]'); const list = box.querySelector('.z-mine-list');
  load.disabled = true; list.hidden = false; list.textContent = '…';
  try {
    const r = await fetch(box.dataset.mine, { headers: { Accept: 'application/json' } });
    const j = await r.json();
    const esc = window.zEsc;
    list.innerHTML = j.items.length ? j.items.map((x) => '<div class="z-mine-row"><span class="text-truncate">' + esc(x.title) + '</span><small class="text-secondary">' + esc((x.created || '').slice(0, 10)) + '</small><button type="button" class="btn btn-sm btn-primary" data-mine-pick="' + esc(x.title) + '">' + esc((box.querySelector('.z-mine-submit-label') || {}).textContent || 'Submit') + '</button></div>').join('') : '<div class="text-secondary small">' + esc(box.dataset.none || 'Nothing new found.') + '</div>';
  } catch (err) { list.textContent = zt('Could not load.'); }
  load.disabled = false;
});

// Event settings: a preset fills a type's rule fields at once (nothing is saved until Save).
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-preset]');
  if (!b) return;
  let values; try { values = JSON.parse(b.dataset.preset); } catch { return; }
  const box = b.closest('fieldset') || document;
  for (const [name, v] of Object.entries(values)) {
    const el = box.querySelector('[name="' + name + '"]');
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v; else el.value = v;
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
});

// Talk-page templates: Run works through the queue a few at a time until nothing waits.
document.addEventListener('click', async (e) => {
  const b = e.target.closest && e.target.closest('[data-tj-run]');
  if (!b) return;
  b.disabled = true;
  const box = document.querySelector('[data-tj-counts]');
  for (let i = 0; i < 2000; i++) {
    const r = await fetch(b.dataset.tjRun, { method: 'POST', headers: { 'x-csrf-token': b.dataset.csrf, Accept: 'application/json' } }).catch(() => null);
    if (!r || !r.ok) break;
    const c = await r.json();
    for (const k of ['waiting', 'done', 'failed']) { const el = box && box.querySelector('[data-c="' + k + '"]'); if (el) el.textContent = c[k]; }
    if (!c.waiting) break;
  }
  (window.zuryReload || (() => location.reload()))();
});

// Event settings › Prizes: rows of place and prize, written into the hidden "place | prize" list.
(function () {
  const box = document.querySelector('[data-prize-rows]');
  if (!box) return;
  const out = document.getElementById('extras_prizes');
  const sync = () => {
    out.value = [...box.querySelectorAll('[data-prize-row]')].map((r) => {
      const p = r.querySelector('[data-prize-place]').value.trim(); const x = r.querySelector('[data-prize-text]').value.trim();
      return x ? (p ? p + ' | ' + x : x) : '';
    }).filter(Boolean).join('\n');
  };
  box.addEventListener('input', sync);
  const num = new Intl.NumberFormat(window.zuryLocale || 'en');
  const renumber = () => box.querySelectorAll('[data-prize-n]').forEach((n, i) => { n.textContent = num.format(i + 1); });
  box.addEventListener('click', (e) => {
    const rm = e.target.closest('[data-prize-remove]');
    if (!rm) return;
    const rows = box.querySelectorAll('[data-prize-row]');
    if (rows.length > 1) rm.closest('[data-prize-row]').remove(); else rows[0].querySelectorAll('input').forEach((i) => { i.value = ''; });
    renumber();
    sync();
  });
  const add = document.querySelector('[data-prize-add]');
  if (add) add.addEventListener('click', () => {
    const rows = box.querySelectorAll('[data-prize-row]');
    const copy = rows[rows.length - 1].cloneNode(true);
    copy.querySelectorAll('input').forEach((i) => { i.value = ''; });
    box.appendChild(copy);
    renumber();
    copy.querySelector('input').focus();
  });
})();

// Choice cards: the picked card is marked (works without this too: the radio is inside).
document.addEventListener('change', (e) => {
  const sw = e.target.closest && e.target.closest('[data-switch]');
  if (sw) { const h = sw.parentElement.querySelector('[data-switch-val]'); if (h) { h.value = sw.checked ? sw.dataset.on : sw.dataset.off; h.dispatchEvent(new Event('change', { bubbles: true })); } return; }
  const r = e.target.closest && e.target.closest('.z-choice input[type=radio], .z-seg2 input[type=radio]');
  if (!r) return;
  const box = r.closest('.z-choices, .z-seg2');
  box.querySelectorAll('label').forEach((c) => c.classList.toggle('is-on', c.querySelector('input').checked));
});

// The header's theme button: light ⇄ dark (from "auto" it flips whatever shows now), saved in the background.
document.addEventListener('click', (e) => {
  const b = e.target instanceof Element && e.target.closest('[data-theme-toggle]');
  if (!b) return;
  const html = document.documentElement;
  const darkNow = html.classList.contains('z-theme-dark') || (!html.classList.contains('z-theme-light') && window.matchMedia('(prefers-color-scheme: dark)').matches);
  const next = darkNow ? 'light' : 'dark';
  html.classList.remove('z-theme-light', 'z-theme-dark');
  html.classList.add('z-theme-' + next);
  b.dataset.theme = next;
  document.querySelectorAll('[data-ui-theme]').forEach((x) => { x.classList.toggle('active', x.dataset.uiTheme === next); x.setAttribute('aria-pressed', String(x.dataset.uiTheme === next)); });
  fetch('/preferences/display?theme=' + next, { headers: { 'X-Requested-With': 'zury' }, credentials: 'same-origin' }).catch(() => {});
});

// "Since last time": the came back / did not come back chips open their list of names (one at a time).
document.addEventListener('click', (e) => {
  const tab = e.target.closest('[data-cmpx-tab]');
  if (!tab || tab.disabled) return;
  const box = tab.closest('.z-cmpx-people');
  const open = tab.getAttribute('aria-selected') !== 'true';
  box.querySelectorAll('[data-cmpx-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === tab && open)));
  box.querySelectorAll('[data-cmpx-list]').forEach((l) => { l.hidden = !(open && l.dataset.cmpxList === tab.dataset.cmpxTab); });
});

// Dashboard: deadlines count down (each minute); under a day turns red.
(function () {
  const rows = document.querySelectorAll('[data-countdown]');
  if (!rows.length) return;
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
  const put = (tpl, n) => tpl.replace('{n}', nf.format(n));
  const tick = () => document.querySelectorAll('[data-countdown]').forEach((el) => {
    const ms = new Date(el.dataset.countdown).getTime() - Date.now();
    if (ms <= 0) { el.textContent = '—'; return; }
    const d = Math.floor(ms / 86400000); const h = Math.floor((ms % 86400000) / 3600000); const m = Math.floor((ms % 3600000) / 60000);
    el.textContent = d ? put(el.dataset.d, d) + ' ' + put(el.dataset.h, h) : h ? put(el.dataset.h, h) + ' ' + put(el.dataset.m, m) : put(el.dataset.m, m);
    el.classList.toggle('is-soon', ms < 86400000);
  });
  tick(); setInterval(tick, 60000);
})();

// Dashboard: "Ready to submit" asks each running event for one's articles not yet submitted there.
(function () {
  const box = document.querySelector('[data-ready]');
  if (!box) return;
  const esc = window.zEsc;
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
  let total = 0; let left = 0;
  box.querySelectorAll('[data-ready-src]').forEach((ev) => {
    left++;
    fetch(ev.dataset.readySrc, { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : { items: [] }))
      .catch(() => ({ items: [] }))
      .then((j) => {
        const items = j.items || [];
        total += items.length;
        ev.querySelector('[data-ready-n]').textContent = items.length ? nf.format(items.length) : box.dataset.none;
        ev.querySelector('[data-ready-list]').innerHTML = items.slice(0, 5).map((x) => '<div class="z-ready-row"><i class="ti ti-' + (x.kind === 'improved' ? 'trending-up text-green' : 'file-plus text-primary') + '"></i><span>' + esc(x.title) + '</span><small>' + esc((x.created || '').slice(0, 10)) + '</small><a class="btn btn-sm btn-primary" href="' + esc(ev.dataset.readyPath) + '/submit?entry=' + encodeURIComponent(x.title) + '">' + esc(box.dataset.submit) + '</a></div>').join('')
          + (items.length > 5 ? '<a class="z-ready-more" href="' + esc(ev.dataset.readyPath) + '/submit">+' + nf.format(items.length - 5) + '</a>' : '');
        if (--left === 0 && total) { const c = box.querySelector('[data-ready-count]'); c.textContent = nf.format(total); c.hidden = false; }
      });
  });
})();


// Dashboard: "Worth improving" asks for quick checks on one's accepted articles (shown only if something is found).
(function () {
  if (!document.querySelector('[data-hints]')) return;
  let got = null; // read once; a live update of the page puts the same list back
  const show = (box, j) => {
  const L = JSON.parse(box.dataset.labels || '{}');
  const esc = window.zEsc;
  const nf = new Intl.NumberFormat(document.documentElement.lang || undefined);
    if (!j.items || !j.items.length) return;
    box.querySelector('[data-hints-list]').innerHTML = j.items.map((x) => '<div class="list-group-item z-hint-row"><span class="min-w-0 flex-fill"><a class="d-block text-truncate fw-medium" href="' + esc(x.url) + '" target="_blank" rel="noopener">' + esc(x.title) + '</a><span class="z-hint-tags">'
      + x.issues.map((i) => '<span>' + esc(i.startsWith('lint:') ? L.lint.replace('{n}', nf.format(Number(i.slice(5)))) : L[i]) + '</span>').join('') + '</span></span>'
      + '<a class="btn btn-sm btn-ghost-primary" href="' + esc(x.edit) + '" target="_blank" rel="noopener" title="' + esc(L.edit) + '"><i class="ti ti-pencil"></i></a></div>').join('');
    box.hidden = false;
  };
  const run = () => {
    const box = document.querySelector('[data-hints]');
    if (!box) return;
    if (got) return show(box, got);
    fetch(box.dataset.hints, { headers: { Accept: 'application/json' }, credentials: 'same-origin' }).then((r) => (r.ok ? r.json() : { items: [] })).then((j) => { got = j; show(box, j); }).catch(() => {});
  };
  run();
  document.addEventListener('zury:refreshed', run);
})();

// Recognition designs: the chosen SVG file goes into the form as text; only the criteria that fit
// the audience show; placeholders copy on click.
(function () {
  const sync = (form) => {
    const aud = form.querySelector('[data-recog-aud]');
    if (!aud) return;
    form.querySelectorAll('[data-recog-when]').forEach((el) => { el.hidden = !el.dataset.recogWhen.split(',').includes(aud.value); });
  };
  document.querySelectorAll('[data-recog-form]').forEach(sync);
  document.addEventListener('change', (e) => {
    const form = e.target.closest && e.target.closest('[data-recog-form]');
    if (!form) return;
    if (e.target.matches('[data-recog-aud]')) sync(form);
    if (e.target.matches('[data-recog-file]')) {
      const file = e.target.files && e.target.files[0];
      const box = form.querySelector('[data-recog-svg]');
      if (!file || !box) return;
      if (file.size > 3 * 1024 * 1024) { e.target.value = ''; alert('3 MB'); return; }
      file.text().then((txt) => { box.value = txt; });
    }
  });
})();

// Certificate tool: the form's target decides where it saves; every change redraws the preview,
// and so does the ↻ button. Set up on every page that has the form (also after an in-place page change).
function zuryCertTool() {
  const form = document.querySelector('[data-cert-tool]');
  if (!form || form.dataset.ready) return;
  form.dataset.ready = '1';
  const img = form.ownerDocument.querySelector('[data-ctool-img]');
  const text = document.querySelector('[data-ctool-text]');
  const err = document.querySelector('[data-ctool-err]');
  const busy = document.querySelector('[data-ctool-busy]');
  const open = form.querySelector('[data-ctool-open]');
  const svgBox = form.querySelector('[data-recog-svg]');
  const wiki = form.querySelector('[data-ctool-wiki]');
  const type = () => (form.querySelector('[data-ctool-type]:checked') || {}).value || 'certificate';
  let timer = null;
  let n = 0;
  const target = () => {
    const opt = form.querySelector('[data-ctool-for]').selectedOptions[0];
    if (!opt) return;
    form.action = opt.dataset.base;
    open.href = opt.dataset.base;
  };
  const mode = () => {
    const ty = type();
    form.querySelectorAll('[data-ctool-when]').forEach((el) => { el.hidden = el.dataset.ctoolWhen !== ty; });
    svgBox.disabled = ty !== 'certificate';
    wiki.disabled = ty !== 'medal';
  };
  const draw = async () => {
    const id = ++n;
    const ty = type();
    const fd = new URLSearchParams();
    ['_csrf', 'for', 'audience'].forEach((k) => fd.set(k, (form.elements[k] && form.elements[k].value) || ''));
    fd.set('type', ty);
    fd.set('body', ty === 'medal' ? wiki.value : svgBox.value);
    busy.hidden = false;
    try {
      const res = await fetch('/tools/certificates/preview', { method: 'POST', body: fd, headers: { 'x-csrf-token': fd.get('_csrf') }, credentials: 'same-origin' });
      if (id !== n) return;
      const body = await res.text();
      err.hidden = res.ok;
      if (!res.ok) { err.textContent = body.slice(0, 300); return; }
      img.hidden = ty !== 'certificate';
      text.hidden = ty !== 'medal';
      if (ty === 'medal') text.textContent = body;
      else {
        // A file that does not parse would only show a broken image: say why instead.
        const bad = new DOMParser().parseFromString(body, 'image/svg+xml').querySelector('parsererror');
        if (bad) { err.hidden = false; err.textContent = (err.dataset.broken || 'SVG') + ' — ' + bad.textContent.trim().split(/\n/).slice(0, 2).join(' ').slice(0, 220); img.hidden = true; return; }
        img.onerror = () => { err.hidden = false; err.textContent = err.dataset.broken || 'SVG'; };
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(body);
      }
    } catch (e) {
      if (id === n) { err.hidden = false; err.textContent = String(e.message || e); }
    } finally {
      if (id === n) busy.hidden = true;
    }
  };
  const soon = () => { clearTimeout(timer); timer = setTimeout(draw, 350); };
  form.addEventListener('change', (e) => {
    if (e.target.matches('[data-ctool-for]')) target();
    if (e.target.matches('[data-ctool-type]')) mode();
    if (e.target.matches('[data-recog-file]')) {
      const file = e.target.files && e.target.files[0];
      if (file && file.size > 3 * 1024 * 1024) { err.hidden = false; err.textContent = err.dataset.big || '3 MB'; return; }
      if (file) file.text().then((t) => { svgBox.value = t; draw(); });
      return;
    }
    soon();
  });
  form.addEventListener('input', (e) => { if (e.target === wiki) soon(); });
  // The place: typed into an empty box (the current one shows faintly), picked from Zury's own list.
  const find = form.querySelector('[data-ctool-find]');
  const forSel = form.querySelector('[data-ctool-for]');
  const list = form.querySelector('[data-ctool-list]');
  if (find && list) {
    const all = [...forSel.options].map((o) => ({ value: o.value, label: o.textContent.trim(), group: o.dataset.group || '', icon: o.dataset.icon || 'calendar-event' }));
    const escH = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    let shown = []; let at = -1;
    const close = () => { list.hidden = true; find.setAttribute('aria-expanded', 'false'); at = -1; };
    const mark = () => list.querySelectorAll('[role="option"]').forEach((el, i) => { el.classList.toggle('is-at', i === at); el.setAttribute('aria-selected', String(i === at)); if (i === at) el.scrollIntoView({ block: 'nearest' }); });
    const open = () => {
      const q = find.value.trim().toLowerCase();
      const curLabel = (forSel.selectedOptions[0] && forSel.selectedOptions[0].textContent.trim().toLowerCase()) || '';
      shown = (q && q !== curLabel ? all.filter((p) => p.label.toLowerCase().includes(q)) : all).slice(0, 60);
      at = shown.length ? 0 : -1;
      list.innerHTML = shown.length
        ? shown.map((p, i) => `<div class="z-ctool-opt${p.value === forSel.value ? ' is-cur' : ''}" role="option" id="ctool-opt-${i}" data-i="${i}"><i class="ti ti-${escH(p.icon)}"></i><span class="text-truncate">${escH(p.label)}</span><small>${escH(p.group)}</small></div>`).join('')
        : `<div class="z-ctool-none">${escH(list.dataset.none || '')}</div>`;
      list.hidden = false;
      find.setAttribute('aria-expanded', 'true');
      mark();
    };
    const pick = (p) => {
      if (!p) return;
      const changed = forSel.value !== p.value;
      forSel.value = p.value;
      find.value = p.label;
      find.blur();
      const icon = form.querySelector('[data-ctool-find-icon]'); if (icon) icon.className = 'ti ti-' + p.icon;
      close();
      if (!changed) return;
      target();
      soon();
    };
    find.addEventListener('focus', () => { open(); setTimeout(() => find.select(), 0); });
    find.addEventListener('mouseup', (e) => { if (find.selectionStart === 0 && find.selectionEnd === find.value.length) e.preventDefault(); });
    find.addEventListener('input', open);
    find.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (list.hidden) { open(); return; } if (shown.length) { at = (at + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length; mark(); } }
      else if (e.key === 'Enter') { e.preventDefault(); if (!list.hidden && at >= 0) pick(shown[at]); }
      else if (e.key === 'Escape') { find.blur(); }
    });
    // mousedown: picked before the box loses focus.
    list.addEventListener('mousedown', (e) => { const el = e.target.closest('[data-i]'); if (!el) return; e.preventDefault(); pick(shown[Number(el.dataset.i)]); });
    // Leaving the box: back to the chosen place's name.
    find.addEventListener('blur', () => { find.value = (forSel.selectedOptions[0] && forSel.selectedOptions[0].textContent.trim()) || ''; close(); });
  }
  // The SVG code itself, to edit by hand.
  const codeBtn = form.querySelector('[data-ctool-code]');
  if (codeBtn) codeBtn.addEventListener('click', () => {
    const show = svgBox.hidden;
    svgBox.hidden = !show;
    codeBtn.setAttribute('aria-pressed', String(show));
    codeBtn.classList.toggle('active', show);
    if (show && !svgBox.value.trim() && img.src.startsWith('data:image/svg+xml')) svgBox.value = decodeURIComponent(img.src.split(',').slice(1).join(','));
    if (show) svgBox.focus();
  });
  svgBox.addEventListener('input', soon);
  // An SVG dropped on the preview.
  const drop = document.querySelector('[data-ctool-drop]');
  if (drop) {
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('is-over'));
    drop.addEventListener('drop', (e) => {
      e.preventDefault();
      drop.classList.remove('is-over');
      const file = e.dataTransfer.files && e.dataTransfer.files[0];
      if (!file) return;
      if (file.size > 3 * 1024 * 1024) { err.hidden = false; err.textContent = err.dataset.big || '3 MB'; return; }
      const certRadio = form.querySelector('[data-ctool-type][value="certificate"]');
      if (certRadio && !certRadio.checked) { certRadio.checked = true; mode(); }
      file.text().then((t) => { svgBox.value = t; draw(); });
    });
  }
  // The preview as a file: SVG as it is, or PNG drawn at print size (A4 at 300 dpi).
  const fileName = () => ((form.elements.name && form.elements.name.value.trim()) || 'certificate').replace(/[\/:*?"<>|]+/g, '-').slice(0, 80);
  const saveAs = (blob, ext) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName() + '.' + ext; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000); };
  document.querySelectorAll('[data-ctool-dl]').forEach((b) => b.addEventListener('click', () => {
    if (type() === 'medal') { saveAs(new Blob([text.textContent], { type: 'text/plain;charset=utf-8' }), 'txt'); return; }
    if (!img.src.startsWith('data:image/svg+xml')) return;
    const svg = decodeURIComponent(img.src.split(',').slice(1).join(','));
    if (b.dataset.ctoolDl === 'svg') { saveAs(new Blob([svg], { type: 'image/svg+xml' }), 'svg'); return; }
    const pic = new Image();
    pic.onload = () => {
      const w = 3508; const h = Math.round(w * (pic.naturalHeight || 210) / (pic.naturalWidth || 297));
      const c = document.createElement('canvas'); c.width = w; c.height = h;
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, w, h); g.drawImage(pic, 0, 0, w, h);
      c.toBlob((bl) => { if (bl) saveAs(bl, 'png'); }, 'image/png');
    };
    pic.src = img.src;
  }));
  // A placeholder goes into the medal text where the cursor is; for a certificate it is copied.
  document.querySelectorAll('[data-ctool-ph]').forEach((b) => b.addEventListener('click', (e) => {
    const box = type() === 'medal' ? wiki : (!svgBox.hidden ? svgBox : null);
    if (!box) return;
    e.stopImmediatePropagation();
    const s = box.selectionStart == null ? box.value.length : box.selectionStart;
    box.setRangeText(b.dataset.ctoolPh, s, box.selectionEnd == null ? s : box.selectionEnd, 'end');
    box.focus();
    box.dispatchEvent(new Event('input', { bubbles: true }));
    soon();
  }, true));
  // Choosing the same file again still redraws.
  form.querySelectorAll('[data-recog-file]').forEach((f) => f.addEventListener('click', () => { f.value = ''; }));
  form.addEventListener('submit', (e) => {
    if (type() === 'certificate' && !svgBox.value.trim()) { e.preventDefault(); form.querySelector('[data-recog-file]').reportValidity && form.querySelector('[data-recog-file]').focus(); err.hidden = false; err.textContent = err.dataset.need || 'SVG'; }
  });
  target();
  mode();
  draw();
  document.querySelector('[data-ctool-refresh]')?.addEventListener('click', draw);
  // Typing in the medal's wikitext or any field: redraw a moment later.
  form.addEventListener('input', (e) => { if (e.target !== wiki && e.target.matches('input:not([type=file]), textarea')) soon(); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', zuryCertTool); else zuryCertTool();
window.addEventListener('load', zuryCertTool);

// Review target: a personal daily goal, kept in this browser only (click to change).
(() => {
  const el = document.querySelector('[data-goal]');
  if (!el) return;
  const KEY = 'zury.reviewGoal';
  const read = () => { try { return parseInt(localStorage.getItem(KEY), 10) || 0; } catch { return 0; } };
  const show = () => {
    const g = read();
    const today = Number(el.dataset.today) || 0;
    el.querySelector('[data-goal-of]').textContent = g ? g.toLocaleString(document.documentElement.lang || undefined) : '—';
    el.classList.toggle('is-met', !!g && today >= g);
  };
  const ask = () => {
    const v = window.prompt(el.dataset.ask, read() || 20);
    if (v === null) return;
    const n = Math.max(0, Math.min(1000, parseInt(v, 10) || 0));
    try { localStorage.setItem(KEY, String(n)); } catch { /* private window */ }
    show();
  };
  el.addEventListener('click', ask);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ask(); } });
  show();
})();

// Settings: the section menu follows the scroll.
(() => {
  const links = [...document.querySelectorAll('[data-set-link]')];
  if (!links.length || !('IntersectionObserver' in window)) return;
  const on = (id) => links.forEach((a) => a.classList.toggle('is-on', a.getAttribute('href') === '#' + id));
  const io = new IntersectionObserver((es) => { es.filter((e) => e.isIntersecting).forEach((e) => on(e.target.id)); }, { rootMargin: '-30% 0px -60% 0px' });
  links.forEach((a) => { const s = document.querySelector(a.getAttribute('href')); if (s) io.observe(s); });
})();

// Copy code for other sites: {origin} becomes this site's address.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-copy-abs]');
  if (!b) return;
  e.preventDefault();
  const text = b.dataset.copyAbs.split('{origin}').join(location.origin);
  // Fallback for browsers that refuse the clipboard API (no permission, or not a secure page).
  const legacy = () => {
    const ta = document.createElement('textarea');
    ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    (b.closest('.dropdown-menu') || document.body).appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    ta.remove();
    return ok;
  };
  const done = (ok) => {
    const i = b.querySelector('i');
    b.classList.add(ok ? 'is-copied' : 'is-failed');
    if (i) i.className = ok ? 'ti ti-check' : 'ti ti-x';
    if (!ok) window.prompt('Copy:', text);
    setTimeout(() => { b.classList.remove('is-copied', 'is-failed'); if (i) i.className = 'ti ti-copy'; }, 1600);
  };
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => done(true), () => done(legacy()));
  else done(legacy());
});

// Phones: tell CSS how tall the review bottom bar really is, so the decision bar sits right on it.
(function () {
  const nav = document.querySelector('.z-mnav');
  if (!nav) return;
  const set = () => {
    const h = getComputedStyle(nav).display === 'none' ? 0 : nav.getBoundingClientRect().height;
    document.documentElement.style.setProperty('--z-mnav-h', h ? h + 'px' : '');
  };
  set();
  window.addEventListener('resize', set);
  window.addEventListener('load', set);
  if (window.ResizeObserver) new ResizeObserver(set).observe(nav);
})();

// Phones: the decision bar's and the comment box's heights too, so the page leaves room for them at the end.
(function () {
  const set = () => {
    const dec = document.querySelector('.z-decide');
    if (!dec) return;
    const fixed = getComputedStyle(dec).position === 'fixed';
    document.documentElement.style.setProperty('--z-decide-h', fixed ? dec.getBoundingClientRect().height + 'px' : '');
    const com = document.querySelector('.z-review-side .z-review-comment');
    const cfixed = com && getComputedStyle(com).position === 'fixed';
    document.documentElement.style.setProperty('--z-comment-h', cfixed ? com.getBoundingClientRect().height + 'px' : '0px');
    if (com && window.ResizeObserver && !com._zRO) { com._zRO = new ResizeObserver(set); com._zRO.observe(com); }
    if (window.ResizeObserver && !dec._zRO) { dec._zRO = new ResizeObserver(set); dec._zRO.observe(dec); }
  };
  set();
  window.addEventListener('resize', set);
  window.addEventListener('load', set);
  document.addEventListener('zury:review-swapped', () => setTimeout(set, 50));
})();

// The one event search box: in the top bar on wide screens, at the top of the menu on narrow ones.
(function () {
  const form = document.querySelector('.z-topbar-inner > .z-search, form.z-search[role="search"]');
  const menu = document.getElementById('z-navbar');
  if (!form || !menu) return;
  const home = { parent: form.parentNode, mark: form.nextSibling };
  const NARROW = window.matchMedia('(max-width: 991.98px)');
  const place = () => {
    if (NARROW.matches) { if (form.parentNode !== menu) { menu.prepend(form); form.classList.add('z-search-menu'); } }
    else if (form.parentNode !== home.parent) { home.parent.insertBefore(form, home.mark); form.classList.remove('z-search-menu'); }
  };
  place();
  if (NARROW.addEventListener) NARROW.addEventListener('change', place);
})();

// Language switch: come back to exactly this view (the address as it is now, after any in-page
// swaps) and to the same scroll spot, so the change feels in place.
(function () {
  const KEY = 'zury.langScroll';
  const scroller = () => document.querySelector('.z-review-card');
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('[data-lang-switch]');
    if (!a || e.ctrlKey || e.metaKey || e.shiftKey) return;
    e.preventDefault();
    const here = location.pathname + location.search + location.hash;
    const sc = scroller();
    try { sessionStorage.setItem(KEY, JSON.stringify({ url: location.pathname + location.search, y: window.scrollY, inner: sc ? sc.scrollTop : 0 })); } catch { /* no memory */ }
    location.replace(`/preferences/language/${encodeURIComponent(a.dataset.langCode)}?next=${encodeURIComponent(here)}`);
  });
  // The top bar's language list: picking one goes there the same way. Arrow keys on the closed
  // list do nothing (they would change the language at each press); they only move inside it when open.
  document.addEventListener('keydown', (e) => {
    const sel = e.target.closest && e.target.closest('[data-lang-select]');
    if (!sel || !/^(Arrow|Page|Home$|End$)/.test(e.key)) return;
    let open = false;
    try { open = sel.matches(':open'); } catch { /* older browsers */ }
    if (!open) e.preventDefault();
  }, true);
  document.addEventListener('change', (e) => {
    const sel = e.target.closest && e.target.closest('[data-lang-select]');
    if (!sel) return;
    const here = location.pathname + location.search + location.hash;
    const sc = scroller();
    try { sessionStorage.setItem(KEY, JSON.stringify({ url: location.pathname + location.search, y: window.scrollY, inner: sc ? sc.scrollTop : 0 })); } catch { /* no memory */ }
    location.replace(`/preferences/language/${encodeURIComponent(sel.value)}?next=${encodeURIComponent(here)}`);
  });
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(KEY) || 'null'); sessionStorage.removeItem(KEY); } catch { /* none */ }
  if (saved && saved.url === location.pathname + location.search) {
    if ('scrollRestoration' in history) history.scrollRestoration = 'manual';
    const go = () => { window.scrollTo(0, saved.y || 0); const sc = scroller(); if (sc && saved.inner) sc.scrollTop = saved.inner; };
    go(); window.addEventListener('load', go, { once: true });
  }
}());

// A table copied (tab-separated, for a sheet) or saved as CSV: <button data-table-copy="#t">, <button data-table-csv="#t" data-name="x.csv">.
// Visible rows only; cells without text (buttons) are left out of each row's end.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-table-copy], [data-table-csv]');
  if (!b) return;
  const table = document.querySelector(b.dataset.tableCopy || b.dataset.tableCsv);
  if (!table) return;
  const cols = [...table.tHead.rows[0].cells].map((c, i) => ({ i, name: (c.textContent.trim() || c.querySelector('[title]')?.title || '').trim() })).filter((c) => c.name);
  const cell = (tr, i) => { const c = tr.cells[i]; return c ? c.textContent.replace(/\s+/g, ' ').trim() : ''; };
  const rows = [cols.map((c) => c.name), ...[...table.tBodies[0].rows].filter((tr) => !tr.hidden).map((tr) => cols.map((c) => cell(tr, c.i)))];
  if (b.dataset.tableCopy) {
    const text = rows.map((r) => r.join('\t')).join('\n');
    navigator.clipboard?.writeText(text).then(() => { const i = b.querySelector('i'); if (i) { const was = i.className; i.className = 'ti ti-check me-1'; setTimeout(() => { i.className = was; }, 1500); } });
  } else {
    const q = (v) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const blob = new Blob(['\ufeff' + rows.map((r) => r.map(q).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = b.dataset.name || 'table.csv';
    document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
});

// Tabs that switch parts of one page without a reload: <a data-pane-link="x" href="#x"> shows [data-pane="x"].
(() => {
  function show(key) {
    const panes = document.querySelectorAll('[data-pane]');
    if (!panes.length || ![...panes].some((p) => p.dataset.pane === key)) return false;
    panes.forEach((p) => { p.hidden = p.dataset.pane !== key; });
    document.querySelectorAll('[data-pane-link]').forEach((a) => {
      const bar = a.closest('.z-evhead-tabs, .z-seg, .z-lvl-nav, .z-config-tabs');
      const on = a.dataset.paneLink === key && bar;
      if (bar) { a.classList.toggle('active', Boolean(on)); a.closest('.step-item')?.classList.toggle('active', Boolean(on)); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); }
    });
    // Settings with side tabs: the tab open is kept for this page, so a save comes back to it.
    if (document.querySelector('.z-lvl-card')) try { sessionStorage.setItem('zPane:' + location.pathname, key); } catch (_) { /* no storage */ }
    return true;
  }
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('[data-pane-link]');
    if (!a || !show(a.dataset.paneLink)) return;
    e.preventDefault();
    history.replaceState(history.state, '', '#' + a.dataset.paneLink);
    if (!a.closest('.z-evhead-tabs')) document.querySelector('.z-evhead-tabs')?.scrollIntoView({ block: 'nearest' });
  });
  // The part named in the address (once the parts are there); series and edition settings open on their first part.
  const fromHash = () => {
    const k = location.hash.slice(1); if (k && show(k)) return;
    let kept = null; try { kept = sessionStorage.getItem('zPane:' + location.pathname); } catch (_) { /* no storage */ }
    if (kept && document.querySelector('.z-lvl-card') && show(kept)) return;
    const first = document.querySelector('.z-lvl-nav [data-pane-link], .z-lvl-card .z-config-tabs [data-pane-link]'); if (first) show(first.dataset.paneLink);
  };
  // A box that must be filled, in a tab not open: that tab opens, so the browser can point at it.
  document.addEventListener('invalid', (e) => { const pane = e.target.closest && e.target.closest('[data-pane][hidden]'); if (pane) show(pane.dataset.pane); }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', fromHash); else fromHash();
  window.addEventListener('load', fromHash);
})();

// A button that opens a folded part: <button data-open-details="#id">.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-open-details]');
  const d = b && document.querySelector(b.dataset.openDetails);
  if (!d) return;
  d.open = true;
  d.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});

// Results: how many places each person moved since you last looked (↑ green, ↓ red, • new). The
// ranking is kept on this device per event; the arrows stay until the ranking changes again.
(() => {
  function marks() {
    const table = document.querySelector('[data-rank-key]');
    if (!table || table.dataset.rankDone) return;
    table.dataset.rankDone = '1';
    const cells = [...table.querySelectorAll('[data-rank-user]')];
    if (!cells.length) return;
    const key = 'zury.rank.' + table.dataset.rankKey;
    const now = Object.fromEntries(cells.map((c) => [c.dataset.rankUser, Number(c.dataset.rank)]));
    let kept = null;
    try { kept = JSON.parse(localStorage.getItem(key) || 'null'); } catch { kept = null; }
    const same = (a, b) => a && b && Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => a[k] === b[k]);
    // The ranking to compare with: the one before the last change.
    let base = null;
    if (kept && same(kept.now, now)) base = kept.base;
    else if (kept && kept.now) base = kept.now;
    try { localStorage.setItem(key, JSON.stringify({ base, now })); } catch { /* not kept */ }
    if (!base) return;
    const zt = (s, v) => (window.zt ? window.zt(s, v) : s.replace('{n}', v && v.n));
    const nf = new Intl.NumberFormat(window.zuryLocale || undefined);
    cells.forEach((c) => {
      const was = base[c.dataset.rankUser];
      const moved = was == null ? null : was - now[c.dataset.rankUser];
      if (moved === 0) return;
      const m = document.createElement('span');
      m.className = 'z-rank-mv ' + (moved == null ? 'is-new' : moved > 0 ? 'is-up' : 'is-down');
      m.title = moved == null ? zt('New since your last look') : zt(moved > 0 ? 'Up {n} since your last look' : 'Down {n} since your last look', { n: Math.abs(moved) });
      m.setAttribute('aria-label', m.title);
      m.innerHTML = moved == null ? '<i class="ti ti-point-filled"></i>' : `<i class="ti ti-arrow-${moved > 0 ? 'up' : 'down'}"></i>${nf.format(Math.abs(moved))}`;
      c.append(m);
    });
  }
  marks();
  document.addEventListener('DOMContentLoaded', marks);
  window.addEventListener('load', marks);
})();

// Filter buttons over a list: <nav data-chip-filter="#x tbody"><button data-chip="k"> show the rows whose
// data-chips include k ("all" shows every row).
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-chip-filter] [data-chip]');
  if (!b) return;
  const bar = b.closest('[data-chip-filter]');
  bar.querySelectorAll('[data-chip]').forEach((x) => x.classList.toggle('is-on', x === b));
  const k = b.dataset.chip;
  document.querySelectorAll(bar.dataset.chipFilter + ' > [data-chips]').forEach((row) => {
    row.hidden = k !== 'all' && !row.dataset.chips.split(' ').includes(k);
    if (row.hidden) row.querySelectorAll('input[type="checkbox"]:checked').forEach((c) => { c.checked = false; c.dispatchEvent(new Event('change', { bubbles: true })); });
  });
});

// Long lists: [data-clip="8"] shows its first 8 (visible) items and a "Show N more" button under it
// ([data-clip-label] with {n}); the button opens the rest in place, nothing reloads. A chip filter re-counts.
(function () {
  const fmt = (n) => { try { return new Intl.NumberFormat(document.documentElement.lang || 'en').format(n); } catch (e) { return String(n); } };
  const run = (box) => {
    const n = Number(box.dataset.clip) || 8;
    const kids = [...box.children];
    kids.forEach((x) => x.classList.remove('is-clipped'));
    const shown = kids.filter((x) => !x.hidden);
    const more = box.classList.contains('is-open') ? 0 : shown.length - n;
    if (more > 0) shown.slice(n).forEach((x) => x.classList.add('is-clipped'));
    let btn = box.zClipBtn;
    if (more > 0 && !btn) {
      btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'z-clip-more';
      btn.addEventListener('click', () => { box.classList.add('is-open'); run(box); });
      (box.closest('.table-responsive') || box.closest('table') || box).after(btn);
      box.zClipBtn = btn;
    }
    if (btn) { btn.hidden = more <= 0; btn.innerHTML = '<i class="ti ti-chevron-down"></i>' + (box.dataset.clipLabel || '+{n}').replace('{n}', fmt(more)); }
  };
  document.querySelectorAll('[data-clip]').forEach(run);
  document.addEventListener('zury:refreshed', () => document.querySelectorAll('[data-clip]').forEach(run));
  document.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('[data-chip-filter] [data-chip]')) setTimeout(() => document.querySelectorAll('[data-clip]').forEach(run)); });
})();

// Ticking rows for one form: <input data-check-all="f"> ticks every visible box of form f; [data-check-count="f"]
// shows how many are ticked; [data-needs-check="f"] buttons wait until one is.
(() => {
  const sync = (id) => {
    const boxes = [...document.querySelectorAll(`input[type="checkbox"][form="${id}"]`)];
    const n = boxes.filter((b) => b.checked).length;
    document.querySelectorAll(`[data-check-count="${id}"]`).forEach((el) => { el.textContent = Number(n).toLocaleString(window.zuryLocale || undefined); });
    document.querySelectorAll(`[data-needs-check="${id}"]`).forEach((b) => { b.disabled = !n; });
    document.querySelectorAll(`[data-check-all="${id}"]`).forEach((a) => { a.checked = n > 0 && n === boxes.length; a.indeterminate = n > 0 && n < boxes.length; });
  };
  document.addEventListener('change', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || t.type !== 'checkbox') return;
    // A group of [data-check] boxes (the first handler) is not a form's: leave it alone.
    if (t.dataset.checkAll && document.querySelector(`input[type="checkbox"][form="${t.dataset.checkAll}"]`)) {
      document.querySelectorAll(`input[type="checkbox"][form="${t.dataset.checkAll}"]`).forEach((b) => { if (!b.closest('[hidden]')) b.checked = t.checked; });
      sync(t.dataset.checkAll);
    } else if (t.getAttribute('form') && document.querySelector(`[data-check-count="${t.getAttribute('form')}"], [data-needs-check="${t.getAttribute('form')}"]`)) sync(t.getAttribute('form'));
  });
})();

// Filter pills keep one width: the width the pill has with its first ("All …") choice. A longer
// choice fades out before the arrow (the pill draws it) and shows whole on hover; the row never jumps.
(function () {
  const lock = (s) => {
    const pill = s.parentElement;
    if (pill.dataset.w0) return;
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
  const tip = (s) => { const o = s.selectedOptions[0]; s.title = o && s.selectedIndex > 0 ? o.text : ''; };
  // Measured once the page's fonts are in (Bangla measured in a fallback font comes out too narrow).
  (document.fonts ? document.fonts.ready : Promise.resolve()).then(() => document.querySelectorAll('.z-pill > select, .z-ttf > select').forEach((s) => { lock(s); tip(s); }));
  document.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('.z-pill > select, .z-ttf > select')) tip(e.target); });
})();



// Rounds page: each round's fields follow its marking type and how entries go on.
document.addEventListener('change', (e) => {
  const row = e.target.closest && e.target.closest('.z-round-row');
  if (!row) return;
  if (e.target.name === 'method') row.querySelector('[data-round-range]').hidden = e.target.value !== 'number';
  if (e.target.name === 'advance') row.querySelectorAll('[data-adv]').forEach((x) => { x.hidden = x.dataset.adv !== e.target.value; });
  if (e.target.name === 'remove') row.classList.toggle('is-removed', e.target.checked);
});

// Photos by participant: each person's row scrolls sideways; the arrow shows while more is hidden.
(function () {
  const fit = (row) => { const go = row.parentElement.querySelector('[data-pstrip-go]'); if (go) go.hidden = row.scrollLeft + row.clientWidth >= row.scrollWidth - 4; };
  const all = () => document.querySelectorAll('[data-pstrip]').forEach(fit);
  document.addEventListener('scroll', (e) => { if (e.target.matches && e.target.matches('[data-pstrip]')) fit(e.target); }, true);
  document.addEventListener('click', (e) => {
    const go = e.target.closest && e.target.closest('[data-pstrip-go]');
    if (!go) return;
    const row = go.parentElement.querySelector('[data-pstrip]');
    row.scrollBy({ left: row.clientWidth * 0.8, behavior: 'smooth' });
  });
  window.addEventListener('resize', all);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', all); else all();
  window.addEventListener('load', all);
})();

// Photo viewer: a picture fills the screen; wheel or +/− zooms where the pointer is, drag moves
// it, double-click zooms in or out; ←/→ go through the other pictures of the page; C pins the
// one shown on the left to compare it, side by side, with the next ones (zoom and move together).
// Opened by [data-view-open] inside an element carrying data-view="<large picture>" (and
// data-view-title); the pictures of its [data-view-set] (else of the page) are the ones gone through.
(function () {
  let root = null; let list = []; let at = 0; let pin = -1;
  let z = 1; let tx = 0; let ty = 0;
  const T = (s) => (window.zt ? window.zt(s) : s);
  const btn = (v, icon, label) => `<button type="button" data-v="${v}" title="${T(label)}" aria-label="${T(label)}"><i class="ti ti-${icon}"></i></button>`;
  const build = () => {
    root = document.createElement('div');
    root.className = 'z-viewer';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.innerHTML = '<div class="z-viewer-stage"><figure class="z-viewer-pane" data-pane="pin" hidden><img alt=""><figcaption></figcaption></figure><figure class="z-viewer-pane" data-pane="main"><img alt=""><figcaption></figcaption></figure></div>'
      + '<div class="z-viewer-bar">' + btn('prev', 'chevron-left', 'Previous') + '<span class="z-viewer-n"></span>' + btn('next', 'chevron-right', 'Next')
      + '<span class="z-viewer-sep"></span>' + btn('out', 'zoom-out', 'Zoom out') + btn('in', 'zoom-in', 'Zoom in') + btn('fit', 'arrows-minimize', 'Fit')
      + btn('pin', 'layout-columns', 'Compare side by side') + '<span class="z-viewer-sep"></span>' + btn('close', 'x', 'Close') + '</div>';
    document.body.appendChild(root);
    root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-v]');
      if (!b) return;
      ({ prev: () => go(-1), next: () => go(1), in: () => zoomBy(1.5), out: () => zoomBy(1 / 1.5), fit: reset, pin: togglePin, close })[b.dataset.v]();
    });
    root.querySelectorAll('.z-viewer-pane').forEach((pane) => {
      pane.addEventListener('wheel', (e) => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.2 : 1 / 1.2, pane, e.clientX, e.clientY); }, { passive: false });
      pane.addEventListener('dblclick', (e) => { if (z > 1.05) reset(); else zoomBy(3, pane, e.clientX, e.clientY); });
      let drag = null;
      pane.addEventListener('pointerdown', (e) => { if (z <= 1) return; drag = { x: e.clientX, y: e.clientY, tx, ty }; pane.setPointerCapture(e.pointerId); pane.classList.add('is-drag'); });
      pane.addEventListener('pointermove', (e) => { if (!drag) return; tx = drag.tx + e.clientX - drag.x; ty = drag.ty + e.clientY - drag.y; apply(); });
      const end = () => { drag = null; pane.classList.remove('is-drag'); };
      pane.addEventListener('pointerup', end);
      pane.addEventListener('pointercancel', end);
    });
  };
  const apply = () => root.querySelectorAll('.z-viewer-pane img').forEach((img) => { img.style.transform = `translate(${tx}px, ${ty}px) scale(${z})`; });
  const reset = () => { z = 1; tx = 0; ty = 0; apply(); };
  const zoomBy = (k, pane, cx, cy) => {
    const p = (pane || root.querySelector('[data-pane="main"]')).getBoundingClientRect();
    const x = cx == null ? p.width / 2 : cx - p.left;
    const y = cy == null ? p.height / 2 : cy - p.top;
    const z2 = Math.min(12, Math.max(1, z * k));
    tx = x - (x - tx) * (z2 / z); ty = y - (y - ty) * (z2 / z); z = z2;
    if (z === 1) { tx = 0; ty = 0; }
    apply();
  };
  const fill = (pane, item) => {
    const img = pane.querySelector('img');
    pane.classList.add('is-busy');
    img.onload = () => pane.classList.remove('is-busy');
    img.onerror = () => pane.classList.remove('is-busy');
    img.referrerPolicy = 'no-referrer';
    img.src = item.dataset.view;
    pane.querySelector('figcaption').textContent = item.dataset.viewTitle || '';
  };
  const show = () => {
    fill(root.querySelector('[data-pane="main"]'), list[at]);
    const pp = root.querySelector('[data-pane="pin"]');
    pp.hidden = pin < 0;
    if (pin >= 0) fill(pp, list[pin]);
    root.classList.toggle('is-compare', pin >= 0);
    root.querySelector('[data-v="pin"]').classList.toggle('is-on', pin >= 0);
    root.querySelector('.z-viewer-n').textContent = list.length > 1 ? `${at + 1} / ${list.length}` : '';
    root.querySelectorAll('[data-v="prev"], [data-v="next"], [data-v="pin"]').forEach((b) => { b.disabled = list.length < 2; });
    reset();
  };
  const go = (d) => {
    if (list.length < 2) return;
    at = (at + d + list.length) % list.length;
    if (at === pin) at = (at + d + list.length) % list.length;
    show();
  };
  const togglePin = () => { if (pin >= 0) { pin = -1; show(); return; } if (list.length < 2) return; pin = at; go(1); };
  const close = () => { root.hidden = true; document.documentElement.classList.remove('z-viewing'); pin = -1; };
  const open = (item) => {
    if (!root) build();
    const scope = item.closest('[data-view-set]') || document;
    list = [...scope.querySelectorAll('[data-view]')].filter((x) => x.dataset.view);
    at = Math.max(0, list.indexOf(item)); pin = -1;
    root.hidden = false;
    document.documentElement.classList.add('z-viewing');
    show();
  };
  window.zuryViewPhoto = open;
  document.addEventListener('click', (e) => {
    const b = e.target.closest && e.target.closest('[data-view-open]');
    if (!b) return;
    const item = b.closest('[data-view]');
    if (!item) return;
    e.preventDefault(); e.stopPropagation();
    open(item);
  }, true);
  document.addEventListener('keydown', (e) => {
    if (!root || root.hidden) return;
    const act = { Escape: close, ArrowLeft: () => go(-1), ArrowRight: () => go(1), '+': () => zoomBy(1.5), '=': () => zoomBy(1.5), '-': () => zoomBy(1 / 1.5), 0: reset, c: togglePin, C: togglePin }[e.key];
    if (!act) return;
    e.preventDefault(); e.stopImmediatePropagation();
    act();
  }, true);
})();

// A map of photos (Wikimedia Maps tiles, web Mercator): fits the pins, wheel or buttons zoom,
// drag moves; a pin shows the photo with links to open it or see it large.
(function () {
  const el = document.querySelector('[data-map]');
  if (!el) return;
  let pts = []; try { pts = JSON.parse(el.dataset.points || '[]'); } catch { pts = []; }
  const T = 256;
  const px = (lat, lon, z) => { const n = T * 2 ** z; const s = Math.sin(lat * Math.PI / 180); return [(lon + 180) / 360 * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n]; };
  const tiles = document.createElement('div'); tiles.className = 'z-map-tiles';
  const pins = document.createElement('div'); pins.className = 'z-map-pins';
  const card = document.createElement('div'); card.className = 'z-map-card'; card.hidden = true;
  const zoomBox = document.createElement('div'); zoomBox.className = 'z-map-zoom';
  zoomBox.innerHTML = '<button type="button" data-z="1" aria-label="+">+</button><button type="button" data-z="-1" aria-label="−">−</button>';
  el.append(tiles, pins, card, zoomBox);
  let z = 2; let cx = 0; let cy = 0; // the map's centre, in pixels at zoom z
  const fit = () => {
    const w = el.clientWidth; const h = el.clientHeight;
    if (!pts.length) { z = 2; [cx, cy] = px(23.7, 90.4, z); return; }
    for (z = 17; z > 1; z -= 1) {
      const xy = pts.map((p) => px(p.a, p.o, z));
      const xs = xy.map((q) => q[0]); const ys = xy.map((q) => q[1]);
      if (Math.max(...xs) - Math.min(...xs) < w - 80 && Math.max(...ys) - Math.min(...ys) < h - 80) { cx = (Math.max(...xs) + Math.min(...xs)) / 2; cy = (Math.max(...ys) + Math.min(...ys)) / 2; return; }
    }
    const xy = pts.map((p) => px(p.a, p.o, z)); cx = xy.reduce((a, q) => a + q[0], 0) / xy.length; cy = xy.reduce((a, q) => a + q[1], 0) / xy.length;
  };
  const draw = () => {
    const w = el.clientWidth; const h = el.clientHeight; const n = 2 ** z;
    const x0 = cx - w / 2; const y0 = cy - h / 2;
    const html = [];
    for (let ty = Math.floor(y0 / T); ty <= Math.floor((y0 + h) / T); ty += 1) {
      if (ty < 0 || ty >= n) continue;
      for (let tx = Math.floor(x0 / T); tx <= Math.floor((x0 + w) / T); tx += 1) {
        const wx = ((tx % n) + n) % n;
        html.push('<img alt="" draggable="false" src="https://maps.wikimedia.org/osm-intl/' + z + '/' + wx + '/' + ty + '.png" style="left:' + (tx * T - x0) + 'px;top:' + (ty * T - y0) + 'px">');
      }
    }
    tiles.innerHTML = html.join('');
    pins.innerHTML = '';
    pts.forEach((p, i) => {
      const [x, y] = px(p.a, p.o, z);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'z-map-pin is-' + (p.s || ''); b.dataset.i = i; b.title = p.t;
      b.style.left = (x - x0) + 'px'; b.style.top = (y - y0) + 'px';
      if (p.th) b.style.backgroundImage = 'url("' + p.th + '")';
      pins.appendChild(b);
    });
  };
  const zoomAt = (d, mx, my) => {
    const z2 = Math.max(1, Math.min(18, z + d)); if (z2 === z) return;
    const w = el.clientWidth; const h = el.clientHeight;
    const ox = (mx == null ? w / 2 : mx) - w / 2; const oy = (my == null ? h / 2 : my) - h / 2;
    const k = 2 ** (z2 - z);
    cx = (cx + ox) * k - ox; cy = (cy + oy) * k - oy; z = z2;
    card.hidden = true; draw();
  };
  el.addEventListener('wheel', (e) => { e.preventDefault(); const r = el.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1 : -1, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  zoomBox.addEventListener('click', (e) => { const b = e.target.closest('[data-z]'); if (b) zoomAt(Number(b.dataset.z)); });
  let drag = null; let moved = false;
  el.addEventListener('pointerdown', (e) => { if (e.target.closest('.z-map-card, .z-map-zoom')) return; drag = { x: e.clientX, y: e.clientY, cx, cy }; moved = false; });
  window.addEventListener('pointermove', (e) => { if (!drag) return; const dx = e.clientX - drag.x; const dy = e.clientY - drag.y; if (Math.abs(dx) + Math.abs(dy) > 3) moved = true; cx = drag.cx - dx; cy = drag.cy - dy; if (moved) { el.classList.add('is-drag'); draw(); } });
  window.addEventListener('pointerup', () => { drag = null; el.classList.remove('is-drag'); });
  el.addEventListener('click', (e) => {
    if (moved) { moved = false; return; }
    const pin = e.target.closest('.z-map-pin');
    if (!pin) { if (!e.target.closest('.z-map-card, .z-map-zoom')) card.hidden = true; return; }
    const p = pts[Number(pin.dataset.i)];
    const esc = (s) => String(s || '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    card.innerHTML = '<div data-view="' + esc(p.v) + '" data-view-title="' + esc(p.t) + '">' + (p.th ? '<img src="' + esc(p.th) + '" alt="" referrerpolicy="no-referrer">' : '') + '<div class="z-map-card-t">' + esc(p.t) + '</div><div class="z-map-card-a"><a href="' + esc(p.u) + '">' + esc(el.dataset.open) + '</a>' + (p.v ? '<button type="button" data-view-open>' + esc(el.dataset.viewLabel) + '</button>' : '') + '</div></div>';
    card.style.left = pin.style.left; card.style.top = pin.style.top;
    // Near the top edge the card opens below the pin, so it is not cut off.
    card.classList.toggle('is-below', parseFloat(pin.style.top) < 250);
    card.hidden = false;
  });
  window.addEventListener('resize', draw);
  fit(); draw();
})();

// Copy a field's text: <button data-copy-from="#id">. The button says so for a moment.
document.addEventListener('click', (e) => {
  const b = e.target.closest && e.target.closest('[data-copy-from]');
  if (!b) return;
  const f = document.querySelector(b.dataset.copyFrom);
  if (!f) return;
  const done = () => { b.classList.add('btn-success'); setTimeout(() => b.classList.remove('btn-success'), 1200); };
  if (navigator.clipboard) navigator.clipboard.writeText(f.value || f.textContent).then(done, () => { f.select(); document.execCommand('copy'); done(); });
  else { f.select(); document.execCommand('copy'); done(); }
});

// A ranking board: drag photos into order, or move one with its arrows; the numbers follow.
(function () {
  const list = document.querySelector('[data-rank-list]');
  if (!list) return;
  const renumber = () => list.querySelectorAll('[data-rank-item]').forEach((li, i) => { li.querySelector('[data-rank-no]').textContent = (i + 1).toLocaleString(document.documentElement.lang || undefined); });
  let dragged = null;
  list.addEventListener('dragstart', (e) => { dragged = e.target.closest('[data-rank-item]'); if (dragged) { dragged.classList.add('is-drag'); e.dataTransfer.effectAllowed = 'move'; } });
  list.addEventListener('dragend', () => { if (dragged) dragged.classList.remove('is-drag'); dragged = null; renumber(); });
  list.addEventListener('dragover', (e) => {
    if (!dragged) return;
    e.preventDefault();
    const over = e.target.closest('[data-rank-item]');
    if (!over || over === dragged) return;
    const r = over.getBoundingClientRect();
    const after = (e.clientY - r.top) / r.height > 0.5 || ((e.clientY - r.top) / r.height > 0.2 && (e.clientX - r.left) / r.width > 0.5);
    list.insertBefore(dragged, after ? over.nextSibling : over);
  });
  list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-rank-move]');
    if (!b) return;
    const li = b.closest('[data-rank-item]');
    if (Number(b.dataset.rankMove) < 0 && li.previousElementSibling) list.insertBefore(li, li.previousElementSibling);
    else if (Number(b.dataset.rankMove) > 0 && li.nextElementSibling) list.insertBefore(li.nextElementSibling, li);
    renumber();
    b.focus();
  });
})();

// Photo grids: small, medium or large pictures ([data-thumb-size] buttons). Kept per browser.
(function () {
  const KEY = 'zury.thumb';
  const set = (v) => { const h = document.documentElement; h.classList.remove('z-th-s', 'z-th-l'); if (v === 's' || v === 'l') h.classList.add('z-th-' + v); document.querySelectorAll('[data-thumb-size]').forEach((b) => b.classList.toggle('active', b.dataset.thumbSize === (v || 'm'))); };
  let v = 'm'; try { v = localStorage.getItem(KEY) || 'm'; } catch { v = 'm'; }
  set(v);
  document.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('[data-thumb-size]'); if (!b) return; try { localStorage.setItem(KEY, b.dataset.thumbSize); } catch { /* none */ } set(b.dataset.thumbSize); });
  document.addEventListener('zury:review-swapped', () => { try { set(localStorage.getItem(KEY) || 'm'); } catch { set('m'); } });
})();

// A reviewer's note: the speech icon by their name. Pointing at it shows the note in a small card by the icon
// (below, or above when there's no room); a click or tap keeps it open until a click elsewhere, Esc, or the
// icon again. The card sits on the page, so a scrolling table can't clip it, and follows the icon as things scroll.
(() => {
  let tip = null; let btn = null; let pinned = false; let timer = 0;
  const close = () => { if (tip) tip.remove(); if (btn) { btn.classList.remove('is-on'); btn.setAttribute('aria-expanded', 'false'); } tip = null; btn = null; pinned = false; };
  const place = () => {
    if (!tip) return;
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
  const open = (b) => {
    if (btn === b) return;
    close();
    const src = document.getElementById(b.dataset.noteOpen);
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
    const b = e.target.closest && e.target.closest('[data-note-open]');
    if (b) {
      e.preventDefault();
      if (btn === b && pinned) return close();
      open(b); pinned = true;
      return;
    }
    if (tip && !tip.contains(e.target)) close();
  });
  const fine = window.matchMedia('(hover: hover) and (pointer: fine)');
  document.addEventListener('mouseover', (e) => {
    if (!fine.matches || pinned) return;
    const b = e.target.closest && e.target.closest('[data-note-open]');
    const inTip = tip && tip.contains(e.target);
    clearTimeout(timer);
    if (b) timer = setTimeout(() => open(b), 120);
    else if (tip && !inTip) timer = setTimeout(close, 150);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && tip) { const b = btn; close(); b.focus(); } });
  window.addEventListener('resize', place);
  document.addEventListener('scroll', place, { capture: true, passive: true });
  document.addEventListener('zury:refreshed', () => {
    if (!btn || btn.isConnected) return place();
    const again = document.querySelector('[data-note-open="' + btn.dataset.noteOpen + '"]');
    const keep = pinned;
    close();
    if (again && keep) { open(again); pinned = true; }
  });
})();


// Tables on a phone: each row a small card, like the events list: the first cell as its title, the
// others as "label value" (labels from the header). Tables with form fields, and grids, stay tables.
(function () {
  const skip = '.z-ev-table, .z-perm, .z-ss-matrix, .z-reach-grid, .z-subs-table, .z-no-stack';
  document.querySelectorAll('table.card-table, table.z-an-table').forEach((tb) => {
    if (tb.matches(skip) || tb.querySelector('input, select, textarea, form')) return;
    const heads = [...tb.querySelectorAll('thead th')];
    if (heads.length < 3) return;
    const label = (th) => (th.textContent.trim() || th.getAttribute('title') || (th.querySelector('[title]') || {}).title || '');
    tb.querySelectorAll('tbody tr').forEach((tr) => {
      // A heading with data-ic shows as that icon instead of its words; "-" (a badge that says enough): nothing.
      [...tr.children].forEach((td, i) => {
        if (!i || !heads[i] || td.querySelector(':scope > .z-rt-ic')) return;
        const ic = heads[i].dataset.ic;
        if (!ic) return td.setAttribute('data-label', label(heads[i]));
        if (ic === '-') return;
        const el = document.createElement('i');
        el.className = 'ti ti-' + ic + ' z-rt-ic'; el.title = label(heads[i]); el.setAttribute('aria-label', el.title);
        td.prepend(el);
      });
    });
    tb.classList.add('z-rtable');
  });
})();

// Display menu: "Live updates", kept in this browser; lists that can update themselves follow it.
(function () {
  const on = () => { try { return localStorage.getItem('zury.live') === '1'; } catch { return false; } };
  document.querySelectorAll('[data-live-toggle]').forEach((c) => { c.checked = on(); });
  document.addEventListener('change', (e) => {
    const c = e.target.closest && e.target.closest('[data-live-toggle]');
    if (!c) return;
    try { localStorage.setItem('zury.live', c.checked ? '1' : '0'); } catch { /* not kept */ }
    document.querySelectorAll('[data-live-toggle]').forEach((x) => { x.checked = c.checked; });
    document.dispatchEvent(new CustomEvent('zury:live'));
  });
})();

// Side tabs (event config, series/edition/organizer settings): at the end of each tab, buttons to the
// tab before and the one after, named after them. (Not while creating: that has its own Back/Next.)
function zuryTabSteps() {
  document.querySelectorAll('.card.z-side-tabs:is([data-wizard="tabs"], .z-lvl-card):not([data-tab-steps])').forEach((card) => {
    card.dataset.tabSteps = '1';
    const links = [...card.querySelectorAll('.z-config-tabs :is([data-step-link], [data-pane-link])')];
    const paneOf = (a) => (a.dataset.paneLink ? card.querySelector(`[data-pane="${a.dataset.paneLink}"]`) : card.querySelector(a.getAttribute('href')));
    const label = (a) => (a.querySelector('.z-step-label') || a).textContent.trim();
    links.forEach((a, i) => {
      const pane = paneOf(a);
      if (!pane) return;
      const go = (to, dir) => {
        if (!to) return '';
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'btn btn-ghost-secondary z-tab-step is-' + dir;
        b.innerHTML = dir === 'prev' ? '<i class="ti ti-chevron-left"></i><span></span>' : '<span></span><i class="ti ti-chevron-right"></i>';
        b.querySelector('span').textContent = label(to);
        b.addEventListener('click', () => { to.click(); card.scrollIntoView({ block: 'start', behavior: 'smooth' }); });
        return b;
      };
      const bar = document.createElement('div');
      bar.className = 'z-tab-steps';
      const p = go(links[i - 1], 'prev'); const n = go(links[i + 1], 'next');
      if (p) bar.append(p); if (n) bar.append(n);
      if (bar.children.length) pane.append(bar);
    });
  });
}
zuryTabSteps();
document.addEventListener('zury:refreshed', zuryTabSteps);

// Date picker: every date and date-time field opens Zury's own calendar panel instead of the browser's.
// The field itself stays and carries the value (it is only hidden); a button in its place shows the
// date in the page's language and opens the panel. A start and an end field side by side are a pair:
// the panel shades the days between them, an end can't fall before its start, and the end's panel
// offers lengths from the start (+7, +15, +30 days) and says how long the event runs.
(function () {
  const loc = window.zuryLocale || document.documentElement.lang || 'en-GB';
  const T = (s, v) => (window.zt ? window.zt(s, v) : s.replace('{n}', v && v.n));
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const parse = (v) => {
    const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d))?/.exec(v || '');
    return m ? new Date(+m[1], m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0)) : null;
  };
  const dayOnly = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const fmtDay = new Intl.DateTimeFormat(loc, { day: 'numeric', month: 'short', year: 'numeric' });
  const fmtTime = new Intl.DateTimeFormat(loc, { hour: 'numeric', minute: '2-digit', hourCycle: 'h12' });
  const period = (h) => (new Intl.DateTimeFormat(loc, { hour: 'numeric', hourCycle: 'h12' }).formatToParts(new Date(2026, 0, 1, h)).find((x) => x.type === 'dayPeriod') || { value: h < 12 ? 'AM' : 'PM' }).value;
  const AMPM = [period(0), period(12)];
  const fmtNum = new Intl.NumberFormat(loc);
  const monthNames = [...Array(12)].map((_, i) => new Intl.DateTimeFormat(loc, { month: 'long' }).format(new Date(2026, i, 1)));
  let weekStart = 0;
  try { const wi = new Intl.Locale(loc); const info = wi.getWeekInfo ? wi.getWeekInfo() : wi.weekInfo; if (info) weekStart = info.firstDay % 7; } catch { /* Sunday */ }
  const dayNames = [...Array(7)].map((_, i) => new Intl.DateTimeFormat(loc, { weekday: 'narrow' }).format(new Date(2026, 1, 1 + ((i + weekStart) % 7))));
  const SELECTOR = 'input[type="date"], input[type="datetime-local"]';
  const PAIRS = { startDate: 'endDate', startsAt: 'endsAt', from: 'to', start: 'end' };

  // The other field of a start/end pair, and whether this one is the end.
  function pairOf(input) {
    const form = input.form || input.closest('form') || document;
    const name = input.name || '';
    for (const [a, b] of Object.entries(PAIRS)) {
      const other = name.endsWith(a) ? name.slice(0, -a.length) + b : name.endsWith(b) ? name.slice(0, -b.length) + a : '';
      if (other) {
        const o = form.querySelector(`[name="${CSS.escape(other)}"]`);
        if (o && o.matches(SELECTOR)) return { other: o, isEnd: name.endsWith(b) };
      }
    }
    const box = input.closest('.z-set-control, .z-dp-pair');
    const both = box ? [...box.querySelectorAll(SELECTOR)] : [];
    if (both.length === 2) return { other: both[0] === input ? both[1] : both[0], isEnd: both[1] === input };
    return { other: null, isEnd: false };
  }

  function label(input) {
    const d = parse(input.value);
    if (!d) return '';
    return input.type === 'datetime-local' ? `${fmtDay.format(d)}, ${fmtTime.format(d)}` : fmtDay.format(d);
  }

  function refresh(input) {
    const btn = input._zdp;
    if (!btn) return;
    const text = label(input);
    btn.querySelector('span').textContent = text || '—';
    btn.classList.toggle('is-empty', !text);
    btn.classList.toggle('is-invalid', input.classList.contains('is-invalid'));
    btn.disabled = input.disabled || input.readOnly;
  }

  function enhance(input) {
    if (input._zdp || input.closest('[data-native-date]')) return;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = [...input.classList].filter((c) => c !== 'z-dp-in').join(' ') + ' z-dp-btn';
    if (!btn.classList.contains('form-control')) btn.classList.add('form-control');
    btn.innerHTML = '<i class="ti ti-calendar"></i><span></span>';
    const name = input.getAttribute('aria-label') || input.title;
    if (name) { btn.title = name; btn.setAttribute('aria-label', name); }
    btn.setAttribute('aria-haspopup', 'dialog');
    input.classList.add('z-dp-in');
    input.tabIndex = -1;
    input.after(btn);
    input._zdp = btn;
    btn.addEventListener('click', () => open(input));
    input.addEventListener('focus', () => btn.focus());
    input.addEventListener('change', () => refresh(input));
    input.addEventListener('invalid', () => btn.classList.add('is-invalid'));
    refresh(input);
  }

  // The panel: one at a time, made fresh on each opening.
  let panel = null;
  let state = null;

  function close(back) {
    if (!panel) return;
    panel.remove();
    panel = null;
    const inp = state && state.input;
    state = null;
    if (back && inp && inp._zdp) inp._zdp.focus();
  }

  function set(input, d, keepTime) {
    const old = parse(input.value);
    if (input.type === 'datetime-local') {
      const { isEnd } = pairOf(input);
      const h = keepTime && old ? old.getHours() : isEnd ? 23 : 0;
      const m = keepTime && old ? old.getMinutes() : isEnd ? 59 : 0;
      input.value = `${ymd(d)}T${pad(h)}:${pad(m)}`;
    } else input.value = ymd(d);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function open(input) {
    if (panel && state && state.input === input) return close(true);
    close();
    const sel = parse(input.value);
    const today = dayOnly(new Date());
    const view = sel || today;
    state = { input, year: view.getFullYear(), month: view.getMonth(), focus: dayOnly(sel || today) };
    panel = document.createElement('div');
    panel.className = 'z-dp';
    panel.setAttribute('role', 'dialog');
    document.body.append(panel);
    draw();
    place();
    const f = panel.querySelector('.z-dp-day.is-focus');
    if (f) f.focus();
  }

  function place() {
    if (!panel) return;
    const btn = state.input._zdp;
    const r = btn.getBoundingClientRect();
    if (innerWidth < 576) { panel.classList.add('is-sheet'); panel.style.left = panel.style.top = ''; return; }
    panel.classList.remove('is-sheet');
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    let left = Math.min(Math.max(8, r.left), innerWidth - w - 8);
    let top = r.bottom + 6;
    if (top + h > innerHeight - 8 && r.top - h - 6 > 8) top = r.top - h - 6;
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  function draw() {
    const { input, year, month, focus } = state;
    const sel = parse(input.value);
    const selDay = sel && dayOnly(sel);
    const { other, isEnd } = pairOf(input);
    const otherDay = other && parse(other.value) ? dayOnly(parse(other.value)) : null;
    const rangeA = isEnd ? otherDay : selDay;
    const rangeB = isEnd ? selDay : otherDay;
    const minD = parse(input.min) ? dayOnly(parse(input.min)) : null;
    const maxD = parse(input.max) ? dayOnly(parse(input.max)) : null;
    const lo = [minD, isEnd ? otherDay : null].filter(Boolean).sort((a, b) => b - a)[0] || null;
    const hi = maxD;
    const today = dayOnly(new Date());
    const first = new Date(year, month, 1);
    const lead = (first.getDay() - weekStart + 7) % 7;
    const start = new Date(year, month, 1 - lead);
    const years = [];
    for (let y = Math.min(year, today.getFullYear()) - 10; y <= Math.max(year, today.getFullYear()) + 10; y++) years.push(y);
    let days = '';
    for (let i = 0; i < 42; i++) {
      const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
      const t = +d;
      const cls = ['z-dp-day'];
      if (d.getMonth() !== month) cls.push('is-out');
      if (t === +today) cls.push('is-today');
      if (selDay && t === +selDay) cls.push('is-sel');
      if (otherDay && t === +otherDay) cls.push('is-other');
      if (rangeA && rangeB && t > +rangeA && t < +rangeB) cls.push('is-range');
      if (t === +focus) cls.push('is-focus');
      const off = (lo && t < +lo) || (hi && t > +hi);
      days += `<button type="button" class="${cls.join(' ')}" data-day="${ymd(d)}" tabindex="${t === +focus ? 0 : -1}"${off ? ' disabled' : ''} aria-label="${fmtDay.format(d)}"${selDay && t === +selDay ? ' aria-pressed="true"' : ''}>${fmtNum.format(d.getDate())}</button>`;
      if (i === 34 && new Date(start.getFullYear(), start.getMonth(), start.getDate() + 35).getMonth() !== month) break;
    }
    const isTime = input.type === 'datetime-local';
    const time = sel ? `${pad(sel.getHours())}:${pad(sel.getMinutes())}` : '';
    const lengths = isEnd && otherDay ? [7, 15, 30] : [];
    const span = isEnd && otherDay && selDay ? Math.round((selDay - otherDay) / 864e5) + 1 : 0;
    const two = (n) => fmtNum.format(100 + n).slice(-2);
    const dis = sel ? '' : ' disabled';
    const clear = input.required || !input.value ? '' : `<button type="button" class="z-dp-nav" data-clear title="${zEsc(T('Clear'))}"><i class="ti ti-x"></i></button>`;
    const hh = sel ? sel.getHours() % 12 || 12 : 12;
    const mm = sel ? sel.getMinutes() : 0;
    panel.innerHTML = `
      <div class="z-dp-head">
        <button type="button" class="z-dp-nav" data-move="-1" title="${zEsc(T('Previous month'))}"><i class="ti ti-chevron-left"></i></button>
        <select class="z-dp-month">${monthNames.map((m, i) => `<option value="${i}"${i === month ? ' selected' : ''}>${zEsc(m)}</option>`).join('')}</select>
        <select class="z-dp-year">${years.map((y) => `<option value="${y}"${y === year ? ' selected' : ''}>${fmtNum.format(y).replace(/[,٬]/g, '')}</option>`).join('')}</select>
        <button type="button" class="z-dp-nav" data-move="1" title="${zEsc(T('Next month'))}"><i class="ti ti-chevron-right"></i></button>
        <button type="button" class="z-dp-today" data-today>${zEsc(T('Today'))}</button>
      </div>
      <div class="z-dp-grid">${dayNames.map((n) => `<span class="z-dp-wd">${zEsc(n)}</span>`).join('')}${days}</div>
      ${lengths.length ? `<div class="z-dp-len">${span > 0 ? `<span class="z-dp-span">${zEsc(T('{n} days', { n: span }))}</span>` : ''}${lengths.map((n) => `<button type="button" class="z-dp-chip" data-len="${n}">+${fmtNum.format(n)}</button>`).join('')}</div>` : ''}
      ${isTime ? `<div class="z-dp-foot">
        <select class="z-dp-hm" data-hm="h" aria-label="hh"${dis}>${[...Array(12)].map((_, i) => `<option value="${i + 1}"${i + 1 === hh ? ' selected' : ''}>${two(i + 1)}</option>`).join('')}</select><b>:</b><select class="z-dp-hm" data-hm="m" aria-label="mm"${dis}>${[...Array(60)].map((_, i) => `<option value="${i}"${i === mm ? ' selected' : ''}>${two(i)}</option>`).join('')}</select>
        <span class="z-dp-ampm">${AMPM.map((x, i) => `<button type="button" data-ampm="${i}" class="${sel && (sel.getHours() >= 12) === !!i ? 'is-on' : ''}"${dis}>${zEsc(x)}</button>`).join('')}</span>
        <span class="ms-auto"></span>${clear}
        <button type="button" class="btn btn-primary btn-icon z-dp-ok" data-done title="${zEsc(T('Done'))}"><i class="ti ti-check"></i></button>
      </div>` : clear ? `<div class="z-dp-foot"><span class="ms-auto"></span>${clear}</div>` : ''}`;
  }

  function go(d) {
    state.focus = dayOnly(d);
    state.year = d.getFullYear();
    state.month = d.getMonth();
    draw();
    place();
    const f = panel.querySelector('.z-dp-day.is-focus');
    if (f) f.focus();
  }

  document.addEventListener('click', (e) => {
    if (!panel) return;
    if (!panel.contains(e.target)) {
      if (!state.input._zdp.contains(e.target)) close();
      return;
    }
    const b = e.target.closest('button');
    if (!b || b.disabled) return;
    const inp = state.input;
    if (b.dataset.day) {
      set(inp, parse(b.dataset.day), true);
      if (inp.type === 'date') return close(true);
      state.focus = parse(b.dataset.day);
      draw();
    } else if (b.dataset.move) {
      go(new Date(state.year, state.month + +b.dataset.move, Math.min(state.focus.getDate(), 28)));
    } else if ('today' in b.dataset) {
      go(dayOnly(new Date()));
    } else if (b.dataset.len) {
      const { other } = pairOf(inp);
      const s = dayOnly(parse(other.value));
      set(inp, new Date(s.getFullYear(), s.getMonth(), s.getDate() + +b.dataset.len - 1), true);
      go(parse(inp.value));
    } else if (b.dataset.time) {
      const d = parse(inp.value);
      inp.value = `${ymd(d)}T${b.dataset.time}`;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    } else if (b.dataset.ampm) {
      const d = parse(inp.value);
      const h = (d.getHours() % 12) + (+b.dataset.ampm ? 12 : 0);
      inp.value = `${ymd(d)}T${pad(h)}:${pad(d.getMinutes())}`;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    } else if ('clear' in b.dataset) {
      inp.value = '';
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      close(true);
    } else if ('done' in b.dataset) close(true);
  });

  document.addEventListener('change', (e) => {
    if (!panel || !panel.contains(e.target)) return;
    const t = e.target;
    if (t.matches('.z-dp-month, .z-dp-year')) {
      go(new Date(+panel.querySelector('.z-dp-year').value, +panel.querySelector('.z-dp-month').value, Math.min(state.focus.getDate(), 28)));
    } else if (t.dataset.hm) {
      const d = parse(state.input.value);
      const h12 = Math.min(12, Math.max(1, +panel.querySelector('[data-hm=h]').value || 12));
      const h = (h12 % 12) + (d.getHours() >= 12 ? 12 : 0);
      const m = Math.min(59, Math.max(0, +panel.querySelector('[data-hm=m]').value || 0));
      state.input.value = `${ymd(d)}T${pad(h)}:${pad(m)}`;
      state.input.dispatchEvent(new Event('change', { bubbles: true }));
      draw();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (!panel) return;
    if (e.key === 'Escape') { e.preventDefault(); return close(true); }
    if (!e.target.classList || !e.target.classList.contains('z-dp-day')) return;
    const f = state.focus;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (step) { e.preventDefault(); go(new Date(f.getFullYear(), f.getMonth(), f.getDate() + step)); }
    else if (e.key === 'PageUp' || e.key === 'PageDown') { e.preventDefault(); go(new Date(f.getFullYear(), f.getMonth() + (e.key === 'PageUp' ? -1 : 1), Math.min(f.getDate(), 28))); }
  });

  addEventListener('resize', place);
  addEventListener('scroll', place, true);

  const all = (root) => (root.querySelectorAll ? root.querySelectorAll(SELECTOR) : []).forEach(enhance);
  all(document);
  document.addEventListener('zury:refreshed', () => { close(); all(document); });
  new MutationObserver((list) => {
    for (const m of list) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches(SELECTOR)) enhance(n); else all(n); }
  }).observe(document.body, { childList: true, subtree: true });
  // A value set by a script (copying dates, a form reset) shows on the button too.
  document.addEventListener('reset', (e) => setTimeout(() => e.target.querySelectorAll(SELECTOR).forEach(refresh)));
  window.zuryDateRefresh = (input) => refresh(input);
})();

// A new event's "Day starts" choice: the organizer's own zone, from this device.
document.querySelectorAll('select[data-tz-auto]').forEach((sel) => {
  let zone = '';
  try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch { /* none */ }
  const off = String(-new Date().getTimezoneOffset());
  const opt = [...sel.options].find((o) => o.value === zone) || [...sel.options].find((o) => o.dataset.off === off);
  if (!opt) return;
  if (zone && opt.value !== zone) opt.value = zone;
  sel.value = opt.value;
  sel.removeAttribute('data-tz-auto');
});
// Under the time zone: when the event's day starts, in UTC (from the chosen option).
function zuryDayStart() {
  document.querySelectorAll('[data-day-start]').forEach((out) => {
    const sel = out.closest('.z-set-control')?.querySelector('select[name="timezone"]');
    const opt = sel && sel.selectedOptions[0];
    out.textContent = (opt && opt.dataset.start) || '';
  });
}
zuryDayStart();
document.addEventListener('change', (e) => { if (e.target.matches && e.target.matches('select[name="timezone"]')) zuryDayStart(); });

// Every dropdown sits against its own button: where the placement library's sums are off (a menu inside a
// small positioned box, a fixed bar), the menu is nudged back so its edge lines up with the button's, and
// kept inside the window.
document.addEventListener('shown.bs.dropdown', (e) => {
  const t = e.target;
  const wrap = t && t.closest('.dropdown, .dropup, .dropstart, .dropend, .btn-group');
  const m = wrap && wrap.querySelector(':scope > .dropdown-menu.show');
  if (!m) return;
  m.style.translate = '';
  requestAnimationFrame(() => {
    const tr = t.getBoundingClientRect(), mr = m.getBoundingClientRect();
    if (m.closest('.navbar, .z-nav') && !m.classList.contains('dropdown-menu-end')) return;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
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
document.addEventListener('hidden.bs.dropdown', (e) => { const w = e.target && e.target.closest('.dropdown, .dropup, .dropstart, .dropend, .btn-group'); const m = w && w.querySelector(':scope > .dropdown-menu'); if (m) m.style.translate = ''; });
