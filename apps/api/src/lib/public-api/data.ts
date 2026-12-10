// The public, read-only API: what anyone can already see on Zury's pages, as JSON. Private and draft events never appear; unlisted ones
// only by their own address. Participant names follow the event's "anonymous participants" setting; results
// appear only once they are open to everyone under the event's results rule.
import { prisma } from '@zury/db';
import { eventContext, urls } from '@zury/core';
import type { EventContext } from '../../event';
import { env } from '../../config';
import { leaderboard } from '../event-public/leaderboard';
import { publishedBoard } from '../event-public/resultsCopy';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** The site's own address in the links the API gives. */
export const SITE = (() => {
  for (const u of [env.siteUrl, env.oauth1.callbackUrl, env.oauth2.callbackUrl]) {
    try { if (u) return new URL(u).origin; } catch { /* the next one */ }
  }
  return 'https://zury.toolforge.org';
})();

const PUBLIC_STATUS: Record<string, string> = { approved: 'accepted', rejected: 'not_accepted', disqualified: 'not_accepted', withdrawn: 'withdrawn' };
const publicStatus = (s: string) => PUBLIC_STATUS[s] || 'pending';
const day = (d: unknown) => (d ? new Date(d as string).toISOString() : null);

export const STATUS_GROUPS: Record<string, string[]> = {
  active: ['active', 'submission_closed', 'under_review'],
  upcoming: ['published', 'upcoming'],
  completed: ['completed', 'archived'],
};

/** Private and draft events are never given out, not even to their own people. */
export const hiddenEvent = (contest: Loose) => contest.visibility === 'private' || contest.status === 'draft';

export interface Totals { participants: number; entries: number; accepted: number; notAccepted: number; pending: number; wordsAccepted: number }

// The events here that are hidden until results right now.
async function hiddenIds(contestIds: number[]): Promise<number[]> {
  if (!contestIds.length) return [];
  const rows = await prisma.contest.findMany({ where: { id: { in: contestIds }, resultsPublishedAt: null }, select: { id: true, settings: { select: { participation: true } } } });
  return rows.filter((c) => eventContext.hiddenMode(c.settings)).map((c) => c.id);
}

/** Each event's totals: participants, entries, accepted, not accepted, waiting, words accepted. */
export async function totals(contestIds: number[], wiki: string | null = null): Promise<Map<number, Totals>> {
  const out = new Map<number, Totals>(contestIds.map((id) => [id, { participants: 0, entries: 0, accepted: 0, notAccepted: 0, pending: 0, wordsAccepted: 0 }]));
  if (!contestIds.length) return out;
  const where = { contestId: { in: contestIds }, status: { not: 'withdrawn' }, ...(wiki ? { wiki } : {}) };
  const [byStatus, people, words] = await Promise.all([
    prisma.submission.groupBy({ by: ['contestId', 'status'], where, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['contestId', 'participantId'], where }),
    prisma.submission.groupBy({ by: ['contestId'], where: { ...where, status: 'approved' }, _sum: { wordCount: true } }),
  ]);
  for (const r of byStatus) {
    const t = out.get(r.contestId)!; const n = r._count._all; const st = publicStatus(r.status);
    t.entries += n;
    if (st === 'accepted') t.accepted += n; else if (st === 'not_accepted') t.notAccepted += n; else t.pending += n;
  }
  for (const r of people) out.get(r.contestId)!.participants += 1;
  for (const r of words) out.get(r.contestId)!.wordsAccepted = r._sum.wordCount || 0;
  // Hidden until results: no accepted or not-accepted figures until the results are published.
  for (const id of await hiddenIds(contestIds)) { const t = out.get(id)!; t.pending = t.entries; t.accepted = 0; t.notAccepted = 0; t.wordsAccepted = 0; }
  return out;
}

function eventSummary(c: Loose, t?: Totals) {
  return {
    id: c.id,
    title: c.title,
    url: SITE + (c.path || `/contest/${c.id}`),
    path: c.path || `/contest/${c.id}`,
    type: c.type,
    status: c.status,
    start: day(c.startDate),
    end: day(c.endDate),
    wiki: c.primaryWiki,
    wikis: ((c.wikis || []) as Loose[]).filter((w) => w.status !== 'pending').map((w) => w.wiki),
    ...(t && { totals: t }),
  };
}

const scopeWiki = (c: EventContext): string | null => (c.wikiScope ? c.wikiScope.wiki : null);

/** One event (or one wiki of it). */
export async function event(c: EventContext) {
  const ev = c.contest; const wiki = scopeWiki(c);
  const t = (await totals([ev.id], wiki)).get(ev.id);
  return {
    ...eventSummary({ ...ev, wikis: c.allWikis }, t),
    ...(wiki && { scope: wiki }),
    series: c.series ? { slug: c.series.slug, title: c.series.title, url: `${SITE}/${c.series.slug}` } : null,
    edition: c.edition && c.series ? { slug: c.edition.slug, title: c.edition.title, url: `${SITE}/${c.series.slug}/${c.edition.slug}` } : null,
    resultsOpen: eventContext.resultsOpen(ev, c.settings),
    links: {
      entries: `${SITE}${c.base}/entries.json`,
      results: `${SITE}${c.base}/results.json`,
    },
  };
}

/** The entries: article, wiki, participant (unless anonymous), status, words, when. */
export async function entries(c: EventContext, { page = 1, perPage = 500 }: { page?: number; perPage?: number } = {}) {
  const ev = c.contest; const wiki = scopeWiki(c);
  const blind = !ev.resultsPublishedAt && eventContext.blindOn(ev, c.settings);
  const anonymous = !!c.settings.anonymousParticipants || blind;
  const hidden = eventContext.hiddenMode(c.settings) && !ev.resultsPublishedAt;
  const where = { contestId: ev.id, status: { not: 'withdrawn' }, ...(wiki ? { wiki } : {}) };
  const [count, rows] = await Promise.all([
    prisma.submission.count({ where }),
    prisma.submission.findMany({
      where,
      orderBy: { submittedAt: 'asc' },
      skip: (page - 1) * perPage,
      take: perPage,
      select: { id: true, title: true, wiki: true, status: true, wordCount: true, submittedAt: true, participant: { select: { username: true } } },
    }),
  ]);
  return {
    event: { title: ev.title, path: ev.path, ...(wiki && { scope: wiki }) },
    total: count,
    page,
    perPage,
    pages: Math.max(1, Math.ceil(count / perPage)),
    entries: rows.map((s) => ({
      id: s.id,
      title: s.title,
      wiki: s.wiki,
      url: `https://${urls.dbnameToHost(s.wiki)}/wiki/${encodeURIComponent(s.title.replace(/ /g, '_'))}`,
      participant: anonymous ? null : s.participant.username,
      status: hidden ? 'pending' : publicStatus(s.status),
      words: s.wordCount,
      submitted: day(s.submittedAt),
    })),
  };
}

/** The ranking, only once results are open to everyone. */
export async function results(c: EventContext) {
  const ev = c.contest; const wiki = scopeWiki(c);
  if (!eventContext.resultsOpen(ev, c.settings)) return { event: { title: ev.title, path: ev.path }, resultsOpen: false, results: [] };
  const rows = (await publishedBoard(ev, c.settings, wiki)) || await leaderboard({ contest: ev, settings: c.eventSettings, wiki });
  const anonymous = !!c.settings.anonymousParticipants;
  return {
    event: { title: ev.title, path: ev.path, ...(wiki && { scope: wiki }) },
    resultsOpen: true,
    final: eventContext.resultsFinal(ev, c.settings),
    results: rows.map((r, i) => ({
      rank: r.rank || i + 1,
      participant: anonymous ? null : r.username || null,
      submitted: r.submitted ?? null,
      accepted: r.entries ?? null,
      words: r.words ?? null,
      points: r.points ?? null,
    })),
  };
}

const LISTED = { deletedAt: null, visibility: 'public', status: { not: 'draft' } };
const EVENT_SELECT = { id: true, title: true, path: true, type: true, status: true, startDate: true, endDate: true, primaryWiki: true, wikis: { select: { wiki: true, status: true } } };

/** A series, or one of its editions: its details, editions and events with their totals. null: no such one to show. */
export async function level(seriesSlug: string, editionSlug: string | null = null) {
  const series = await prisma.eventSeries.findUnique({ where: { slug: seriesSlug } });
  if (!series || series.deletedAt || series.visibility === 'private' || series.status === 'draft') return null;
  let edition: Loose | null = null;
  if (editionSlug) {
    edition = await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: series.id, slug: editionSlug } } });
    if (!edition || edition.deletedAt || edition.visibility === 'private' || edition.status === 'draft') return null;
  }
  const where = edition ? { ...LISTED, editionId: edition.id as number } : { ...LISTED, OR: [{ seriesId: series.id }, { editionOf: { seriesId: series.id } }] };
  const events = await prisma.contest.findMany({ where, select: { ...EVENT_SELECT, editionId: true }, orderBy: [{ startDate: 'desc' }, { title: 'asc' }] });
  const t = await totals(events.map((e) => e.id));
  const sum = (k: keyof Totals) => events.reduce((n, e) => n + t.get(e.id)![k], 0);
  const editions = edition ? null : await prisma.edition.findMany({
    where: { seriesId: series.id, deletedAt: null, status: { not: 'draft' }, visibility: { not: 'private' }, NOT: { slug: { startsWith: '~' } } },
    select: { id: true, slug: true, title: true, status: true, startDate: true, endDate: true },
    orderBy: [{ startDate: 'desc' }, { slug: 'desc' }],
  });
  return {
    series: { slug: series.slug, title: series.title, url: `${SITE}/${series.slug}`, description: series.shortDescription || '', logo: series.logoUrl || null },
    ...(edition && { edition: { slug: edition.slug, title: edition.title, status: edition.status, start: day(edition.startDate), end: day(edition.endDate), url: `${SITE}/${series.slug}/${edition.slug}`, logo: edition.logoUrl || null } }),
    totals: { events: events.length, entries: sum('entries'), accepted: sum('accepted'), wordsAccepted: sum('wordsAccepted') },
    ...(editions && { editions: editions.map((e) => ({ slug: e.slug, title: e.title, status: e.status, start: day(e.startDate), end: day(e.endDate), url: `${SITE}/${series.slug}/${e.slug}`, api: `${SITE}/api/v1/series/${series.slug}/${e.slug}` })) }),
    events: events.map((e) => ({ ...eventSummary(e, t.get(e.id)), api: `${SITE}${e.path}/api.json` })),
  };
}

/** Listed events, newest first, filtered by status group, wiki or type. */
export async function events({ status, wiki, type, page = 1, perPage = 100 }: { status?: string; wiki?: string; type?: string; page?: number; perPage?: number }) {
  const group = status && Object.prototype.hasOwnProperty.call(STATUS_GROUPS, status) ? STATUS_GROUPS[status] : null;
  const where = { ...LISTED, ...(group && { status: { in: group } }), ...(wiki ? { wikis: { some: { wiki } } } : {}), ...(type ? { type } : {}) };
  const [count, rows] = await Promise.all([
    prisma.contest.count({ where }),
    prisma.contest.findMany({ where, select: EVENT_SELECT, orderBy: [{ startDate: 'desc' }, { id: 'desc' }], skip: (page - 1) * perPage, take: perPage }),
  ]);
  return { total: count, page, perPage, pages: Math.max(1, Math.ceil(count / perPage)), events: rows.map((e) => ({ ...eventSummary(e), api: `${SITE}${e.path}/api.json` })) };
}

/** What the API offers. */
export const index = () => ({
  name: 'Zury public API',
  version: 1,
  readOnly: true,
  endpoints: {
    events: '/api/v1/events?status=active&wiki=<wiki>&type=&page=1',
    series: '/api/v1/series/<series>',
    edition: '/api/v1/series/<series>/<edition>',
    event: '<event address>/api.json',
    entries: '<event address>/entries.json?page=1',
    results: '<event address>/results.json',
  },
  rateLimit: '120 requests a minute',
});
