// Copy check, in the browser: everything Earwig's Copyvio Detector (copyvios.toolforge.org) does —
// search the web (search engine, links in the page), compare with one address, a page or one of its
// revisions, every source with its match, and the two texts side by side with what matches marked —
// plus the same wiki's other articles, through the wiki's own search (a few whole sentences, word
// for word). Run only when asked; each result is kept on this device for a week.
(function () {
  if (window.zuryCopy) { window.zuryCopy.setUp(); return; } // pages swapped in place run this again
  const WEEK = 7 * 86400000;
  const KEY = 'zury.copy.';
  const kept = (k) => { try { const v = JSON.parse(localStorage.getItem(KEY + k) || 'null'); return v && Date.now() - v.at < WEEK ? v : null; } catch { return null; } };
  const keep = (k, v) => { try { localStorage.setItem(KEY + k, JSON.stringify({ ...v, at: Date.now() })); } catch { /* full: not kept */ } };
  const zt = (s, v) => (window.zt ? window.zt(s, v) : s);
  // A link as people read it: no scheme or www, letters instead of %-codes.
  const show = (u) => { let x = String(u || '').replace(/^https?:\/\/(www\.)?/, ''); try { x = decodeURI(x); } catch { /* as is */ } return x; };
  const esc = window.zEsc;
  // Earwig's marked text holds only line breaks and its highlight spans: everything else stays text.
  // It is read as HTML (its text comes escaped) and rebuilt from text, <br> and those spans alone.
  function marked(s) {
    const src = new DOMParser().parseFromString(`<div>${String(s || '')}</div>`, 'text/html').body.firstChild;
    const copy = (from, to) => from.childNodes.forEach((n) => {
      if (n.nodeType === 3) to.append(n.textContent);
      else if (n.nodeName === 'BR') to.append(document.createElement('br'));
      else if (n.nodeName === 'SPAN' && /^cv-hl(-in|-out)?$/.test(n.className)) { const sp = document.createElement('span'); sp.className = n.className; copy(n, sp); to.append(sp); }
      else if (n.nodeType === 1) copy(n, to);
    });
    const out = document.createElement('div');
    if (src) copy(src, out);
    return out.innerHTML;
  }

  // bnwiki → { host: bn.wikipedia.org, lang: bn, project: wikipedia }
  const PROJ = ['wiktionary', 'wikibooks', 'wikinews', 'wikiquote', 'wikisource', 'wikiversity', 'wikivoyage'];
  function site(db) {
    db = String(db || 'bnwiki');
    const p = PROJ.find((x) => db.endsWith(x));
    const lang = (p ? db.slice(0, -p.length) : db.replace(/wiki$/, '')).replace(/_/g, '-');
    const project = p || 'wikipedia';
    return { lang, project, host: `${lang}.${project}.org` };
  }
  async function api(host, params) {
    const u = new URL(`https://${host}/w/api.php`);
    u.search = new URLSearchParams({ format: 'json', formatversion: '2', origin: '*', ...params }).toString();
    const r = await fetch(u, { credentials: 'omit' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  // --- Earwig ---------------------------------------------------------------------------------
  // q: { db, title | oldid, mode: search | compare, url, engine, links, fresh }
  const pageOf = (q) => (q.oldid ? { oldid: q.oldid } : { title: q.title });
  async function earwig(params, k, fresh) {
    const hit = !fresh && kept(k);
    if (hit) return hit;
    const u = new URL('https://copyvios.toolforge.org/api.json');
    u.search = new URLSearchParams({ version: '1', ...params, ...(fresh ? { nocache: '1' } : {}) }).toString();
    const j = await fetch(u, { credentials: 'omit' }).then((r) => r.json());
    if (!j || j.status !== 'ok') throw new Error((j && j.error && j.error.info) || zt('Could not check.'));
    keep(k, j);
    return { ...j, at: Date.now() };
  }
  function search(q) {
    const s = site(q.db);
    const p = { action: 'search', project: s.project, lang: s.lang, ...pageOf(q), use_engine: q.engine === false ? '0' : '1', use_links: q.links === false ? '0' : '1', noskip: q.noskip ? '1' : '0' };
    return earwig(p, `s:${q.db}:${q.oldid || q.title}:${p.use_engine}${p.use_links}${p.noskip}`, q.fresh);
  }
  function compare(q, url) {
    const s = site(q.db);
    return earwig({ action: 'compare', project: s.project, lang: s.lang, ...pageOf(q), url, detail: 'true' }, `c:${q.db}:${q.oldid || q.title}:${url}`, q.fresh);
  }
  const reportUrl = (q, url) => {
    const s = site(q.db);
    const p = new URLSearchParams({ lang: s.lang, project: s.project, ...pageOf(q), ...(url ? { action: 'compare', url } : { action: 'search', use_engine: q.engine === false ? '0' : '1', use_links: q.links === false ? '0' : '1' }) });
    return 'https://copyvios.toolforge.org/?' + p;
  };

  // --- the same wiki's other articles ---------------------------------------------------------
  // Sentences long enough to be telling, spread over the text.
  function sentences(text) {
    const all = String(text || '').replace(/\[\d+\]/g, '').split(/(?<=[।.!?])\s+/).map((x) => x.trim()).filter((x) => x.length >= 40 && x.length <= 400);
    if (all.length <= 5) return all;
    return [0, 1, 2, 3, 4].map((i) => all[Math.floor((i * (all.length - 1)) / 4)]);
  }
  async function wiki(db, text, own, fresh) {
    const s = site(db);
    const picks = sentences(text);
    const k = `k:${db}:${own || ''}:${picks.map((p) => p.slice(0, 20)).join('|')}`;
    const hit = !fresh && kept(k);
    if (hit) return hit;
    const found = new Map();
    await Promise.all(picks.map(async (p) => {
      // The sentence's first and last seven words, each searched word for word: a sentence copied
      // with its start or its end changed is still found. A page counts once per sentence.
      const all = p.replace(/["“”।.!?,;:()]/g, ' ').split(/\s+/).filter(Boolean);
      const parts = all.length <= 9 ? [all] : [all.slice(0, 7), all.slice(-7)];
      const hits = new Set();
      await Promise.all(parts.map(async (w) => {
        const d = await api(s.host, { action: 'query', list: 'search', srsearch: `"${w.join(' ')}"`, srnamespace: '0', srlimit: '5', srprop: '' }).catch(() => null);
        for (const r of ((d && d.query && d.query.search) || [])) if (!(own && r.title.replace(/_/g, ' ') === own.replace(/_/g, ' '))) hits.add(r.title);
      }));
      hits.forEach((t) => found.set(t, (found.get(t) || 0) + 1));
    }));
    const out = { checked: picks.length, host: s.host, pages: [...found].sort((a, b) => b[1] - a[1]).map(([title, n]) => ({ title, n })) };
    keep(k, out);
    return out;
  }
  // The article's text (a revision's too), from the wiki.
  async function textOf(q) {
    const host = site(q.db).host;
    if (q.oldid) {
      const d = await api(host, { action: 'parse', oldid: q.oldid, prop: 'text|displaytitle', disablelimitreport: '1' });
      const div = document.createElement('div'); div.innerHTML = (d.parse && d.parse.text) || '';
      div.querySelectorAll('table, .reflist, .references, style, .navbox').forEach((x) => x.remove());
      return { title: (d.parse && d.parse.title) || '', text: [...div.querySelectorAll('p')].map((p) => p.textContent).join('\n') };
    }
    const d = await api(host, { action: 'query', prop: 'extracts', explaintext: '1', titles: q.title, redirects: '1' });
    const p = d.query && d.query.pages && d.query.pages[0];
    if (!p || p.missing) throw new Error(zt('Could not check.'));
    return { title: p.title, text: p.extract || '' };
  }


  // --- drawing ----------------------------------------------------------------------------------
  // One card: the verdict up top (a ring with the best match), then every web source with a bar
  // for its match and a side-by-side view, then the same wiki's other articles.
  const tone = (lvl) => (lvl === 'suspected' ? 'red' : lvl === 'possible' ? 'yellow' : 'green');
  const verdict = (lvl) => zt(lvl === 'suspected' ? 'Likely copied' : lvl === 'possible' ? 'Possibly copied' : 'Probably fine');
  const pct = (c) => Math.round((c || 0) * 100);
  const hostOf = (u) => show(u).split('/')[0];
  const toolUrl = (q) => '/tools/copy?' + new URLSearchParams({ wiki: q.db, ...(q.oldid ? { title: q.oldid } : { title: q.title }), ...(q.mode === 'compare' ? { mode: 'compare', url: q.url } : {}) });
  const spinner = '<span class="spinner-border spinner-border-sm"></span>';
  const ring = (p, t) => `<span class="z-cv-ring is-${t}" style="--p:${p}"><b>${p}<small>%</small></b></span>`;
  const bar = (p, t) => `<span class="z-cv-bar is-${t}" title="${p}%"><i style="width:${Math.max(2, p)}%"></i></span>`;
  // The worst of the two parts decides the card's colour.
  function overall(W, K) {
    const w = W && !W.error && W.best && W.best.url ? W.best : null;
    const kTone = K && !K.error && K.pages.length && K.pages[0].n > 1 ? 'red' : 'green';
    const wTone = w ? tone(w.violation) : 'green';
    const rank = { green: 0, yellow: 1, red: 2 };
    return rank[kTone] > rank[wTone] ? kTone : wTone;
  }
  function headHtml(q, W, K, busy, inline) {
    const w = W && !W.error && W.best && W.best.url ? W.best : null;
    const t = overall(W, K);
    const lvl = t === 'red' ? 'suspected' : t === 'yellow' ? 'possible' : 'none';
    const m = (W && W.meta) || {};
    const n = W && W.sources ? W.sources.filter((x) => x.url).length : 0;
    const chips = [
      n ? `<span><i class="ti ti-world"></i>${esc(zt('{n} sources', { n }))}</span>` : '',
      m.cached ? `<span title="${esc(m.cache_time || '')}"><i class="ti ti-history"></i>${esc(zt('From Earwig’s store'))}</span>` : '',
      m.time ? `<span><i class="ti ti-clock"></i>${m.time.toFixed(1)}s</span>` : '',
      W && W.at ? `<span title="${esc(new Date(W.at).toLocaleString())}"><i class="ti ti-device-laptop"></i>${esc(zt('Kept on this device'))}</span>` : '',
    ].join('');
    const title = q.oldid ? `${zt('Revision')} ${q.oldid}` : (W && W.page && W.page.title) || q.title || zt('Pasted text');
    return `<div class="z-cv-head is-${busy ? 'muted' : t}">
      ${busy ? `<span class="z-cv-ring is-muted">${spinner}</span>` : ring(w ? pct(w.confidence) : 0, t)}
      <div class="z-cv-sum">
        <div class="z-cv-verdict">${busy ? esc(zt('Checking for copying…')) : esc(verdict(lvl))}</div>
        <div class="z-cv-what text-truncate">${w ? `<a href="${esc(w.url)}" target="_blank" rel="noopener">${esc(show(w.url))}</a>` : esc(title)}</div>
        ${chips ? `<div class="z-cv-chips">${chips}</div>` : ''}
      </div>
      <div class="z-cv-acts">
        ${inline ? `<a class="btn btn-sm btn-ghost-secondary btn-icon" href="${esc(toolUrl(q))}" title="${esc(zt('Open in the copy tool'))}" aria-label="${esc(zt('Open in the copy tool'))}"><i class="ti ti-arrows-maximize"></i></a>` : ''}
        ${!inline && (q.title || q.oldid) ? `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy="${esc(location.origin + toolUrl(q))}" title="${esc(zt('Copy the link'))}" aria-label="${esc(zt('Copy the link'))}"><i class="ti ti-link"></i></button>` : ''}
        ${q.title || q.oldid ? `<a class="btn btn-sm btn-ghost-secondary btn-icon" href="${esc(reportUrl(q, q.mode === 'compare' ? q.url : ''))}" target="_blank" rel="noopener" title="Earwig" aria-label="Earwig"><i class="ti ti-report-search"></i></a>` : ''}
        ${busy ? '' : `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy-again title="${esc(zt('Check again instead of using a kept result'))}" aria-label="${esc(zt('Check again instead of using a kept result'))}"><i class="ti ti-refresh"></i></button>`}
      </div>
    </div>`;
  }
  function webHtml(q, W, full) {
    const head = `<div class="z-cv-sec-h"><i class="ti ti-world-search"></i>${esc(zt(q.mode === 'compare' ? 'Compared' : 'On the web'))}`;
    if (!W) return `<div class="z-cv-sec">${head}${spinner}</div></div>`;
    if (W.error) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty text-danger"><i class="ti ti-alert-circle me-1"></i>${esc(W.error)}</div></div>`;
    const list = (W.sources || []).filter((x) => x.url);
    let h = `<div class="z-cv-sec">${head}${list.length ? `<b class="ms-1">${list.length}</b>` : ''}</div>`;
    if (!list.length && q.mode !== 'compare') h += `<div class="z-cv-empty"><i class="ti ti-circle-check me-1"></i>${esc(zt('Nothing found'))}</div>`;
    if (list.length && (full || q.mode !== 'compare')) {
      h += `<ul class="z-cv-list">${list.slice(0, full ? 50 : 6).map((x) => {
        const off = x.skipped || x.excluded;
        const p = pct(x.confidence);
        return `<li class="${off ? 'is-off' : ''}">${off ? `<span class="z-cv-off">${esc(zt(x.skipped ? 'Skipped' : 'Excluded'))}</span>` : `${bar(p, tone(x.violation))}<span class="z-cv-pct is-${tone(x.violation)}">${p}%</span>`}<a href="${esc(x.url)}" target="_blank" rel="noopener" class="z-cv-url" title="${esc(show(x.url))}"><b>${esc(hostOf(x.url))}</b><span>${esc(show(x.url).slice(hostOf(x.url).length))}</span></a>${off ? '' : `<button type="button" class="btn btn-sm btn-ghost-secondary btn-icon" data-copy-cmp="${esc(x.url)}" title="${esc(zt('Side by side'))}" aria-label="${esc(zt('Side by side'))}"><i class="ti ti-columns-2"></i></button>`}</li>`;
      }).join('')}</ul>`;
    }
    if (W.detail) h += sideHtml(W);
    return h + '</div>';
  }
  function sideHtml(W) {
    return `<div class="z-copy-side"><div><div class="z-copy-side-h"><i class="ti ti-file-text me-1"></i><span class="text-truncate">${esc((W.page && W.page.title) || zt('Article'))}</span></div><div class="z-copy-text">${marked(W.detail.article)}</div></div>
      <div><div class="z-copy-side-h"><i class="ti ti-world me-1"></i><span class="text-truncate">${esc(show(W.best && W.best.url))}</span>${W.best ? `<span class="z-cv-pct is-${tone(W.best.violation)} ms-auto">${pct(W.best.confidence)}%</span>` : ''}</div><div class="z-copy-text">${marked(W.detail.source)}</div></div></div>`;
  }
  function wikiHtml(K) {
    const head = `<div class="z-cv-sec-h"><i class="ti ti-files"></i>${esc(zt('In other articles'))}`;
    if (!K) return `<div class="z-cv-sec">${head}${spinner}</div></div>`;
    if (K.error) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty text-danger">${esc(K.error)}</div></div>`;
    if (!K.pages.length) return `<div class="z-cv-sec">${head}</div><div class="z-cv-empty"><i class="ti ti-circle-check me-1"></i>${esc(zt('Nothing found'))} · ${esc(zt('{n} sentences searched', { n: K.checked }))}</div></div>`;
    return `<div class="z-cv-sec">${head}<b class="ms-1">${K.pages.length}</b></div><ul class="z-cv-list">${K.pages.slice(0, 10).map((p) => {
      const t = p.n > 1 ? 'red' : 'yellow';
      return `<li>${bar(Math.round((p.n / K.checked) * 100), t)}<span class="z-cv-pct is-${t}">${p.n}/${K.checked}</span><a href="https://${esc(K.host)}/wiki/${encodeURIComponent(p.title.replace(/ /g, '_'))}" target="_blank" rel="noopener" class="z-cv-url"><b>${esc(p.title)}</b></a></li>`;
    }).join('')}</ul></div>`;
  }

  // The check itself; the web part is slow, so the rest shows first.
  async function results(q, draw) {
    const page = Boolean(q.title || q.oldid);
    const st = { W: null, K: null, Wdone: !page, Kdone: q.mode === 'compare' };
    const body = q.text != null && !page ? Promise.resolve({ title: '', text: q.text }) : textOf(q);
    const wikiP = q.mode === 'compare' ? Promise.resolve() : body.then((b) => wiki(q.db, b.text, b.title || q.title, q.fresh)).then((r) => { st.K = r; }).catch((e) => { st.K = { error: e.message || zt('Could not check.') }; }).then(() => { st.Kdone = true; draw && draw(st); });
    const webP = !page ? Promise.resolve() : (q.mode === 'compare' ? compare(q, q.url) : search(q)).then((r) => { st.W = r; }).catch((e) => { st.W = { error: e.message || zt('Could not check.') }; }).then(() => { st.Wdone = true; draw && draw(st); });
    await Promise.all([wikiP, webP]);
    return st;
  }
  async function run(box, q) {
    box.hidden = false;
    box.zQ = q;
    const inline = !box.matches('[data-copy-out]');
    const page = Boolean(q.title || q.oldid);
    const draw = (st) => {
      if (box.zQ !== q) return;
      const busy = !(st.Wdone && st.Kdone);
      box.innerHTML = `<div class="z-cv">${headHtml(q, st.Wdone ? st.W : null, st.Kdone ? st.K : null, busy, inline)}${page ? webHtml(q, st.Wdone ? st.W : null, Boolean(q.full)) : ''}${q.mode !== 'compare' ? wikiHtml(st.Kdone ? st.K : null) : ''}</div>`;
    };
    draw({ Wdone: false, Kdone: false });
    const st = await results(q, draw);
    draw(st);
    // The review page shows the answer on its copy button.
    if (page) document.dispatchEvent(new CustomEvent('zury:copy-done', { detail: { q, v: summary(st) } }));
    return st;
  }
  // A short answer for the review page's problem list: { web: {tone, pct, url}, wiki: [{title, n}], checked }.
  async function verdictOf(q) {
    return summary(await results({ ...q, mode: 'search' }));
  }
  function summary(st) {
    const b = st.W && !st.W.error && st.W.best && st.W.best.url ? st.W.best : null;
    return {
      web: b && b.violation !== 'none' ? { tone: tone(b.violation), pct: pct(b.confidence), url: b.url, host: hostOf(b.url) } : null,
      wiki: st.K && !st.K.error ? st.K.pages : [],
      checked: st.K && st.K.checked,
      failed: Boolean(st.W && st.W.error),
    };
  }
  // A source's side-by-side view, under its line.
  async function side(btn) {
    const box = btn.closest('[data-copy-res], [data-copy-out]');
    const q = box && box.zQ;
    if (!q) return;
    const li = btn.closest('li');
    const open = li.nextElementSibling && li.nextElementSibling.matches('.z-copy-side-li');
    btn.classList.toggle('active', !open);
    if (open) { li.nextElementSibling.remove(); return; }
    const row = document.createElement('li'); row.className = 'z-copy-side-li'; row.innerHTML = `<div class="z-cv-empty">${spinner} ${esc(zt('Checking for copying…'))}</div>`;
    li.after(row);
    try { const W = await compare({ ...q, fresh: false }, btn.dataset.copyCmp); row.innerHTML = W.detail ? sideHtml(W) : esc(zt('Could not check.')); }
    catch (e) { row.textContent = e.message || zt('Could not check.'); }
  }

  // Many articles at once: one row each, filled as its check comes back (two at a time).
  const refOf = (ref) => {
    ref = String(ref || '').trim();
    const oldid = /^\d+$/.test(ref) ? ref : (ref.match(/[?&]oldid=(\d+)/) || [])[1] || '';
    let title = '';
    if (!oldid) { title = ref.replace(/^https?:\/\/[^/]+\/wiki\//, '').split(/[?#]/)[0]; try { title = decodeURIComponent(title); } catch { /* as typed */ } title = title.replace(/_/g, ' '); }
    return { title, oldid };
  };
  async function runMany(box, base, refs) {
    box.hidden = false;
    const token = {};
    box.zQ = token;
    const rows = refs.map((ref) => ({ q: { ...base, ...refOf(ref), mode: 'search' }, v: null }));
    const label = (q) => (q.oldid ? `${zt('Revision')} ${q.oldid}` : q.title);
    const cell = (r) => {
      if (!r.v) return `<td colspan="2" class="text-secondary">${spinner}</td>`;
      if (r.v.err) return `<td colspan="2" class="text-secondary">${esc(zt('Could not check.'))}</td>`;
      const w = r.v.web; const k = (r.v.wiki || []).length;
      const web = w ? `${bar(w.pct, w.tone)} <b>${w.pct}%</b> <a href="${esc(w.url)}" target="_blank" rel="noopener" class="text-secondary">${esc(w.host)}</a>` : (r.v.failed ? `<span class="text-secondary">—</span>` : `<span class="text-green"><i class="ti ti-circle-check"></i></span>`);
      return `<td>${web}</td><td class="text-end">${k ? `<span class="badge bg-yellow-lt">${k}</span>` : '<span class="text-secondary">0</span>'}</td>`;
    };
    const count = (t) => rows.filter((r) => r.v && !r.v.err && r.v.web && r.v.web.tone === t).length;
    const draw = () => {
      if (box.zQ !== token) return;
      const done = rows.filter((r) => r.v).length;
      const sumUp = `<div class="z-copy-many-head"><b>${done}/${rows.length}</b><span class="text-red"><i class="ti ti-alert-triangle"></i> ${count('red')}</span><span class="text-yellow"><i class="ti ti-alert-circle"></i> ${count('yellow')}</span>${done < rows.length ? spinner : ''}</div>`;
      box.innerHTML = `<div class="z-cv">${sumUp}<div class="table-responsive"><table class="table table-vcenter card-table z-copy-many-table"><thead><tr><th>${esc(zt('Article'))}</th><th>${esc(zt('Web'))}</th><th class="text-end">${esc(zt('Wiki'))}</th></tr></thead><tbody>${rows.map((r) => `<tr class="${r.v && r.v.web ? 'is-' + r.v.web.tone : ''}"><td class="text-truncate"><a href="${esc(toolUrl(r.q))}">${esc(label(r.q))}</a></td>${cell(r)}</tr>`).join('')}</tbody></table></div></div>`;
    };
    draw();
    let next = 0;
    const worker = async () => {
      while (next < rows.length && box.zQ === token) {
        const r = rows[next++];
        try { r.v = await verdictOf(r.q); } catch (e) { r.v = { err: true }; }
        draw();
      }
    };
    await Promise.all([worker(), worker()]);
  }

  // --- the copy tool page -----------------------------------------------------------------------
  // What was checked lately, on this device: one tap checks it again (from the kept result).
  const RECENT = 'zury.copy.recent';
  const recent = () => { try { return JSON.parse(localStorage.getItem(RECENT) || '[]'); } catch { return []; } };
  function remember(q) {
    if (!q.title && !q.oldid) return;
    const k = `${q.db}|${q.oldid || q.title}|${q.mode}|${q.url || ''}`;
    const list = [{ k, db: q.db, ref: q.oldid || q.title, mode: q.mode, url: q.url || '' }, ...recent().filter((x) => x.k !== k)].slice(0, 8);
    try { localStorage.setItem(RECENT, JSON.stringify(list)); } catch { /* not kept */ }
  }
  function drawRecent(form) {
    const box = document.querySelector('[data-copy-recent]');
    if (!box) return;
    const list = recent();
    box.hidden = !list.length;
    box.innerHTML = list.length ? `<i class="ti ti-history text-secondary" title="${esc(zt('Recent'))}"></i>` + list.map((x, i) => `<button type="button" class="z-cv-recent" data-copy-recent-i="${i}" title="${esc(x.db + ' · ' + x.ref + (x.url ? ' ↔ ' + show(x.url) : ''))}">${x.mode === 'compare' ? '<i class="ti ti-columns-2"></i>' : ''}<span>${esc(x.ref)}</span></button>`).join('') + `<button type="button" class="z-cv-recent is-clear" data-copy-recent-clear title="${esc(zt('Clear'))}" aria-label="${esc(zt('Clear'))}"><i class="ti ti-x"></i></button>` : '';
    form.zRecent = list;
  }

  function setUp() {
    const form = document.querySelector('[data-copy-form]');
    if (!form || form.dataset.ready) return;
    form.dataset.ready = '1';
    const E = form.elements;
    const read = () => {
      const ref = E.title.value.trim();
      const oldid = /^\d+$/.test(ref) ? ref : (ref.match(/[?&]oldid=(\d+)/) || [])[1] || '';
      let title = '';
      if (!oldid) { title = ref.replace(/^https?:\/\/[^/]+\/wiki\//, '').split(/[?#]/)[0]; try { title = decodeURIComponent(title); } catch { /* as typed */ } title = title.replace(/_/g, ' '); }
      // A link to another wiki says which wiki it is.
      const host = (ref.match(/^https?:\/\/([a-z-]+)\.(wikipedia|wiktionary|wikibooks|wikinews|wikiquote|wikisource|wikiversity|wikivoyage)\.org/) || []);
      if (host[1]) E.wiki.value = host[1].replace(/-/g, '_') + (host[2] === 'wikipedia' ? 'wiki' : host[2]);
      return { db: E.wiki.value.trim() || 'bnwiki', title, oldid, mode: E.mode.value, url: E.url.value.trim(), engine: E.engine.checked, links: E.links.checked, noskip: E.noskip.checked, fresh: E.fresh.checked, text: E.text.value.trim(), full: true };
    };
    const go = (fresh) => {
      const q = read();
      if (fresh) q.fresh = true;
      const empty = document.querySelector('[data-copy-empty]');
      if (q.mode === 'many') {
        const refs = [...new Set(E.titles.value.split(/\n+/).map((x) => x.trim()).filter(Boolean))].slice(0, 50);
        if (!refs.length) { E.titles.focus(); return; }
        if (empty) empty.hidden = true;
        runMany(document.querySelector('[data-copy-out]'), { db: q.db, engine: q.engine, links: q.links, noskip: q.noskip, fresh: q.fresh }, refs);
        return;
      }
      if (!q.title && !q.oldid && !q.text) { E.title.focus(); return; }
      if (q.mode === 'compare' && (!q.url || (!q.title && !q.oldid))) { (q.url ? E.title : E.url).focus(); return; }
      // The address holds the check, so it can be shared or kept as a bookmark.
      if (q.title || q.oldid) history.replaceState(history.state, '', toolUrl(q));
      remember(q);
      drawRecent(form);
      if (empty) empty.hidden = true;
      run(document.querySelector('[data-copy-out]'), q);
    };
    form.zGo = go;
    form.addEventListener('submit', (e) => { e.preventDefault(); go(false); });
    // The recent checks sit under the form (not in it): their clicks are caught on their own box.
    (document.querySelector('[data-copy-recent]') || form).addEventListener('click', (e) => {
      const r = e.target.closest('[data-copy-recent-i]');
      if (r) {
        const x = form.zRecent[Number(r.dataset.copyRecentI)];
        if (!x) return;
        E.wiki.value = x.db; E.title.value = x.ref; E.url.value = x.url;
        form.querySelector(`input[name="mode"][value="${x.mode === 'compare' ? 'compare' : 'search'}"]`).checked = true;
        go(false);
      } else if (e.target.closest('[data-copy-recent-clear]')) {
        try { localStorage.removeItem(RECENT); } catch { /* none */ }
        drawRecent(form);
      }
    });
    drawRecent(form);
    // Opened with a check in the address (from the review page, or a shared link): run it.
    const p = new URLSearchParams(location.search);
    if (p.get('title')) {
      if (p.get('wiki')) E.wiki.value = p.get('wiki');
      E.title.value = p.get('title');
      if (p.get('mode') === 'compare') { form.querySelector('input[name="mode"][value="compare"]').checked = true; E.url.value = p.get('url') || ''; }
      go(false);
    }
  }

  window.zuryCopy = { run, verdict: verdictOf, search, compare, wiki, site, setUp: () => setUp() };

  document.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const cmp = e.target.closest('[data-copy-cmp]');
    if (cmp) { side(cmp); return; }
    const again = e.target.closest('[data-copy-again]');
    if (again) {
      const box = again.closest('[data-copy-res], [data-copy-out]');
      const form = document.querySelector('[data-copy-form]');
      if (box && box.matches('[data-copy-out]') && form && form.zGo) form.zGo(true);
      else if (box && box.zQ) run(box, { ...box.zQ, fresh: true });
      return;
    }
    // The review page's button: the entry's article.
    const b = e.target.closest('[data-copycheck]');
    if (!b) return;
    const box = document.querySelector('[data-copy-res]');
    if (!box) return;
    if (!box.hidden && box.dataset.for === b.dataset.title) { box.hidden = true; b.classList.remove('active'); return; }
    box.dataset.for = b.dataset.title;
    b.classList.add('active');
    run(box, { db: b.dataset.wiki, title: b.dataset.title, mode: 'search' });
    box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  });
  setUp();
  document.addEventListener('DOMContentLoaded', setUp);
  window.addEventListener('load', setUp);
}());
