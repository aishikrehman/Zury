// What an article is like, read from the wiki as it is now: words (the ztools rule), size,
// references, pictures, infobox, categories, sections, cleanup tags, its Wikidata item (and
// from it: a person? which gender? what kind of thing?), coordinates and, when asked, pageviews.
// Nothing is stored; results are kept 30 minutes in memory.
const wikiApi = require('../wiki/wikiApi');
const { fromText, score, hints } = require('../../public/js/wikitext');
const env = require('../config/env');

// A revision never changes, so what was read from one is kept for a week; Wikidata and pageviews
// for a day. Only the newest 60,000 are kept.
const kept = new Map();
const KEEP_MS = 24 * 60 * 60 * 1000;
const REV_MS = 7 * KEEP_MS;
const keep = (k, v) => { if (kept.size > 60000) kept.delete(kept.keys().next().value); kept.set(k, { at: Date.now(), v }); return v; };
const hit = (k, ms = KEEP_MS) => { const h = kept.get(k); return h && Date.now() - h.at < ms ? h.v : undefined; };

// Runs jobs a few at a time (the wikis ask for gentle use; four at once is still polite).
async function pool(jobs, n = 4) {
  const out = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, jobs.length) }, async () => { while (i < jobs.length) { const k = i; i += 1; out[k] = await jobs[k](); } }));
  return out;
}

// Wikidata: is it a person, of which gender, what kind of thing, and where.
const FEMALE = new Set(['Q6581072', 'Q1052281', 'Q15145779']);
const MALE = new Set(['Q6581097', 'Q2449503', 'Q15145778']);
// One query to the Wikidata Query Service for up to 400 items: only the three facts needed, with
// the kind's name. (Reading the items themselves brings every claim and is many times slower.)
async function sparqlOf(qids, lang) {
  const q = `SELECT ?i ?k ?kl ?g ?c WHERE { VALUES ?i { ${qids.map((x) => 'wd:' + x).join(' ')} }
    OPTIONAL { ?i wdt:P31 ?k . OPTIONAL { ?k rdfs:label ?kl . FILTER(LANG(?kl) = "${lang}") } }
    OPTIONAL { ?i wdt:P21 ?g } OPTIONAL { ?i wdt:P625 ?c } }`;
  const r = await fetch('https://query.wikidata.org/sparql', { method: 'POST', headers: { 'User-Agent': env.userAgent, Accept: 'application/sparql-results+json', 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ query: q }), signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error('WDQS ' + r.status);
  const rows = ((await r.json()).results || {}).bindings || [];
  const id = (b) => (b ? b.value.replace(/^.*\//, '') : null);
  const by = new Map();
  for (const b of rows) {
    const x = by.get(id(b.i)) || { kinds: [], label: {}, g: null, c: null };
    const k = id(b.k);
    if (k && !x.kinds.includes(k)) x.kinds.push(k);
    if (k && b.kl) x.label[k] = b.kl.value;
    if (b.g && !x.g) x.g = id(b.g);
    if (b.c && !x.c) { const m = b.c.value.match(/Point\(([-\d.]+) ([-\d.]+)\)/); if (m) x.c = [Number(m[2]), Number(m[1])]; }
    by.set(id(b.i), x);
  }
  const out = new Map();
  for (const qid of qids) {
    const x = by.get(qid) || { kinds: [], label: {} };
    const human = x.kinds.includes('Q5');
    const kind = human ? 'Q5' : x.kinds[0] || null;
    if (kind && x.label[kind]) keep('lb:' + lang + ':' + kind, x.label[kind]);
    out.set(qid, keep('wd:' + qid, { human, gender: human ? (FEMALE.has(x.g) ? 'female' : MALE.has(x.g) ? 'male' : x.g ? 'other' : 'unknown') : null, kind, coords: x.c || null }));
  }
  return out;
}

async function wikidataOf(qids, lang) {
  const out = new Map();
  let want = qids.filter((q) => { const h = hit('wd:' + q); if (h !== undefined) out.set(q, h); return h === undefined; });
  // The query service first, 400 at a time; whatever it could not answer is read item by item below.
  const parts = [];
  for (let i = 0; i < want.length; i += 400) parts.push(want.slice(i, i + 400));
  const done = await pool(parts.map((b) => () => sparqlOf(b, lang).catch(() => null)), 3);
  for (const m of done) if (m) for (const [k, v] of m) out.set(k, v);
  want = want.filter((q) => !out.has(q));
  const wb = [];
  for (let i = 0; i < want.length; i += 50) wb.push(want.slice(i, i + 50));
  const wd = await pool(wb.map((b) => () => wikiApi.get('wikidatawiki', { action: 'wbgetentities', ids: b.join('|'), props: 'claims' }).catch(() => null)));
  for (const d of wd) {
    for (const [id, e] of Object.entries((d && d.entities) || {})) {
      const c = e.claims || {};
      const vals = (p) => (c[p] || []).map((x) => x.mainsnak && x.mainsnak.datavalue && x.mainsnak.datavalue.value).filter(Boolean);
      const kinds = vals('P31').map((v) => v.id);
      const human = kinds.includes('Q5');
      const g = vals('P21').map((v) => v.id)[0];
      const coord = vals('P625')[0];
      out.set(id, keep('wd:' + id, { human, gender: human ? (FEMALE.has(g) ? 'female' : MALE.has(g) ? 'male' : g ? 'other' : 'unknown') : null, kind: kinds[0] || null, coords: coord ? [coord.latitude, coord.longitude] : null }));
    }
  }
  // Names of the kinds, in the wiki's language (English when missing).
  const kinds = [...new Set([...out.values()].map((v) => v && v.kind).filter((k) => k && hit('lb:' + lang + ':' + k) === undefined))];
  for (let i = 0; i < kinds.length; i += 50) {
    const d = await wikiApi.get('wikidatawiki', { action: 'wbgetentities', ids: kinds.slice(i, i + 50).join('|'), props: 'labels', languages: `${lang}|en` }).catch(() => null);
    for (const [id, e] of Object.entries((d && d.entities) || {})) keep('lb:' + lang + ':' + id, ((e.labels || {})[lang] || (e.labels || {}).en || {}).value || id);
  }
  for (const v of out.values()) if (v && v.kind) v.kindLabel = hit('lb:' + lang + ':' + v.kind) || v.kind;
  return out;
}

// Pageviews of the last 30 days (Wikimedia REST; a few at a time).
async function viewsOf(wiki, titles) {
  const host = require('../wiki/wikiUrls').dbnameToHost(wiki);
  const out = new Map();
  if (!host) return out;
  const day = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
  const end = new Date(Date.now() - 86400000); const start = new Date(end.getTime() - 29 * 86400000);
  const queue = [...titles];
  const worker = async () => {
    while (queue.length) {
      const title = queue.shift();
      const k = 'pv:' + wiki + ':' + title;
      const h = hit(k);
      if (h !== undefined) { out.set(title, h); continue; }
      const url = `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${host}/all-access/user/${encodeURIComponent(title.replace(/ /g, '_'))}/daily/${day(start)}/${day(end)}`;
      const r = await fetch(url, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(10000) }).catch(() => null);
      const j = r && r.ok ? await r.json().catch(() => null) : null;
      const n = j ? (j.items || []).reduce((s, x) => s + (x.views || 0), 0) : (r && r.status === 404 ? 0 : null);
      if (n != null) keep(k, n);
      out.set(title, n);
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
}

// pages: [{ id }] on one wiki. Returns Map(pageid → insight).
async function analyse(wiki, pageids, { views = false, wikidata = true } = {}) {
  const out = new Map();
  const ids = [...new Set(pageids.filter(Boolean).map(String))];
  const chunks = (list, n) => { const b = []; for (let i = 0; i < list.length; i += n) b.push(list.slice(i, i + n)); return b; };
  // First the cheap part (50 a request): each page's title, newest revision and Wikidata item.
  const meta = await pool(chunks(ids, 50).map((b) => () => wikiApi.get(wiki, { action: 'query', prop: 'info|pageprops', ppprop: 'wikibase_item', pageids: b.join('|') })), 6);
  const pages = [];
  for (const d of meta) {
    for (const p of (d.query && d.query.pages) || []) {
      if (p.missing || !p.lastrevid) { out.set(String(p.pageid), null); continue; }
      pages.push({ id: String(p.pageid), title: p.title, rev: p.lastrevid, wikidata: (p.pageprops && p.pageprops.wikibase_item) || null });
    }
  }
  // Then the text, only of revisions not read before; Wikidata and pageviews meanwhile.
  const need = pages.filter((p) => hit(`r:${wiki}:${p.rev}`, REV_MS) === undefined);
  const lang = String(wiki).replace(/wiki.*$/, '').replace(/_/g, '-') || 'en';
  const [, wd, v] = await Promise.all([
    pool(chunks(need, 20).map((b) => async () => {
      const d = await wikiApi.get(wiki, { action: 'query', prop: 'revisions', rvprop: 'ids|content|timestamp|user', rvslots: 'main', revids: b.map((p) => p.rev).join('|') });
      for (const p of (d.query && d.query.pages) || []) {
        for (const rev of p.revisions || []) keep(`r:${wiki}:${rev.revid}`, { ...fromText(rev.slots && rev.slots.main && rev.slots.main.content, wiki), touched: rev.timestamp, lastBy: rev.user });
      }
    }), 6),
    wikidata ? wikidataOf([...new Set(pages.map((p) => p.wikidata).filter(Boolean))], lang).catch(() => new Map()) : new Map(),
    views ? viewsOf(wiki, pages.map((p) => p.title)).catch(() => new Map()) : new Map(),
  ]);
  for (const p of pages) {
    const r = hit(`r:${wiki}:${p.rev}`, REV_MS);
    if (!r) { out.set(p.id, null); continue; }
    out.set(p.id, { title: p.title, ...r, wikidata: p.wikidata, ...(p.wikidata ? (wd.get(p.wikidata) || {}) : {}), ...(views && { views: v.get(p.title) }) });
  }
  const list = [...out.values()].filter(Boolean);
  for (const a of list) { a.score = score(a); a.hints = hints(a); }
  return out;
}

// One article, by title (for the review page).
async function one(wiki, title) {
  const d = await wikiApi.get(wiki, { action: 'query', titles: title, redirects: '1' });
  const p = d.query && d.query.pages && d.query.pages[0];
  if (!p || p.missing) return null;
  return (await analyse(wiki, [p.pageid])).get(String(p.pageid)) || null;
}

// Totals over many: what share has references, pictures…; people by gender; kinds; places.
function summarise(list) {
  const L = list.filter(Boolean);
  const n = L.length || 1;
  const pct = (f) => Math.round((L.filter(f).length / n) * 100);
  const people = L.filter((a) => a.human);
  const g = (x) => people.filter((a) => a.gender === x).length;
  const kinds = new Map();
  for (const a of L) if (a.kindLabel && !a.human) kinds.set(a.kindLabel, (kinds.get(a.kindLabel) || 0) + 1);
  return {
    count: L.length,
    words: L.reduce((s, a) => s + (a.words || 0), 0),
    bytes: L.reduce((s, a) => s + (a.bytes || 0), 0),
    refs: L.reduce((s, a) => s + (a.refs || 0), 0),
    avgScore: L.length ? Math.round(L.reduce((s, a) => s + (a.score || 0), 0) / L.length) : 0,
    share: { refs: pct((a) => a.refs > 0), infobox: pct((a) => a.infobox), images: pct((a) => a.images > 0), categories: pct((a) => a.categories > 0), wikidata: pct((a) => a.wikidata), clean: pct((a) => !a.tags.length) },
    people: { all: people.length, female: g('female'), male: g('male'), other: g('other'), unknown: g('unknown') },
    kinds: [...kinds].sort((a, b) => b[1] - a[1]).slice(0, 12),
    places: L.filter((a) => a.coords).map((a) => ({ title: a.title, lat: a.coords[0], lon: a.coords[1] })),
    views: L.some((a) => a.views != null) ? L.reduce((s, a) => s + (a.views || 0), 0) : null,
  };
}

module.exports = { pool, analyse, one, summarise, score, hints, fromText, viewsOf };
