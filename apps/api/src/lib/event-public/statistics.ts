import { memo } from '../memo';
import { prisma } from '@zury/db';
import { config, eventTypes } from '@zury/core';
import type { EventContext } from '../../event';
import { notFound, type Loose } from './common';
import { eventStats, statsPrivacy } from './stats';
import { hostOf } from './front';

export const canSeeStats = (c: EventContext) => !c.hiddenNow && (!!c.settings.publicStatisticsEnabled || c.permissions.has('viewStatistics'));

const when = (e: Loose) => (e.startDate ? new Date(e.startDate).getTime() : 0) || (e.year ? Date.UTC(e.year, 0, 1) : 0) || Number.parseInt(e.slug, 10) || 0;

export async function previousOf(contest: Loose) {
  if (!contest.editionId) return null;
  const ed = await prisma.edition.findUnique({ where: { id: contest.editionId }, select: { id: true, seriesId: true, startDate: true, year: true, slug: true, identifier: true } });
  if (!ed) return null;
  const eds = await prisma.edition.findMany({ where: { seriesId: ed.seriesId, deletedAt: null, id: { not: ed.id } }, select: { id: true, startDate: true, year: true, slug: true, identifier: true } });
  const prev = eds.filter((e) => when(e) < when(ed)).sort((a, b) => when(b) - when(a))[0];
  if (!prev) return null;
  const cands = await prisma.contest.findMany({ where: { editionId: prev.id, deletedAt: null }, select: { id: true, slug: true, primaryWiki: true, title: true, path: true } });
  const before = cands.find((x) => x.slug === contest.slug) || cands.find((x) => x.primaryWiki === contest.primaryWiki);
  if (!before) return null;
  return { prev, before };
}

export async function earlierPeople(contestId: number): Promise<Set<number>> {
  const rows = await prisma.submission.groupBy({ by: ['participantId'], where: { contestId, status: { not: 'withdrawn' } } });
  return new Set(rows.map((r) => r.participantId));
}

export function compareWithPrevious(contest: Loose) {
  return memo(contest.id, 'prev', 600_000, () => comparePrevNow(contest));
}

async function comparePrevNow(contest: Loose) {
  const found = await previousOf(contest);
  if (!found) return null;
  const { prev, before } = found;
  const side = async (cid: number) => {
    const rows = await prisma.submission.groupBy({ by: ['participantId'], where: { contestId: cid, status: { not: 'withdrawn' } }, _count: { _all: true } });
    const words = await prisma.submission.aggregate({ where: { contestId: cid, status: 'approved' }, _sum: { wordCount: true }, _count: { _all: true } });
    return { people: new Set(rows.map((r) => r.participantId)), entries: rows.reduce((a, r) => a + r._count._all, 0), accepted: words._count._all, words: words._sum.wordCount || 0 };
  };
  const [now, then] = await Promise.all([side(contest.id), side(before.id)]);
  const back = [...now.people].filter((id) => then.people.has(id));
  const fresh = [...now.people].filter((id) => !then.people.has(id));
  const gone = [...then.people].filter((id) => !now.people.has(id));
  const users = await prisma.user.findMany({ where: { id: { in: [...back, ...fresh, ...gone].slice(0, 600) } }, select: { id: true, username: true, avatarUrl: true } });
  const name = new Map(users.map((u) => [u.id, u.username]));
  const names = (ids: number[]) => ids.map((id) => name.get(id)).filter((x): x is string => !!x).sort((a, b) => a.localeCompare(b));
  return {
    previous: { label: prev.identifier || prev.slug, title: before.title, path: before.path },
    now: { people: now.people.size, entries: now.entries, accepted: now.accepted, words: now.words },
    then: { people: then.people.size, entries: then.entries, accepted: then.accepted, words: then.words },
    back: back.length, fresh: fresh.length, gone: gone.length,
    backNames: names(back), newNames: names(fresh), goneNames: names(gone),
    avatars: Object.fromEntries(users.filter((u) => u.avatarUrl).map((u) => [u.username, u.avatarUrl as string])),
  };
}

export async function statisticsModel(c: EventContext): Promise<Loose> {
  if (c.hiddenNow) throw notFound('Page Not Found');
  if (!canSeeStats(c) && !c.permissions.has('reviewEvent') && !c.permissions.has('manageEvent')) throw notFound('Page Not Found');
  const contest = c.effectiveContest;
  const entriesOn = true;
  const [compare, stats] = await Promise.all([
    compareWithPrevious(c.contest).catch(() => null),
    canSeeStats(c) && entriesOn ? eventStats(c.contest, { wiki: c.wikiScope?.wiki, ...statsPrivacy(c) }) : Promise.resolve(null),
  ]);
  return {
    embed: contest.visibility !== 'private' && contest.status !== 'draft',
    wordCount: !!c.settings.wordCountEnabled,
    guide: { ...(eventTypes.EVENT_TYPES[c.contest.type]?.guide || { rules: '', judging: '' }), reviewing: !!c.settings.juryReviewEnabled, entries: eventTypes.EVENT_TYPES[c.contest.type] ? eventTypes.takesEntries(c.contest.type) : true },
    compare,
    stats,
  };
}

const KEEP_MS = 6 * 3600 * 1000;
const cache = new Map<string, { at: number; data: Loose }>();
const get = (url: string): Promise<Loose | null> => fetch(url, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(8000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
const chunks = <T>(xs: T[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
const day = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}
async function computeImpact(contestIds: number[], since: unknown): Promise<Loose> {
  const rows: Loose[] = await prisma.submission.findMany({
    where: { contestId: { in: contestIds }, status: 'approved', entryType: 'article' },
    orderBy: [{ wordCount: { sort: 'desc', nulls: 'last' } }, { id: 'asc' }],
    distinct: ['pageKey'], take: 200,
    select: { title: true, wiki: true, url: true },
  });
  if (!rows.length) return { articles: 0 };
  const byWiki = new Map<string, Loose[]>();
  rows.forEach((r) => byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]));
  await Promise.all([...byWiki.entries()].map(async ([wiki, list]) => {
    for (const part of chunks(list, 50)) {
      const q = new URLSearchParams({ action: 'query', prop: 'pageprops', ppprop: 'wikibase_item', titles: part.map((r) => r.title).join('|'), redirects: '1', format: 'json', formatversion: '2' });
      const out = await get(`https://${hostOf(wiki)}/w/api.php?${q}`);
      if (!out || !out.query) continue;
      const alias = new Map<string, string>([...(out.query.normalized || []), ...(out.query.redirects || [])].map((n: Loose) => [n.from, n.to]));
      const qid = new Map<string, string>((out.query.pages || []).filter((p: Loose) => p.pageprops && p.pageprops.wikibase_item).map((p: Loose) => [p.title, p.pageprops.wikibase_item]));
      part.forEach((r) => { const t1 = alias.get(r.title) || r.title; r.qid = qid.get(alias.get(t1) || t1) || null; r.canon = alias.get(t1) || t1; });
    }
  }));
  const qids = [...new Set(rows.map((r) => r.qid).filter(Boolean))] as string[];
  const facts = new Map<string, { human: boolean; gender: string | null }>();
  for (const part of chunks(qids, 50)) {
    const q = new URLSearchParams({ action: 'wbgetentities', ids: part.join('|'), props: 'claims', format: 'json' });
    const out = await get(`https://www.wikidata.org/w/api.php?${q}`);
    for (const [id, e] of Object.entries((out && out.entities) || {}) as [string, Loose][]) {
      const cl = e.claims || {};
      const val = (p: string) => (cl[p] || []).map((x: Loose) => x.mainsnak && x.mainsnak.datavalue && x.mainsnak.datavalue.value).filter(Boolean);
      const human = val('P31').some((v: Loose) => v.id === 'Q5');
      const g = human ? (val('P21')[0] || {}).id || '' : null;
      facts.set(id, { human, gender: g });
    }
  }
  const gender = { women: 0, men: 0, other: 0 };
  for (const r of rows) {
    const f = r.qid && facts.get(r.qid);
    if (!f || !f.human) continue;
    if (f.gender === 'Q6581072' || f.gender === 'Q1052281') gender.women += 1;
    else if (f.gender === 'Q6581097' || f.gender === 'Q2449503') gender.men += 1;
    else gender.other += 1;
  }
  const from = new Date(Math.max(new Date((since as string) || 0).getTime(), Date.now() - 365 * 86400000));
  const to = new Date(Date.now() - 86400000);
  let views: Loose | null = null;
  if (to > from) {
    const counted = await pool(rows.slice(0, 60), 6, async (r) => {
      const host = hostOf(r.wiki);
      const title = encodeURIComponent(String(r.canon || r.title).replace(/ /g, '_'));
      const out = await get(`https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/${host}/all-access/user/${title}/daily/${day(from)}/${day(to)}`);
      return { title: r.title, url: r.url, wiki: r.wiki, n: out && out.items ? out.items.reduce((s: number, x: Loose) => s + (x.views || 0), 0) : 0 };
    });
    views = { total: counted.reduce((s, x) => s + x.n, 0), of: counted.length, top: counted.filter((x) => x.n).sort((a, b) => b.n - a.n).slice(0, 5), from: from.toISOString() };
  }
  return { articles: rows.length, linked: qids.length, gender, views };
}
export async function impactFor(contestIds: number[], since: unknown): Promise<Loose> {
  const key = [...contestIds].sort((a, b) => a - b).join(',');
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP_MS) return hit.data;
  const data = await computeImpact(contestIds, since);
  cache.set(key, { at: Date.now(), data });
  if (cache.size > 200) cache.delete(cache.keys().next().value as string);
  return data;
}
