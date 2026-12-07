// Submit page: one list of the articles found for the person (new and improved), with one box above it
// that narrows the list and adds a title or link that is not in it (links and diff links become titles);
// titles added so sit at the top, ticked. Then a check whose result shows on the right.
(function () {
  const form = document.querySelector('form[data-sub2]');
  if (!form) return;
  const $ = (s, el = form) => el.querySelector(s);
  const $$ = (s, el = form) => [...el.querySelectorAll(s)];
  const lang = document.documentElement.lang || undefined;
  const nf = new Intl.NumberFormat(lang);
  const esc = window.zEsc;
  const hosts = JSON.parse(form.dataset.hosts || '{}');
  const key = 'zury.submit.' + location.pathname;
  const store = { get() { try { return JSON.parse(sessionStorage.getItem(key) || '{}'); } catch { return {}; } }, set(v) { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* private window */ } } };

  // ── Written titles: links (also diff and old-revision links) become titles ──
  const lines = $('[data-write-lines]');
  const toTitle = (raw) => {
    const s = String(raw || '').trim();
    if (!/^https?:\/\//i.test(s)) return s.replace(/_/g, ' ');
    try {
      const u = new URL(s);
      const wiki = Object.keys(hosts).find((w) => hosts[w] === u.hostname);
      let title = u.searchParams.get('title');
      if (!title && u.pathname.startsWith('/wiki/')) title = decodeURIComponent(u.pathname.slice(6));
      if (!title) return s; // a diff link without a title: the server looks it up by page or revision
      title = title.replace(/_/g, ' ');
      // One wiki: the title alone; several: a clean link to the page (no diff, no oldid).
      return Object.keys(hosts).length > 1 || !wiki ? `https://${u.hostname}/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}` : title;
    } catch { return s; }
  };
  const written = () => [...new Set(lines.value.split(/\r?\n/).map(toTitle).filter(Boolean))];
  // With a found list, the hand-added titles show as ticked rows at its top; unticking one takes it away.
  const wbox = $('[data-written-list]');
  const showWritten = () => {
    if (!wbox) return;
    const w = written();
    wbox.hidden = !w.length;
    wbox.innerHTML = w.map((v) => `<label class="z-auto-row is-written"><input type="checkbox" class="form-check-input m-0" checked data-written="${esc(v)}">`
      + `<span class="z-kind is-written" title="${esc(S.written || '')}"><i class="ti ti-pencil"></i></span><span class="z-auto-t">${esc(decodeURIComponent(v.replace(/^https?:\/\/[^/]+\/wiki\//, '')).replace(/_/g, ' '))}</span></label>`).join('');
  };
  if (wbox) wbox.addEventListener('change', (e) => {
    const c = e.target.closest('[data-written]'); if (!c || c.checked) return;
    lines.value = written().filter((x) => x !== c.dataset.written).join('\n'); showWritten(); update();
  });
  lines.addEventListener('blur', () => { const w = written(); if (w.join('\n') !== lines.value.trim()) lines.value = w.join('\n'); update(); });
  lines.addEventListener('input', () => update());
  const add = $('[data-write-add]');
  const addLine = (raw = add.value) => {
    const vs = String(raw).split(/\r?\n/).map(toTitle).filter(Boolean);
    if (!vs.length) return;
    // A title that is in the found list is ticked there instead of added again.
    const rest = vs.filter((v) => {
      const row = body && $$('.z-auto-row', body).find((r) => !r.classList.contains('is-off') && r.dataset.q === v.toLowerCase());
      if (row) { row.querySelector('input').checked = true; return false; }
      return true;
    });
    lines.value = [...written(), ...rest].filter((x, i, a) => a.indexOf(x) === i).join('\n');
    add.value = ''; filter(); showWritten(); update();
  };
  if (add) {
    add.addEventListener('keydown', (e) => {
      const list = add.parentElement.querySelector('.z-suggest-list');
      if (e.key === 'Enter' && (!list || list.hidden || !list.querySelector('.active'))) { e.preventDefault(); addLine(); }
    });
    // Several lines pasted at once: each becomes an entry.
    add.addEventListener('paste', (e) => {
      const txt = (e.clipboardData && e.clipboardData.getData('text')) || '';
      if (/\n/.test(txt.trim())) { e.preventDefault(); addLine(txt); }
    });
    // A suggestion picked with the mouse (or Enter on it) is added at once.
    const list = add.parentElement.querySelector('.z-suggest-list');
    if (list) list.addEventListener('mousedown', () => setTimeout(addLine, 0));
    $('[data-write-plus]')?.addEventListener('click', () => addLine());
    const bulk = $('[data-bulk]'), bulkBtn = $('[data-bulk-toggle]');
    if (bulk && bulkBtn) {
      const bt = bulk.querySelector('[data-bulk-text]');
      const show = (on) => { bulk.hidden = !on; bulkBtn.classList.toggle('is-on', on); bulkBtn.setAttribute('aria-expanded', on); if (on) bt.focus(); };
      bulkBtn.addEventListener('click', () => show(bulk.hidden));
      bulk.querySelector('[data-bulk-add]').addEventListener('click', () => { if (!bt.value.trim()) return bt.focus(); addLine(bt.value); bt.value = ''; show(false); });
    }
  }

  // ── On someone else's behalf ──
  // One list picks whose entries: oneself (empty) or a participant.
  const behalfName = $('[data-behalf-name]');
  // A typed name loads when it is picked from the list or the box is left (Enter too).
  let lastWho = behalfName ? behalfName.value.trim() : '';
  const whoChanged = () => { const v = behalfName.value.trim(); if (v === lastWho) return; lastWho = v; load(); };
  if (behalfName) {
    // Wiki usernames that start with what is typed, in a list under the box; arrows and Enter to pick.
    const host = behalfName.dataset.userHost;
    const wl = $('[data-who-list]'); let act = -1, wt, wn = 0;
    const hideW = () => { wl.hidden = true; act = -1; };
    // The event's own participants come first (in name order), right from an empty box; wiki names after.
    let people = null;
    const loadPeople = () => people || (people = behalfName.dataset.people ? fetch(behalfName.dataset.people, { headers: { Accept: 'application/json' } }).then((x) => (x.ok ? x.json() : {})).then((d) => d.people || []).catch(() => []) : Promise.resolve([]));
    const fmtN = (n) => Number(n).toLocaleString(window.zuryLocale || undefined);
    const showW = () => {
      clearTimeout(wt);
      const q = behalfName.value.trim().replace(/_/g, ' ');
      wt = setTimeout(async () => {
        const my = ++wn;
        const ql = q.toLowerCase();
        const all = await loadPeople();
        const ours = (q ? [...all.filter(([u]) => u.toLowerCase().startsWith(ql)), ...all.filter(([u]) => !u.toLowerCase().startsWith(ql) && u.toLowerCase().includes(ql))] : all).slice(0, q ? 8 : 300);
        let wiki = [];
        if (q && host && ours.length < 8) {
          const pre = q.charAt(0).toUpperCase() + q.slice(1);
          const r = await fetch(`https://${host}/w/api.php?action=query&list=allusers&auprefix=${encodeURIComponent(pre)}&aulimit=8&format=json&origin=*`).then((x) => x.json()).catch(() => null);
          const seen = new Set(ours.map(([u]) => u));
          wiki = ((r && r.query && r.query.allusers) || []).map((u) => u.name).filter((u) => !seen.has(u)).slice(0, 8 - ours.length);
        }
        if (my !== wn) return;
        wl.innerHTML = ours.map(([u, n]) => `<button type="button" class="list-group-item list-group-item-action z-who-ours" data-name="${esc(u)}"><i class="ti ti-user-check"></i><span class="text-truncate">${esc(u)}</span>${n ? `<span class="z-who-n">${fmtN(n)}</span>` : ''}</button>`).join('')
          + wiki.map((u) => `<button type="button" class="list-group-item list-group-item-action" data-name="${esc(u)}">${esc(u)}</button>`).join('');
        wl.hidden = !wl.children.length || document.activeElement !== behalfName; act = -1;
      }, q ? 200 : 0);
    };
    behalfName.addEventListener('focus', showW);
    const pick = (u) => { behalfName.value = u; hideW(); whoChanged(); };
    wl.addEventListener('mousedown', (e) => { const b = e.target.closest('[data-name]'); if (b) { e.preventDefault(); pick(b.dataset.name); } });
    behalfName.addEventListener('input', showW);
    behalfName.addEventListener('blur', () => setTimeout(hideW, 100));
    behalfName.addEventListener('change', whoChanged);
    behalfName.addEventListener('keydown', (e) => {
      const els = wl.hidden ? [] : [...wl.children];
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && els.length) { e.preventDefault(); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length; els.forEach((x, i) => x.classList.toggle('active', i === act)); return; }
      if (e.key === 'Escape') return hideW();
      if (e.key === 'Enter') { e.preventDefault(); if (act >= 0 && els[act]) pick(els[act].dataset.name); else { hideW(); whoChanged(); } }
    });
  }
  const who = () => (behalfName && !behalfName.disabled && behalfName.value.trim()) || '';
  // "For someone else": on opens the name box for a username; off goes back to your own entries.
  const otherBtn = $('[data-who-other]');
  if (otherBtn) otherBtn.addEventListener('click', () => {
    const other = !otherBtn.classList.contains('is-on');
    otherBtn.classList.toggle('is-on', other); otherBtn.setAttribute('aria-pressed', other);
    if (!behalfName) return;
    behalfName.disabled = !other;
    behalfName.placeholder = other ? behalfName.dataset.phOther : behalfName.dataset.phMe;
    if (other) { behalfName.focus(); return; }
    behalfName.value = ''; if (lastWho) { lastWho = ''; load(); }
  });

  // ── Found automatically ──
  const body = $('[data-auto-body]');
  const S = body ? JSON.parse(body.dataset.strings || '{}') : {};
  let items = [];
  let desc = true;
  const picked = new Set(store.get().picked || []);
  const urlOf = (x) => `https://${hosts[x.wiki] || ''}/wiki/${encodeURIComponent(x.title.replace(/ /g, '_'))}`;
  const date = (iso) => { try { return new Date(iso).toLocaleDateString(lang, { day: 'numeric', month: 'short' }); } catch { return String(iso || '').slice(0, 10); } };
  const row = (x) => {
    const u = urlOf(x);
    const off = !!x.entered;
    return `<label class="z-auto-row${off ? ' is-off' : ''}" data-q="${esc(x.title.toLowerCase())}">`
      + `<input type="checkbox" class="form-check-input m-0" name="pick" value="${esc(u)}"${off ? ' disabled' : ''}${!off && picked.has(u) ? ' checked' : ''}>`
      + `<span class="z-kind is-${x.kind}" title="${esc(S[x.kind])}"><i class="ti ti-${x.kind === 'improved' ? 'trending-up' : 'file-plus'}"></i></span>`
      + `<span class="z-auto-t">${esc(x.title)}</span>`
      + (x.kind === 'improved' ? `<small class="z-auto-b" title="${esc(S.bytes.replace('{n}', nf.format(x.bytes)))}">+${nf.format(x.bytes)}</small>` : '')
      + (off ? `<small class="z-auto-st">${esc(x.entered.mine ? S.mine : S.other)}</small>` : `<small class="z-auto-d">${esc(date(x.created))}</small>`)
      + `<a class="z-auto-open" href="${esc(u)}" target="_blank" rel="noopener" title="↗" tabindex="-1"><i class="ti ti-external-link"></i></a></label>`;
  };
  const group = (id, label, list, open = true) => (list.length ? `<details class="z-auto-g" data-g="${id}"${open ? ' open' : ''}><summary><span>${esc(label)}</span><b>${nf.format(list.length)}</b><small data-g-sel></small></summary><div class="z-auto-rows">${list.map(row).join('')}</div></details>` : '');
  const render = () => {
    const sorted = [...items].sort((a, b) => (desc ? -1 : 1) * String(a.created).localeCompare(String(b.created)));
    const free = sorted.filter((x) => !x.entered);
    body.innerHTML = (group('new', S.new, free.filter((x) => x.kind === 'new'))
      + group('improved', S.improved, free.filter((x) => x.kind === 'improved'))
      + group('entered', S.entered, sorted.filter((x) => x.entered), false)) || `<div class="z-auto-empty">${esc(S.none)}</div>`;
    $('[data-auto-tools]').hidden = !free.length;
    const total = $('[data-auto-total]'); if (total) total.textContent = free.length ? nf.format(free.length) : '';
    filter(); update();
  };
  async function load() {
    if (!body || !form.dataset.auto) return;
    body.innerHTML = `<div class="z-auto-empty"><span class="spinner-border spinner-border-sm me-2"></span></div>`;
    const u = who();
    const whoEl = $('[data-auto-who]'); if (whoEl) whoEl.textContent = u || form.dataset.me;
    try {
      const r = await fetch(form.dataset.auto + '?all=1' + (u ? '&user=' + encodeURIComponent(u) : ''), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || S.fail);
      items = j.items || [];
      render();
    } catch (err) { body.innerHTML = `<div class="z-auto-empty text-danger">${esc(err.message || S.fail)}</div>`; }
  }
  const filter = () => {
    const raw = ($('[data-auto-q]')?.value || '').trim();
    const q = /^https?:\/\//i.test(raw) ? '' : raw.toLowerCase();
    $$('.z-auto-row', body || form).forEach((r) => { r.hidden = !!q && !r.dataset.q.includes(q); });
  };
  if (body) {
    $('[data-auto-q]').addEventListener('input', () => { filter(); update(); });
    $$('[data-auto-reload]').forEach((b) => b.addEventListener('click', load));
    $('[data-auto-sort]').addEventListener('click', (e) => { desc = !desc; e.currentTarget.querySelector('i').className = desc ? 'ti ti-sort-descending' : 'ti ti-sort-ascending'; render(); });
    // Select all: every free row now shown (the box may have narrowed the list); again to clear them.
    $('[data-auto-all]').addEventListener('change', (e) => {
      $$('input[name=pick]:not(:disabled)', body).filter((c) => !c.closest('.z-auto-row').hidden).forEach((c) => { c.checked = e.target.checked; });
      update();
    });
    body.addEventListener('change', update);
    load();
  }

  // ── Counts and the Check button ──
  function update() {
    const picks = $$('input[name=pick]:checked', body || form).map((c) => c.value);
    picked.clear(); picks.forEach((p) => picked.add(p));
    store.set({ picked: picks });
    const w = written().length;
    const n = picks.length + w;
    const free = body ? $$('input[name=pick]:not(:disabled)', body).filter((c) => !c.closest('.z-auto-row').hidden) : [];
    const all = $('[data-auto-all]');
    if (all) { const k = free.filter((c) => c.checked).length; all.checked = !!free.length && k === free.length; all.indeterminate = k > 0 && k < free.length; $('[data-auto-count]').textContent = free.length ? nf.format(k) + '/' + nf.format(free.length) : ''; }
    $$('[data-g]', body || form).forEach((g) => { const k = g.querySelectorAll('input[name=pick]:checked').length; g.querySelector('[data-g-sel]').textContent = k ? '✓ ' + nf.format(k) : ''; });
    const btn = $('[data-sub2-check]'); const max = +btn.dataset.max || 50, over = n > max;
    btn.disabled = !n || over; btn.closest('.z-sub2-go').hidden = !n; btn.classList.toggle('is-over', over); // nothing picked: no Check bar
    const lab = $('[data-sub2-check-label]');
    const txt = over ? btn.dataset.over.replace('{max}', nf.format(max)).replace('{n}', nf.format(n)) : (n === 1 ? lab.dataset.one : lab.dataset.many).replace('{n}', nf.format(n || 0));
    if (lab.textContent && lab.textContent !== txt) { btn.classList.remove('is-bump'); void btn.offsetWidth; btn.classList.add('is-bump'); }
    lab.textContent = txt;
  }
  showWritten();
  update();

  // ── Check: the result comes back into the right column; the left stays as it is ──
  let result = document.querySelector('[data-submit-result]');
  const holder = $('[data-check-steps]');
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    if (lines.value.trim()) lines.value = written().join('\n');
    const data = new URLSearchParams(new FormData(form));
    const rules = $$('[data-check-rules] [data-rule], [data-check-rules] .z-rule-where').map((x) => x.textContent.trim()).filter(Boolean);
    result.innerHTML = '<div class="z-checking is-inline"><div class="z-checking-card"><div class="fw-bold mb-3"></div><ul class="list-unstyled m-0"></ul></div></div>';
    result.querySelector('.fw-bold').textContent = holder.dataset.title;
    const ul = result.querySelector('ul');
    rules.forEach((r) => { const li = document.createElement('li'); li.innerHTML = '<span class="spinner-border spinner-border-sm me-2"></span><span></span>'; li.lastChild.textContent = r; ul.append(li); });
    [...ul.children].forEach((li, i) => setTimeout(() => { li.classList.add('is-done'); li.firstChild.className = 'ti ti-circle-check text-green me-2'; }, 350 * (i + 1)));
    if (window.matchMedia('(max-width: 991.98px)').matches) result.scrollIntoView({ block: 'start', behavior: 'smooth' });
    const started = Date.now();
    $('[data-sub2-check]').disabled = true;
    fetch(form.action, { method: 'POST', body: data, headers: { Accept: 'text/html' }, credentials: 'same-origin' })
      .then((r) => r.text())
      .then((html) => new Promise((ok) => setTimeout(() => ok(html), Math.max(0, 350 * (rules.length + 1) - (Date.now() - started)))))
      .then((html) => {
        const doc = new DOMParser().parseFromString(html, 'text/html');
        const fresh = doc.querySelector('[data-submit-result]');
        if (!fresh) throw new Error('no result');
        result.replaceWith(fresh);
        result = fresh;
        // Errors (wrong user, closed window…) appear above the form.
        form.querySelectorAll(':scope > .alert').forEach((a) => a.remove());
        [...doc.querySelectorAll('form[data-sub2] > .alert')].reverse().forEach((a) => form.prepend(a));
        update();
      })
      .catch(() => { HTMLFormElement.prototype.submit.call(form); });
  });

  // Opened from the dashboard with a title: check it at once.
  if (form.hasAttribute('data-autocheck') && lines.value.trim()) setTimeout(() => form.requestSubmit(), 100);
})();
