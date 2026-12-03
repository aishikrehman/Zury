// Submit page: articles found automatically (new and improved, with search, select N, sort), titles
// written by hand (links and diff links become titles), and a check whose result shows on the right.
(function () {
  const form = document.querySelector('form[data-sub2]');
  if (!form) return;
  const $ = (s, el = form) => el.querySelector(s);
  const $$ = (s, el = form) => [...el.querySelectorAll(s)];
  const lang = document.documentElement.lang || undefined;
  const nf = new Intl.NumberFormat(lang);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hosts = JSON.parse(form.dataset.hosts || '{}');
  const key = 'zury.submit.' + location.pathname;
  const store = { get() { try { return JSON.parse(sessionStorage.getItem(key) || '{}'); } catch { return {}; } }, set(v) { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* private window */ } } };

  // ── Tabs (remembered) ──
  const tabs = $$('[data-sub2-tab]');
  const show = (name) => {
    tabs.forEach((b) => { const on = b.dataset.sub2Tab === name; b.classList.toggle('is-on', on); b.setAttribute('aria-selected', String(on)); });
    $$('[data-sub2-pane]').forEach((p) => { p.hidden = p.dataset.sub2Pane !== name; });
    try { localStorage.setItem('zury.submitTab', name); } catch { /* ignore */ }
  };
  tabs.forEach((b) => b.addEventListener('click', () => show(b.dataset.sub2Tab)));
  if (tabs.length) { let t = null; try { t = localStorage.getItem('zury.submitTab'); } catch { /* ignore */ } if (t === 'write' && !$('[data-write-lines]').value.trim()) t = 'auto'; show($('[data-write-lines]').value.trim() ? 'write' : (t || 'auto')); }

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
  lines.addEventListener('blur', () => { const w = written(); if (w.join('\n') !== lines.value.trim()) lines.value = w.join('\n'); update(); });
  lines.addEventListener('input', () => update());
  const add = $('[data-write-add]');
  const addLine = () => { const v = toTitle(add.value); if (!v) return; lines.value = [...written(), v].filter((x, i, a) => a.indexOf(x) === i).join('\n'); add.value = ''; update(); };
  if (add) {
    add.addEventListener('keydown', (e) => {
      const list = add.parentElement.querySelector('.z-suggest-list');
      if (e.key === 'Enter' && (!list || list.hidden || !list.querySelector('.active'))) { e.preventDefault(); addLine(); }
    });
    // A suggestion picked with the mouse (or Enter on it) is added at once.
    const list = add.parentElement.querySelector('.z-suggest-list');
    if (list) list.addEventListener('mousedown', () => setTimeout(addLine, 0));
    $('[data-write-plus]')?.addEventListener('click', addLine);
  }

  // ── On someone else's behalf ──
  const behalfOn = $('[data-behalf-on]');
  const behalfName = $('[data-behalf-name]');
  if (behalfOn) behalfOn.addEventListener('change', () => {
    $('[data-behalf-box]').hidden = !behalfOn.checked;
    behalfName.disabled = !behalfOn.checked;
    if (behalfOn.checked) behalfName.focus(); else { behalfName.value = ''; load(); }
  });
  if (behalfName) behalfName.addEventListener('change', () => load());
  const who = () => (behalfOn && behalfOn.checked && behalfName.value.trim()) || '';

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
    $('[data-auto-who]').textContent = u || form.dataset.me;
    try {
      const r = await fetch(form.dataset.auto + '?all=1' + (u ? '&user=' + encodeURIComponent(u) : ''), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || S.fail);
      items = j.items || [];
      render();
    } catch (err) { body.innerHTML = `<div class="z-auto-empty text-danger">${esc(err.message || S.fail)}</div>`; }
  }
  const filter = () => {
    const q = ($('[data-auto-q]')?.value || '').trim().toLowerCase();
    $$('.z-auto-row', body || form).forEach((r) => { r.hidden = !!q && !r.dataset.q.includes(q); });
  };
  if (body) {
    $('[data-auto-q]').addEventListener('input', filter);
    $$('[data-auto-reload]').forEach((b) => b.addEventListener('click', load));
    $('[data-auto-sort]').addEventListener('click', (e) => { desc = !desc; e.currentTarget.querySelector('i').className = desc ? 'ti ti-sort-descending' : 'ti ti-sort-ascending'; render(); });
    $('[data-auto-none]').addEventListener('click', () => { $$('input[name=pick]', body).forEach((c) => { c.checked = false; }); update(); });
    $('[data-auto-take]').addEventListener('change', (e) => {
      let v = e.target.value; e.target.value = '';
      if (!v) return;
      if (v === 'custom') { v = window.prompt('#', '5'); if (!v || !/^\d+$/.test(v)) return; }
      take(v === 'all' ? Infinity : Number(v));
    });
    const take = (k) => { $$('input[name=pick]:not(:disabled)', body).filter((c) => !c.closest('.z-auto-row').hidden).forEach((c, i) => { c.checked = i < k; }); update(); };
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
    const wt = $('[data-write-total]'); if (wt) { wt.textContent = w ? nf.format(w) : ''; wt.hidden = !w; }
    $$('[data-g]', body || form).forEach((g) => { const k = g.querySelectorAll('input[name=pick]:checked').length; g.querySelector('[data-g-sel]').textContent = k ? '✓ ' + nf.format(k) : ''; });
    const btn = $('[data-sub2-check]'); btn.disabled = !n;
    const lab = $('[data-sub2-check-label]');
    const txt = (n === 1 ? lab.dataset.one : lab.dataset.many).replace('{n}', nf.format(n || 0));
    if (lab.textContent && lab.textContent !== txt) { btn.classList.remove('is-bump'); void btn.offsetWidth; btn.classList.add('is-bump'); }
    lab.textContent = txt;
  }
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
