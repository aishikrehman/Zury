// Tracking, done in the browser: Zury passes along the editathon's article list (Fountain and
// Feather can't be read from here); everything else — reading each article from the wiki,
// counting its words (ztools' rule, wikitext.js), Wikidata, the figures and tables — happens on
// this device, and what was read is kept here (IndexedDB). A revision never changes, so an
// article is read again only after it was edited. The last result shows at once while the new
// one is made.
(function () {
  const POOL = 4;
  const DAY = 86400000;

  // --- kept on this device --------------------------------------------------------------
  let dbp = null;
  function db() {
    if (!dbp) {
      dbp = new Promise((ok, no) => {
        const r = indexedDB.open('zury-track', 1);
        r.onupgradeneeded = () => ['rev', 'wd', 'res'].forEach((n) => { if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); });
        r.onsuccess = () => ok(r.result);
        r.onerror = () => no(r.error);
      }).catch(() => null);
    }
    return dbp;
  }
  async function getMany(store, keys) {
    const out = new Map();
    const d = await db();
    if (!d || !keys.length) return out;
    return new Promise((ok) => {
      const tx = d.transaction(store);
      const s = tx.objectStore(store);
      keys.forEach((k) => { const q = s.get(k); q.onsuccess = () => { if (q.result !== undefined) out.set(k, q.result); }; });
      tx.oncomplete = () => ok(out);
      tx.onerror = () => ok(out);
    });
  }
  async function putMany(store, entries) {
    const d = await db();
    if (!d || !entries.length) return;
    await new Promise((ok) => {
      const tx = d.transaction(store, 'readwrite');
      const s = tx.objectStore(store);
      entries.forEach(([k, v]) => s.put(v, k));
      tx.oncomplete = ok; tx.onerror = ok; tx.onabort = ok;
    });
  }
  // Revisions not used for 60 days are dropped (once a day at most).
  async function prune() {
    try {
      if (Number(localStorage.getItem('zury.track.pruned') || 0) > Date.now() - DAY) return;
      localStorage.setItem('zury.track.pruned', String(Date.now()));
    } catch { return; }
    const d = await db();
    if (!d) return;
    const tx = d.transaction(['rev', 'wd'], 'readwrite');
    ['rev', 'wd'].forEach((n) => {
      tx.objectStore(n).openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (!c.value || (c.value.at || 0) < Date.now() - 60 * DAY) c.delete();
        c.continue();
      };
    });
  }

  // --- reading the wikis -------------------------------------------------------------------
  async function pool(jobs, n) {
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) { const k = i; i += 1; await jobs[k](); } }));
  }
  async function api(host, params) {
    const u = new URL(`https://${host}/w/api.php`);
    u.search = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', maxlag: '5', ...params }).toString();
    for (let tries = 0; ; tries += 1) {
      const r = await fetch(u, { credentials: 'omit' });
      const j = r.ok ? await r.json() : null;
      if (j && !j.error) return j;
      if (tries >= 2) throw new Error((j && j.error && j.error.info) || 'HTTP ' + r.status);
      await new Promise((ok) => setTimeout(ok, 1500 * (tries + 1)));
    }
  }
  // Titles in groups of at most 50, short enough for the address (Bangla grows ninefold encoded).
  function titleBatches(titles) {
    const out = []; let cur = []; let len = 0;
    for (const t of titles) {
      const n = encodeURIComponent(t).length + 3;
      if (cur.length && (cur.length >= 50 || len + n > 6000)) { out.push(cur); cur = []; len = 0; }
      cur.push(t); len += n;
    }
    if (cur.length) out.push(cur);
    return out;
  }
  // Title → { id, title, rev, qid } as the wiki has it now (following renames and redirects).
  async function pagesOf(host, titles) {
    const out = new Map();
    await pool(titleBatches(titles).map((b) => async () => {
      const q = (await api(host, { action: 'query', prop: 'info|pageprops', ppprop: 'wikibase_item', redirects: '1', titles: b.join('|') })).query || {};
      const norm = new Map((q.normalized || []).map((r) => [r.from, r.to]));
      const redir = new Map((q.redirects || []).map((r) => [r.from, r.to]));
      const byTitle = new Map((q.pages || []).map((p) => [p.title, p]));
      for (const t of b) {
        let x = norm.get(t) || t; x = redir.get(x) || x;
        const p = byTitle.get(x);
        out.set(t, p && !p.missing && p.lastrevid ? { id: p.pageid, title: p.title, rev: p.lastrevid, qid: (p.pageprops && p.pageprops.wikibase_item) || null } : null);
      }
    }), POOL);
    return out;
  }
  // The text of revisions not read before, 20 a request; each counted and kept.
  async function readRevs(host, wiki, revs, onStep) {
    const W = window.zuryWikitext;
    const groups = [];
    for (let i = 0; i < revs.length; i += 20) groups.push(revs.slice(i, i + 20));
    const got = new Map();
    await pool(groups.map((g) => async () => {
      const d = await api(host, { action: 'query', prop: 'revisions', rvprop: 'ids|content|timestamp|user', rvslots: 'main', revids: g.join('|') });
      const keep = [];
      for (const p of (d.query && d.query.pages) || []) {
        for (const rev of p.revisions || []) {
          const v = { ...W.fromText(rev.slots && rev.slots.main && rev.slots.main.content, wiki), touched: rev.timestamp, lastBy: rev.user, at: Date.now() };
          got.set(wiki + ':' + rev.revid, v); keep.push([wiki + ':' + rev.revid, v]);
        }
      }
      await putMany('rev', keep);
      onStep(g.length);
    }), POOL);
    return got;
  }
  // Wikidata: a person? which gender? what kind of thing, where. One query for up to 300 items.
  const FEMALE = ['Q6581072', 'Q1052281', 'Q15145779'];
  const MALE = ['Q6581097', 'Q2449503', 'Q15145778'];
  async function wikidataOf(qids, lang) {
    const kept = await getMany('wd', qids.map((q) => lang + ':' + q));
    const out = new Map();
    const want = [];
    for (const q of qids) { const h = kept.get(lang + ':' + q); if (h && h.at > Date.now() - 7 * DAY) out.set(q, h); else want.push(q); }
    const groups = [];
    for (let i = 0; i < want.length; i += 300) groups.push(want.slice(i, i + 300));
    await pool(groups.map((g) => async () => {
      const sparql = `SELECT ?i ?k ?kl ?ke ?g ?c WHERE { VALUES ?i { ${g.map((x) => 'wd:' + x).join(' ')} }
        OPTIONAL { ?i wdt:P31 ?k . OPTIONAL { ?k rdfs:label ?kl . FILTER(LANG(?kl) = "${lang}") } OPTIONAL { ?k rdfs:label ?ke . FILTER(LANG(?ke) = "en") } }
        OPTIONAL { ?i wdt:P21 ?g } OPTIONAL { ?i wdt:P625 ?c } }`;
      const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', credentials: 'omit', headers: { Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query: sparql }) }).catch(() => null);
      const rows = r && r.ok ? (((await r.json()).results || {}).bindings || []) : null;
      if (!rows) return;
      const id = (b) => (b ? b.value.replace(/^.*\//, '') : null);
      const by = new Map();
      for (const b of rows) {
        const x = by.get(id(b.i)) || { kinds: [], label: {}, g: null, c: null };
        const k = id(b.k);
        if (k && !x.kinds.includes(k)) x.kinds.push(k);
        if (k && (b.kl || b.ke) && !x.label[k]) x.label[k] = (b.kl || b.ke).value;
        if (k && b.kl) x.label[k] = b.kl.value;
        if (b.g && !x.g) x.g = id(b.g);
        if (b.c && !x.c) { const m = b.c.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/); if (m) x.c = [Number(m[2]), Number(m[1])]; }
        by.set(id(b.i), x);
      }
      const keep = [];
      for (const q of g) {
        const x = by.get(q) || { kinds: [], label: {} };
        const human = x.kinds.includes('Q5');
        const kind = human ? 'Q5' : x.kinds[0] || null;
        const v = { human, gender: human ? (FEMALE.includes(x.g) ? 'female' : MALE.includes(x.g) ? 'male' : x.g ? 'other' : 'unknown') : null, kind, kindLabel: kind ? x.label[kind] || kind : null, coords: x.c || null, at: Date.now() };
        out.set(q, v); keep.push([lang + ':' + q, v]);
      }
      await putMany('wd', keep);
    }), 2);
    return out;
  }

  // Pageviews of the last 30 days (Wikimedia's numbers; a few at a time).
  async function viewsOf(host, titles) {
    const out = new Map();
    const day = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const end = new Date(Date.now() - DAY); const begin = new Date(end.getTime() - 29 * DAY);
    const queue = [...titles];
    await Promise.all(Array.from({ length: 6 }, async () => {
      while (queue.length) {
        const t = queue.shift();
        const r = await fetch(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${host}/all-access/user/${encodeURIComponent(t.replace(/ /g, '_'))}/daily/${day(begin)}/${day(end)}`, { credentials: 'omit' }).catch(() => null);
        const j = r && r.ok ? await r.json().catch(() => null) : null;
        out.set(t, j ? (j.items || []).reduce((s, x) => s + (x.views || 0), 0) : (r && r.status === 404 ? 0 : null));
      }
    }));
    return out;
  }

  // A wiki as typed (bnwiki, bn.wikipedia.org) → its address.
  function hostOf(w) {
    const s = String(w || '').trim().toLowerCase();
    if (s.includes('.')) return s.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
    const m = s.match(/^([a-z_]+?)(wiki|wiktionary|wikibooks|wikinews|wikiquote|wikisource|wikiversity|wikivoyage)$/);
    return m ? m[1].replace(/_/g, '-') + '.' + (m[2] === 'wiki' ? 'wikipedia' : m[2]) + '.org' : '';
  }

  // The word count's own sources, read from the wiki: titles given, a category, a user's new articles.
  async function wordList(q, T) {
    const host = hostOf(q.wiki);
    if (!host) throw new Error(T['Give the wiki (bnwiki, enwiki…).']);
    const pages = [];
    const bare = (s, names) => String(s || '').trim().replace(new RegExp('^(' + names + ')\\s*:\\s*', 'i'), '');
    if (q.source === 'titles') {
      const titles = [...new Set(String(q.titles || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean))].slice(0, 1000);
      if (!titles.length) throw new Error(T['Give the articles, one per line.']);
      titles.forEach((title) => pages.push({ title }));
    } else if (q.source === 'category') {
      const cat = bare(q.category, 'category|বিষয়শ্রেণী|বিষয়শ্রেণী');
      if (!cat) throw new Error(T['Give the category.']);
      const ns = await api(host, { action: 'query', meta: 'siteinfo', siprop: 'namespaces' });
      const catNs = (((ns.query || {}).namespaces || {})['14'] || {}).name || 'Category';
      let cont = {};
      for (let i = 0; i < 2 && pages.length < 1000; i += 1) {
        const d = await api(host, { action: 'query', list: 'categorymembers', cmtitle: catNs + ':' + cat, cmnamespace: '0', cmlimit: '500', cmprop: 'title|timestamp', ...cont });
        for (const p of (d.query || {}).categorymembers || []) pages.push({ title: p.title, added: p.timestamp });
        if (!d.continue) break; cont = d.continue;
      }
      if (!pages.length) throw new Error(T['That category has no articles.']);
    } else {
      const user = bare(q.user, 'user|ব্যবহারকারী');
      if (!user) throw new Error(T['Give the username.']);
      let cont = {};
      for (let i = 0; i < 2 && pages.length < 1000; i += 1) {
        const d = await api(host, { action: 'query', list: 'usercontribs', ucuser: user, ucshow: 'new', ucnamespace: '0', uclimit: '500', ucprop: 'title|timestamp',
          ...(q.to && { ucstart: q.to + 'T23:59:59Z' }), ...(q.from && { ucend: q.from + 'T00:00:00Z' }), ...cont });
        for (const p of (d.query || {}).usercontribs || []) pages.push({ title: p.title, user, added: p.timestamp });
        if (!d.continue) break; cont = d.continue;
      }
    }
    return { host, pages: pages.slice(0, 1000), views: Boolean(q.views) };
  }

  // What was opened lately, on this device only: events by their page, counts by what was asked.
  const RECENT = 'zury.track.recent';
  function recent() { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } }
  function remember(item) {
    try {
      const id = item.href || JSON.stringify(item.q);
      const list = [item, ...recent().filter((x) => (x.href || JSON.stringify(x.q)) !== id)].slice(0, 20);
      localStorage.setItem(RECENT, JSON.stringify(list));
    } catch { /* no storage */ }
  }
  function showRecent() {
    const box = document.querySelector('[data-track-recent]');
    if (!box) return;
    const list = recent();
    const nf = new Intl.NumberFormat(window.zuryLocale || undefined);
    const icon = { fountain: 'droplet', feather: 'feather', dashboard: 'school', titles: 'list', category: 'folder', user: 'user' };
    const holder = box.querySelector('.z-wt-recent-list');
    holder.replaceChildren(...list.map((x, i) => {
      const el = document.createElement(x.href ? 'a' : 'button');
      if (x.href) el.href = x.href; else { el.type = 'button'; el.dataset.trackRecentRun = i; }
      el.className = 'z-wt-chip';
      const ic = document.createElement('i'); ic.className = 'ti ti-' + (icon[x.kind] || 'abc');
      const nm = document.createElement('span'); nm.textContent = x.label || '…';
      const n = document.createElement('small'); n.textContent = nf.format(x.words || 0);
      el.append(ic, nm, n);
      return el;
    }));
    box.hidden = !list.length;
  }

  // --- putting it together -----------------------------------------------------------------
  function summarise(L) {
    const n = L.length || 1;
    const pct = (f) => Math.round((L.filter(f).length / n) * 100);
    const people = L.filter((a) => a.human);
    const g = (x) => people.filter((a) => a.gender === x).length;
    const kinds = new Map();
    for (const a of L) if (a.kindLabel && !a.human) kinds.set(a.kindLabel, (kinds.get(a.kindLabel) || 0) + 1);
    return {
      words: L.reduce((s, a) => s + (a.words || 0), 0),
      refs: L.reduce((s, a) => s + (a.refs || 0), 0),
      avgScore: L.length ? Math.round(L.reduce((s, a) => s + (a.score || 0), 0) / L.length) : 0,
      share: { refs: pct((a) => a.refs > 0), infobox: pct((a) => a.infobox), images: pct((a) => a.images > 0), categories: pct((a) => a.categories > 0), wikidata: pct((a) => a.wikidata), clean: pct((a) => !a.tags.length) },
      people: { all: people.length, female: g('female'), male: g('male'), other: g('other'), unknown: g('unknown') },
      kinds: [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 12),
      places: L.filter((a) => a.coords).map((a) => ({ title: a.title, lat: a.coords[0], lon: a.coords[1] })),
    };
  }

  // A wiki's address → its database name (bn.wikipedia.org → bnwiki), for the counting rule.
  const dbOf = (host) => { const [l, p] = host.split('.'); return l.replace(/-/g, '_') + (p === 'wikipedia' ? 'wiki' : p); };

  async function make(box, list, say) {
    const W = window.zuryWikitext;
    // Articles may be on several wikis (a Dashboard course): each wiki is read on its own.
    for (const p of list.pages) p.host = p.host || list.host;
    const hosts = [...new Set(list.pages.map((p) => p.host).filter(Boolean))];
    const pages = new Map(); const known = new Map(); const fresh = new Map(); const wd = new Map();
    const total = list.pages.length;
    let done = 0;
    say(0, total);
    for (const host of hosts) {
      const wiki = dbOf(host);
      const lang = host.split('.')[0];
      const titles = [...new Set(list.pages.filter((p) => p.host === host).map((p) => p.title))];
      const got = await pagesOf(host, titles);
      for (const [t, pg] of got) pages.set(host + '|' + t, pg);
      const found = [...got.values()].filter(Boolean);
      const had = await getMany('rev', found.map((p) => wiki + ':' + p.rev));
      for (const [k, v] of had) known.set(k, v);
      const need = [...new Set(found.filter((p) => !had.has(wiki + ':' + p.rev)).map((p) => p.rev))];
      done += titles.length - need.length;
      say(done, total);
      const [f, w] = await Promise.all([
        readRevs(host, wiki, need, (n) => { done += n; say(done, total); }),
        wikidataOf([...new Set(found.map((p) => p.qid).filter(Boolean))], lang).catch(() => new Map()),
      ]);
      for (const [k, v] of f) fresh.set(k, v);
      for (const [k, v] of w) wd.set(k, v);
    }
    // Pageviews, when asked.
    const views = new Map();
    if (list.views) for (const host of hosts) { const v = await viewsOf(host, list.pages.filter((p) => p.host === host).map((p) => p.title)); for (const [t, n] of v) views.set(host + '|' + t, n); }
    // Revisions read before are marked as still in use.
    putMany('rev', [...known].map(([k, v]) => [k, { ...v, at: Date.now() }]));
    const rows = list.pages.map((p) => {
      const host = p.host || '';
      const wiki = host ? dbOf(host) : '';
      const [langCode, project] = host.split('.');
      const pg = pages.get(host + '|' + p.title);
      const a = pg ? (fresh.get(wiki + ':' + pg.rev) || known.get(wiki + ':' + pg.rev)) : null;
      const row = { title: p.title, user: p.user || '', added: p.added || '', status: p.status || null, url: `https://${host}/wiki/${encodeURIComponent(((pg && pg.title) || p.title).replace(/ /g, '_'))}` };
      if (!a) return { ...row, gone: true };
      const x = { ...row, ...a, title: p.title, wikidata: pg.qid, ...(pg.qid ? (wd.get(pg.qid) || {}) : {}) };
      x.score = W.score(x); x.hints = W.hints(x);
      if (list.views) x.views = views.get(host + '|' + p.title);
      x.copyvio = `https://copyvios.toolforge.org/?lang=${encodeURIComponent(langCode)}&project=${encodeURIComponent(project)}&title=${encodeURIComponent(p.title)}`;
      return x;
    });
    const people = new Map();
    for (const r of rows) {
      if (!r.user) continue;
      const x = people.get(r.user) || { user: r.user, articles: 0, approved: 0, pending: 0, rejected: 0, words: 0, refs: 0 };
      x.articles += 1; x.words += r.words || 0; x.refs += r.refs || 0;
      x[r.status || 'pending'] += r.words || 0;
      people.set(r.user, x);
    }
    const hasStatus = rows.some((r) => r.status);
    const days = new Map();
    for (const r of rows) { if (!r.added) continue; const d = String(r.added).slice(0, 10); const x = days.get(d) || { day: d, n: 0, words: 0 }; x.n += 1; x.words += r.words || 0; days.set(d, x); }
    return {
      at: Date.now(), rows,
      people: [...people.values()].sort((a, b) => (hasStatus ? b.approved - a.approved : 0) || b.words - a.words),
      hasUser: people.size > 0,
      days: [...days.values()].sort((a, b) => a.day.localeCompare(b.day)),
      summary: { ...summarise(rows.filter((r) => !r.gone)), views: list.views ? rows.reduce((s, r) => s + (r.views || 0), 0) : null },
      name: list.name || '',
      gone: rows.filter((r) => r.gone).length,
      status: hasStatus ? { approved: rows.filter((r) => r.status === 'approved').length, pending: rows.filter((r) => r.status === 'pending').length, rejected: rows.filter((r) => r.status === 'rejected').length } : null,
    };
  }

  // The page's words in its language (put there by the server), read when needed.
  function strings() {
    try { return JSON.parse((document.querySelector('[data-track-t]') || {}).textContent || '{}'); } catch { return {}; }
  }

  // --- drawing (the same parts and look as the event page) --------------------------------
  function draw(box, R) {
    const T = strings();
    const nf = new Intl.NumberFormat(window.zuryLocale || document.documentElement.lang || undefined);
    const n = (v) => nf.format(Number(v) || 0);
    const t = (s) => T[s] || s;
    const e = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const S = R.summary;
    const chart = (spec) => `<div class="position-relative" data-chart="${e(JSON.stringify(spec))}" role="img" style="min-height: ${spec.height || 240}px"></div>`;
    const card = (icon, title, body, extra = '') => `<div class="card mb-3"><div class="card-header"><h3 class="card-title"><i class="ti ti-${icon} me-2"></i>${title}</h3>${extra}</div>${body}</div>`;
    const sortTh = (label, cls = '', title = '') => `<th class="${cls}"><button type="button" class="z-sort-th" data-sort-col${title ? ` title="${e(title)}"` : ''}>${label}<i class="ti ti-selector"></i></button></th>`;
    const statusOf = { approved: ['circle-check', 'green', 'Accepted'], pending: ['clock', 'wait', 'Waiting'], rejected: ['circle-x', 'red', 'Not accepted'] };
    const top = R.people.slice(0, 10);
    const key = R.status ? 'approved' : 'words';

    const figs = [[t('Articles'), R.rows.length, 'file-text'], [t('Words'), S.words, 'abc'], ...(R.hasUser ? [[t('Participants'), R.people.length, 'users']] : []),
      ...(R.status ? [[t('Accepted'), R.status.approved, 'circle-check'], [t('Waiting'), R.status.pending, 'clock'], [t('Not accepted'), R.status.rejected, 'circle-x']] : []),
      [t('References'), S.refs, 'quote'], [t('Quality'), S.avgScore, 'gauge'], ...(S.views != null ? [[t('Pageviews'), S.views, 'eye']] : []), ...(R.gone ? [[t('Not found'), R.gone, 'file-off']] : [])];
    const overview = `<div class="z-ss-figs mb-3">${figs.map(([l, v, i]) => `<div class="card card-sm"><div class="card-body"><i class="ti ti-${i}"></i><b>${n(v)}</b><span>${e(l)}</span></div></div>`).join('')}</div>
      <div class="row g-3 mb-3">
        ${R.days.length > 1 ? `<div class="col-lg-8"><div class="card h-100"><div class="card-header"><h3 class="card-title"><i class="ti ti-chart-area-line me-2"></i>${e(t('Each day'))}</h3></div><div class="card-body">${chart({ type: 'area', height: 260, legend: true, dualAxis: true, labels: R.days.map((d) => d.day), series: [{ name: t('Articles'), data: R.days.map((d) => d.n) }, { name: t('Words'), data: R.days.map((d) => d.words) }] })}</div></div></div>` : ''}
        ${R.status ? `<div class="col-lg"><div class="card h-100"><div class="card-header"><h3 class="card-title"><i class="ti ti-gavel me-2"></i>${e(t('Review'))}</h3></div><div class="card-body">${chart({ type: 'donut', height: 230, legend: true, totalLabel: t('Articles'), labels: [t('Accepted'), t('Waiting'), t('Not accepted')], series: [R.status.approved, R.status.pending, R.status.rejected], colors: ['var(--z-green)', 'var(--z-wait)', 'var(--z-red)'] })}</div></div></div>` : ''}
      </div>
      ${top.length ? card('trophy', e(t('Results')), `<ol class="list-group list-group-flush z-tk-top">${top.map((p, i) => `<li class="list-group-item d-flex align-items-center gap-2"><span class="z-tk-rank${i < 3 ? ' is-' + (i + 1) : ''}">${n(i + 1)}</span><span class="me-auto text-truncate">${e(p.user)}</span><span class="small text-secondary"><i class="ti ti-file-text me-1"></i>${n(p.articles)}</span><b class="z-wt-n">${n(p[key])}</b></li>`).join('')}</ol>`, `<a class="ms-auto small" href="#results" data-pane-link="results">${e(t('All'))} <i class="ti ti-chevron-right"></i></a>`) : ''}`;

    const rowHtml = (r) => {
      const st = statusOf[r.status];
      return `<tr data-filter-text="${e((r.title + ' ' + (r.user || '')).toLowerCase())}">
        <td><a href="${e(r.url)}" target="_blank" rel="noopener">${e(r.title)}</a>${r.gone ? ` <span class="badge bg-secondary-lt">${e(t('Not found'))}</span>` : ''}${r.human ? ` <i class="ti ti-${r.gender === 'female' ? 'woman' : r.gender === 'male' ? 'man' : 'user'} text-secondary" title="${e(t(r.gender === 'female' ? 'Woman' : r.gender === 'male' ? 'Man' : 'Person'))}"></i>` : ''}</td>
        ${R.hasUser ? `<td class="small">${e(r.user)}</td>` : ''}
        ${R.status ? `<td data-v="${e(r.status)}">${st ? `<span class="z-wt-st" style="--c: var(--z-${st[1]})"><i class="ti ti-${st[0]}"></i><span>${e(t(st[2]))}</span></span>` : ''}</td>` : ''}
        <td class="text-end z-wt-n" data-v="${r.words || 0}">${n(r.words)}</td>
        <td class="text-end z-wt-n" data-v="${r.refs || 0}">${n(r.refs)}</td>
        <td class="text-end z-wt-n small text-secondary" data-v="${r.bytes || 0}">${r.bytes ? n(Math.round(r.bytes / 1024)) + ' KB' : ''}</td>
        <td data-v="${r.score || 0}">${r.gone ? '' : `<span class="z-wt-q" style="--q: ${r.score}%" title="${n(r.score)}/100"><i></i></span><span class="z-wt-hints">${(r.hints || []).map(([icon, label]) => `<i class="ti ${icon}" title="${e(t(label))}" aria-label="${e(t(label))}"></i>`).join('')}</span>`}</td>
        ${S.views != null ? `<td class="text-end z-wt-n" data-v="${r.views || 0}">${r.views == null ? '' : n(r.views)}</td>` : ''}<td class="d-none" data-csv-only>${e(r.url)}</td>
        <td class="text-end">${r.gone ? '' : `<a class="btn btn-sm btn-icon btn-ghost-secondary" href="${e(r.copyvio)}" target="_blank" rel="noopener" title="${e(t('Check for copying (Earwig)'))}" aria-label="${e(t('Check for copying (Earwig)'))}"><i class="ti ti-copy-check"></i></a>`}</td></tr>`;
    };
    const name = (document.querySelector('.z-evhead-title') || {}).textContent || 'articles';
    const entries = card('files', `${e(t('Submissions'))} <span class="badge bg-secondary-lt ms-2">${n(R.rows.length)}</span>`,
      `<div class="p-2 border-bottom"><input class="form-control form-control-sm" type="search" data-filter-rows="#wt-rows" placeholder="${e(t('Search'))}" aria-label="${e(t('Search'))}"></div>
      <div class="table-responsive"><table class="table table-sm table-vcenter card-table z-wt-table" id="wt-rows" data-sortable><thead><tr>
        ${sortTh(e(t('Article')))}${R.hasUser ? sortTh(e(t('Participant'))) : ''}${R.status ? sortTh(e(t('Status'))) : ''}${sortTh(e(t('Words')), 'text-end')}${sortTh('<i class="ti ti-quote"></i>', 'text-end', t('References'))}${sortTh('<i class="ti ti-ruler-2"></i>', 'text-end', t('Size'))}${sortTh(e(t('Quality')))}${S.views != null ? sortTh('<i class="ti ti-eye"></i>', 'text-end', t('Pageviews')) : ''}<th class="d-none" data-csv-only>URL</th><th></th>
      </tr></thead><tbody>${R.rows.map(rowHtml).join('')}</tbody></table></div>`,
      `<div class="card-actions d-flex gap-2"><button type="button" class="btn btn-sm" data-table-copy="#wt-rows"><i class="ti ti-copy me-1"></i>${e(t('Copy'))}</button><button type="button" class="btn btn-sm" data-table-csv="#wt-rows" data-name="${e(name.trim().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-'))}.csv"><i class="ti ti-download me-1"></i>CSV</button></div>`);

    const results = card('trophy', e(t('Results')), `<div class="table-responsive"><table class="table table-sm table-vcenter card-table" data-sortable><thead><tr><th>#</th>${sortTh(e(t('Participant')))}${sortTh(e(t('Articles')), 'text-end')}
      ${R.status ? sortTh('<i class="ti ti-circle-check" style="color: var(--z-green)"></i>', 'text-end', t('Accepted words')) + sortTh('<i class="ti ti-clock" style="color: var(--z-wait)"></i>', 'text-end', t('Waiting')) + sortTh('<i class="ti ti-circle-x" style="color: var(--z-red)"></i>', 'text-end', t('Not accepted')) : ''}
      ${sortTh(e(t('Words')), 'text-end')}${sortTh('<i class="ti ti-quote"></i>', 'text-end', t('References'))}</tr></thead>
      <tbody>${R.people.map((p, i) => `<tr><td class="text-secondary">${n(i + 1)}</td><td>${e(p.user)}</td><td class="text-end z-wt-n" data-v="${p.articles}">${n(p.articles)}</td>${R.status ? `<td class="text-end z-wt-n fw-semibold" data-v="${p.approved}">${n(p.approved)}</td><td class="text-end z-wt-n" data-v="${p.pending}">${n(p.pending)}</td><td class="text-end z-wt-n" data-v="${p.rejected}">${n(p.rejected)}</td>` : ''}<td class="text-end z-wt-n" data-v="${p.words}">${n(p.words)}</td><td class="text-end z-wt-n" data-v="${p.refs}">${n(p.refs)}</td></tr>`).join('')}</tbody></table></div>`);

    const share = [['quote', 'References', S.share.refs], ['layout-sidebar-right', 'Infobox', S.share.infobox], ['photo', 'Picture', S.share.images], ['folder', 'Category', S.share.categories], ['database', 'Wikidata', S.share.wikidata], ['sparkles', 'No cleanup tags', S.share.clean]];
    const kTop = S.kinds.length ? S.kinds[0][1] : 1;
    const quality = `<div class="card-body"><div class="z-wt-share mb-4">${share.map(([icon, label, v]) => `<div><div class="d-flex align-items-center gap-2 small"><i class="ti ti-${icon} text-secondary"></i><span class="me-auto">${e(t(label))}</span><b>${n(v)}%</b></div><div class="progress progress-sm mt-1"><div class="progress-bar" style="width: ${v}%"></div></div></div>`).join('')}</div>
      <div class="row g-4">
        ${S.people.all ? `<div class="col-md-5"><div class="z-set-head mb-2"><i class="ti ti-gender-bigender me-1"></i>${e(t('Biographies'))} · ${n(S.people.all)}</div>${chart({ type: 'donut', height: 220, legend: true, totalLabel: t('Biographies'), labels: [t('Women'), t('Men'), t('Other'), t('Not given')], series: [S.people.female, S.people.male, S.people.other, S.people.unknown], colors: ['var(--z-brand)', 'var(--z-green)', 'var(--z-wait)', 'var(--z-border)'] })}</div>` : ''}
        ${S.kinds.length ? `<div class="col-md"><div class="z-set-head mb-2"><i class="ti ti-category me-1"></i>${e(t('What they are about'))}</div>${S.kinds.map(([label, k]) => `<div class="z-wt-kind"><span>${e(label)}</span><i style="width: ${Math.max(4, Math.round((k / kTop) * 100))}%"></i><b>${n(k)}</b></div>`).join('')}</div>` : ''}
      </div></div>`;
    let places = '';
    if (S.places.length) {
      const P = S.places; const la = P.map((p) => p.lat); const lo = P.map((p) => p.lon); const pad = 2;
      const x0 = Math.min(...lo) - pad; const x1 = Math.max(...lo) + pad; const y0 = Math.min(...la) - pad; const y1 = Math.max(...la) + pad;
      const Wd = 600; const H = Math.max(200, Math.min(420, Math.round((Wd * (y1 - y0)) / Math.max(1, x1 - x0))));
      let grid = '';
      for (let i = 1; i < 6; i += 1) grid += `<line x1="${(i * Wd) / 6}" x2="${(i * Wd) / 6}" y1="0" y2="${H}" stroke="var(--z-border)" stroke-dasharray="3 5"/><line y1="${(i * H) / 6}" y2="${(i * H) / 6}" x1="0" x2="${Wd}" stroke="var(--z-border)" stroke-dasharray="3 5"/>`;
      const dots = P.map((p) => `<a href="https://www.openstreetmap.org/?mlat=${p.lat}&mlon=${p.lon}#map=10/${p.lat}/${p.lon}" target="_blank" rel="noopener"><circle cx="${(((p.lon - x0) / (x1 - x0)) * Wd).toFixed(1)}" cy="${(((y1 - p.lat) / (y1 - y0)) * H).toFixed(1)}" r="6" fill="var(--z-brand)" fill-opacity=".75" stroke="#fff" stroke-width="2"><title>${e(p.title)}</title></circle></a>`).join('');
      places = card('map-pin', e(t('Places')), `<div class="card-body"><svg class="z-wt-map" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="${e(t('Places'))}"><rect width="${Wd}" height="${H}" rx="10" fill="var(--z-hover)"/>${grid}${dots}</svg>
        <div class="small text-secondary mt-2"><i class="ti ti-map-pin me-1"></i>${n(P.length)} · ${P.slice(0, 12).map((p) => e(p.title)).join(' · ')}${P.length > 12 ? ' …' : ''}</div></div>`);
    }
    const rejected = R.status && R.status.rejected ? card('circle-x', `${e(t('Not accepted'))} <span class="badge bg-secondary-lt ms-2">${n(R.status.rejected)}</span>`,
      `<ol class="list-group list-group-flush list-group-numbered">${R.rows.filter((r) => r.status === 'rejected').map((r) => `<li class="list-group-item d-flex gap-2"><a class="me-auto" href="${e(r.url)}" target="_blank" rel="noopener">${e(r.title)}</a><span class="small text-secondary">${e(r.user)}</span></li>`).join('')}</ol>`) : '';

    // Which part is showing stays as it is when the numbers are drawn again.
    const showing = (box.querySelector('[data-pane]:not([hidden])') || {}).dataset;
    const fromHash = location.hash.slice(1);
    const cur = ['overview', 'entries', 'results', 'statistics'].includes(fromHash) ? fromHash : (showing && showing.pane) || 'overview';
    const when = new Date(R.at).toLocaleString(window.zuryLocale || undefined, { dateStyle: 'medium', timeStyle: 'short' });
    const bar = `<div class="d-flex align-items-center gap-2 small text-secondary mb-2" data-track-bar><i class="ti ti-device-laptop" title="${e(t('Kept on this device'))}"></i><span>${e(when)}</span><span data-track-state></span><button type="button" class="btn btn-sm btn-ghost-secondary btn-icon ms-auto" data-track-refresh title="${e(t('Refresh'))}" aria-label="${e(t('Refresh'))}"><i class="ti ti-refresh"></i></button></div>`;
    // A count on the tracking page has its own title and tabs (an event page has them in its header).
    const panes = ['overview', 'entries', ...(R.hasUser ? ['results'] : []), 'statistics'];
    const head = box.dataset.trackWords != null ? `<div class="d-flex flex-wrap align-items-center gap-2 mb-3"><h2 class="h3 m-0 me-auto text-truncate">${e(R.name)}</h2><nav class="z-seg">${panes.map((k) => `<a href="#${k}" data-pane-link="${k}">${e(t({ overview: 'Overview', entries: 'Articles', results: 'Results', statistics: 'Statistics' }[k]))}</a>`).join('')}</nav></div>` : '';
    box.innerHTML = head + bar + ['overview', 'entries', 'results', 'statistics'].map((k) => `<div data-pane="${k}"${k === cur ? '' : ' hidden'}>${{ overview, entries, results, statistics: card('gauge', e(t('Quality')), quality) + places + rejected }[k]}</div>`).join('');
    if (!['overview', 'entries', 'results', 'statistics'].includes(cur)) box.querySelector('[data-pane="overview"]').hidden = false;
    // The header's tab for the part showing (as if clicked: the tabs and the address agree).
    const tab = document.querySelector(`${head ? '[data-track-words] .z-seg' : '.z-evhead-tabs'} [data-pane-link="${['overview', 'entries', 'results', 'statistics'].includes(cur) ? cur : 'overview'}"]`);
    if (tab) tab.click();
    if (window.zuryCharts) window.zuryCharts(box);
    else if (!document.querySelector('script[src^="/js/charts.js"]')) { const s = document.createElement('script'); s.src = '/js/charts.js'; document.body.append(s); }
  }

  // --- the page ----------------------------------------------------------------------------
  async function start(box, again) {
    const T = strings();
    const nf = new Intl.NumberFormat(window.zuryLocale || undefined);
    const state = (text) => box.querySelectorAll('[data-track-state]').forEach((s) => { s.textContent = text; });
    const spin = (on) => { const b = box.querySelector('[data-track-refresh]'); if (b) { b.disabled = on; b.querySelector('i').className = on ? 'spinner-border spinner-border-sm' : 'ti ti-refresh'; } };
    const key = box.dataset.trackKey;
    if (!again) {
      const last = (await getMany('res', [key])).get(key);
      if (last) draw(box, last);
    }
    spin(true);
    try {
      let list;
      if (box.dataset.trackWords != null) {
        const q = box.zQuery;
        list = await wordList(q, T);
        const first = String(q.titles || '').trim().split(/\r?\n/);
        list.name = q.source === 'category' ? q.category : q.source === 'user' ? q.user : first[0] + (first.length > 1 ? ' …' : '');
      } else if (box.dataset.trackDash) {
        // A Dashboard course is read straight from the Dashboard: its articles and who wrote them.
        const get = (part) => fetch(`${box.dataset.trackDash}/${part}.json`, { credentials: 'omit' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(T['Could not read it.']))));
        const [a, u] = await Promise.all([get('articles'), get('users').catch(() => ({ course: { users: [] } }))]);
        const names = new Map(((u.course || {}).users || []).map((x) => [x.id, x.username]));
        const pages = [];
        for (const x of ((a.course || {}).articles || [])) {
          if (x.deleted || x.namespace !== 0 || /wikidata|commons|species/.test(x.project || '')) continue;
          let host = ''; try { host = new URL(x.url).host; } catch { continue; }
          pages.push({ title: x.title, host, user: (x.user_ids || []).map((id) => names.get(id)).filter(Boolean)[0] || '' });
        }
        list = { pages };
      } else {
        const r = await fetch(box.dataset.track, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
        list = await r.json();
        if (!r.ok || list.error) throw new Error(list.error || T['Could not read it.']);
      }
      const R = await make(box, list, (d, all) => state(`${T['Counting on this device'] || ''} ${nf.format(d)}/${nf.format(all)}`));
      await putMany('res', [[key, R]]);
      if (document.body.contains(box)) draw(box, R);
      const q = box.zQuery;
      if (q) remember({ kind: q.source, label: R.name, q: { ...q, titles: String(q.titles || '').slice(0, 20000) }, words: R.summary.words });
      else remember({ kind: (key || '').split(':')[0], label: ((document.querySelector('.z-evhead-title') || {}).textContent || '').trim(), href: location.pathname, words: R.summary.words });
    } catch (err) {
      state(err.message || T['Could not read it.']);
      box.querySelector('[data-track-wait] .spinner-border')?.remove();
    }
    spin(false);
    prune();
  }

  // The tracking tool's form: an event opens its page (the server only points there); a count is
  // made here, below the form. The count's question goes in the address (not titles: too long).
  function count(q) {
    const box = document.querySelector('[data-track-words]');
    box.hidden = false;
    box.zQuery = q;
    box.dataset.trackKey = 'w:' + JSON.stringify(q);
    box.innerHTML = '<div class="card" data-track-wait><div class="card-body text-secondary"><span class="spinner-border spinner-border-sm me-2"></span><span data-track-state></span></div></div>';
    if (q.source !== 'titles') { const u = new URL(location.href); u.search = new URLSearchParams(Object.entries(q).filter(([, v]) => v)).toString(); u.hash = ''; history.replaceState(history.state, '', u); }
    start(box, false);
  }
  function setUp() {
    const form = document.querySelector('[data-track-form]');
    if (!form || form.dataset.ready) return;
    form.dataset.ready = '1';
    const src = () => form.elements.source.value;
    const read = () => ({ source: src(), wiki: form.elements.wiki.value.trim(), titles: src() === 'titles' ? form.elements.titles.value : '', category: src() === 'category' ? form.elements.category.value.trim() : '', user: src() === 'user' ? form.elements.user.value.trim() : '', from: src() === 'user' ? form.elements.from.value : '', to: src() === 'user' ? form.elements.to.value : '', views: form.elements.views.checked ? '1' : '' });
    const fill = (q) => { Object.entries(q).forEach(([k, v]) => { const el = form.elements[k]; if (!el) return; if (el.type === 'checkbox') el.checked = Boolean(v); else el.value = v || ''; }); };
    form.addEventListener('submit', (e) => {
      if (!['titles', 'category', 'user'].includes(src())) return; // an event: the server points to its page
      e.preventDefault();
      count(read());
    });
    // A count named in the address runs at once (a shared link, a reload).
    const p = new URLSearchParams(location.search);
    if (['category', 'user'].includes(p.get('source'))) { const q = { source: p.get('source'), wiki: p.get('wiki') || '', titles: '', category: p.get('category') || '', user: p.get('user') || '', from: p.get('from') || '', to: p.get('to') || '', views: p.get('views') || '' }; fill(q); count(q); }
    form.zFill = fill;
  }

  // --- CampWiz: the campaign's name and dates (through Zury), its files from Commons ---------
  // Every entry is a file in the campaign's Commons category: files, uploaders, top uploaders
  // (the first 5,000 files). Kept here; read again after 30 minutes or on Refresh.
  async function campwiz(el) {
    const id = el.dataset.trackCw; const cat = el.dataset.cwCat;
    const key = 'cw:' + id + '|' + cat;
    const nf = new Intl.NumberFormat(window.zuryLocale || document.documentElement.lang || undefined);
    const T = strings();
    const say = (s) => { const x = el.querySelector('[data-cw-state]'); if (x) x.textContent = s; };
    const show = (D) => {
      const card = el.closest('.z-tracked');
      if (D.info && D.info.name) {
        [card && card.querySelector('[data-cw-name]'), document.querySelector('.z-evhead-title[data-cw-name]')].forEach((x) => { if (x) x.textContent = D.info.name; });
      }
      const dates = el.querySelector('[data-cw-dates]');
      if (dates && D.info && D.info.start) {
        const f = (d) => new Date(d).toLocaleDateString(window.zuryLocale || undefined, { dateStyle: 'medium' });
        dates.querySelector('span').textContent = f(D.info.start) + (D.info.end ? ' – ' + f(D.info.end) : '');
        dates.hidden = false;
      }
      if (D.files != null) {
        const set = (k, v) => { const x = el.querySelector(`[data-cw-n="${k}"]`); if (x) x.textContent = v; };
        set('files', nf.format(D.files));
        set('uploaders', nf.format(D.uploaders) + (D.partial ? '+' : ''));
        const top = el.querySelector('[data-cw-top]');
        if (top && D.top.length) {
          top.querySelector('ol').replaceChildren(...D.top.map((p) => { const li = document.createElement('li'); const s = document.createElement('span'); s.textContent = p.user; const b = document.createElement('b'); b.textContent = nf.format(p.files); li.append(s, b); return li; }));
          top.hidden = false;
        }
      }
      say(D.at ? new Date(D.at).toLocaleString(window.zuryLocale || undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '');
    };
    const last = (await getMany('res', [key])).get(key);
    if (last) show(last);
    if (last && Date.now() - last.at < 1800000) return;
    try {
      const [info, nums] = await Promise.all([
        // The campaign's name and dates, passed along by Zury (CampWiz can't be read from here).
        id ? fetch(id, { credentials: 'same-origin', headers: { Accept: 'application/json' } }).then((r) => (r.ok ? r.json() : null)).then((c) => (c && c.name ? c : null)).catch(() => null) : null,
        cat ? (async () => {
          const ci = await api('commons.wikimedia.org', { action: 'query', prop: 'categoryinfo', titles: 'Category:' + cat });
          const page = ci.query && ci.query.pages && ci.query.pages[0];
          if (!page || page.missing) throw new Error(T['Could not read it.'] || 'Could not read it.');
          const files = (page.categoryinfo && page.categoryinfo.files) || 0;
          const by = new Map(); let seen = 0; let cont = {};
          for (let i = 0; i < 10; i += 1) {
            const d = await api('commons.wikimedia.org', { action: 'query', generator: 'categorymembers', gcmtitle: 'Category:' + cat, gcmtype: 'file', gcmlimit: '500', prop: 'imageinfo', iiprop: 'user', ...cont });
            for (const p of (d.query && d.query.pages) || []) { const u = p.imageinfo && p.imageinfo[0] && p.imageinfo[0].user; if (u) { by.set(u, (by.get(u) || 0) + 1); seen += 1; } }
            say(nf.format(seen) + '/' + nf.format(files));
            if (!d.continue) break;
            cont = d.continue;
          }
          return { files, uploaders: by.size, partial: seen < files, top: [...by].sort((x, y) => y[1] - x[1]).slice(0, 10).map(([user, n]) => ({ user, files: n })) };
        })() : null,
      ]);
      const D = { info, ...(nums || {}), at: Date.now() };
      await putMany('res', [[key, D]]);
      show(D);
    } catch (err) {
      say(err.message || 'Could not read it.');
      const x = el.querySelector('[data-cw-n="files"] .spinner-border'); if (x) x.parentNode.textContent = '–';
    }
  }

  function init() {
    setUp();
    showRecent();
    document.querySelectorAll('[data-track-cw]').forEach((el) => {
      if (el.dataset.ready) return;
      el.dataset.ready = '1';
      campwiz(el);
    });
    document.querySelectorAll('[data-track], [data-track-dash]').forEach((box) => {
      if (box.dataset.ready) return;
      box.dataset.ready = '1';
      start(box, false);
    });
  }
  if (!window.zuryTrack) {
    window.zuryTrack = init;
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-track-refresh]');
      if (b) start(b.closest('[data-track], [data-track-dash], [data-track-words]'), true);
      const r = e.target.closest && e.target.closest('[data-track-recent-run]');
      const form = document.querySelector('[data-track-form]');
      if (r && form) { const x = recent()[Number(r.dataset.trackRecentRun)]; if (x && x.q) { form.zFill(x.q); count(x.q); } }
      const c = e.target.closest && e.target.closest('[data-track-recent-clear]');
      if (c) { try { localStorage.removeItem(RECENT); } catch { /* none */ } showRecent(); }
    });
    document.addEventListener('DOMContentLoaded', init);
    window.addEventListener('load', init);
  }
  init();
}());
