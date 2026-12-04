// What accepted articles did after the event: how often they were read (Wikimedia pageviews), the share of
// women and men among the biographies (Wikidata). Read from the
// wikis on demand (the statistics page asks after it has loaded), kept for six hours.
const prisma = require('../config/prisma');
const env = require('../config/env');
const { dbnameToHost } = require('../wiki/wikiUrls');

const KEEP_MS = 6 * 3600 * 1000;
const cache = new Map();
const MAX_ARTICLES = 200;
const MAX_VIEWED = 60;

const get = (url) => fetch(url, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const chunks = (xs, n) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const day = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');

// A few at a time.
async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

async function compute(contestIds, since) {
  const rows = await prisma.submission.findMany({
    where: { contestId: { in: contestIds }, status: 'approved', entryType: 'article' },
    orderBy: [{ wordCount: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    distinct: ['pageKey'], take: MAX_ARTICLES,
    select: { title: true, wiki: true, url: true },
  });
  if (!rows.length) return { articles: 0 };

  // Wikidata items of the articles, one call per 50 titles of a wiki.
  const byWiki = new Map();
  rows.forEach((r) => byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]));
  await Promise.all([...byWiki.entries()].map(async ([wiki, list]) => {
    for (const part of chunks(list, 50)) {
      const q = new URLSearchParams({ action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', titles: part.map((r) => r.title).join('|'), redirects: '1', format: 'json', formatversion: '2' });
      const out = await get(`https://${dbnameToHost(wiki)}/w/api.php?${q}`);
      if (!out || !out.query) continue;
      const alias = new Map([...(out.query.normalized || []), ...(out.query.redirects || [])].map((n) => [n.from, n.to]));
      const qid = new Map((out.query.pages || []).filter((p) => p.pageprops && p.pageprops.wikibase_item).map((p) => [p.title, p.pageprops.wikibase_item]));
      part.forEach((r) => { const t1 = alias.get(r.title) || r.title; r.qid = qid.get(alias.get(t1) || t1) || null; r.canon = alias.get(t1) || t1; });
    }
  }));

  // Gender of people (P21 on humans, P31 = Q5).
  const qids = [...new Set(rows.map((r) => r.qid).filter(Boolean))];
  const facts = new Map();
  for (const part of chunks(qids, 50)) {
    const q = new URLSearchParams({ action: 'wbgetentities', ids: part.join('|'), props: 'claims', format: 'json' });
    const out = await get(`https://www.wikidata.org/w/api.php?${q}`);
    for (const [id, e] of Object.entries((out && out.entities) || {})) {
      const c = e.claims || {};
      const val = (p) => (c[p] || []).map((x) => x.mainsnak && x.mainsnak.datavalue && x.mainsnak.datavalue.value).filter(Boolean);
      const human = val('P31').some((v) => v.id === 'Q5');
      const g = human ? (val('P21')[0] || {}).id || '' : null;
      facts.set(id, { human, gender: g });
    }
  }
  const gender = { women: 0, men: 0, other: 0 };
  for (const r of rows) {
    const f = r.qid && facts.get(r.qid);
    if (!f) continue;
    if (f.human) {
      if (f.gender === 'Q6581072' || f.gender === 'Q1052281') gender.women += 1;
      else if (f.gender === 'Q6581097' || f.gender === 'Q2449503') gender.men += 1;
      else gender.other += 1;
    }
  }

  // Readers since the event began (at most a year), the biggest articles first.
  const from = new Date(Math.max(new Date(since || 0).getTime(), Date.now() - 365 * 86400000));
  const to = new Date(Date.now() - 86400000);
  let views = null;
  if (to > from) {
    const counted = await pool(rows.slice(0, MAX_VIEWED), 6, async (r) => {
      const host = dbnameToHost(r.wiki);
      const title = encodeURIComponent(String(r.canon || r.title).replace(/ /g, '_'));
      const out = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${host}/all-access/user/${title}/daily/${day(from)}/${day(to)}`);
      return { title: r.title, url: r.url, wiki: r.wiki, n: out && out.items ? out.items.reduce((s, x) => s + (x.views || 0), 0) : 0 };
    });
    views = { total: counted.reduce((s, x) => s + x.n, 0), of: counted.length, top: counted.filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 5), from: from.toISOString() };
  }
  return { articles: rows.length, linked: qids.length, gender, views };
}

async function forContests(contestIds, since) {
  const key = [...contestIds].sort((a, b) => a - b).join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.data;
  const data = await compute(contestIds, since);
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 200) cache.delete(cache.keys().next().value);
  return data;
}

module.exports = { forContests };
