// An edition's end report: its events' numbers together, a day-by-day chart, its top people, some of the work and the wikis.
// The page is an event's report page (lib/event-public/report.ts) with the edition's numbers; no wiki posting.
import { prisma, Prisma } from '@zury/db';
import { config } from '@zury/core';
import { hostOf } from '../event-public/front';
import { dailySeries } from '../event-public/stats';
import * as L from './levels';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

// The biggest accepted entries (up to 8), each with its picture from the wiki when it has one
// (as the event report's).
async function pictures(contestIds: number[]) {
  if (!contestIds.length) return [];
  const rows: Loose[] = await prisma.submission.findMany({
    where: { contestId: { in: contestIds }, status: 'approved' },
    orderBy: [{ wordCount: { sort: 'desc', nulls: 'last' } }, { id: 'desc' }],
    distinct: ['pageKey'], take: 8,
    select: { title: true, url: true, wiki: true, wordCount: true, participant: { select: { username: true } } },
  });
  const byWiki = new Map<string, Loose[]>();
  rows.forEach((r) => byWiki.set(r.wiki, [...(byWiki.get(r.wiki) || []), r]));
  await Promise.all([...byWiki.entries()].map(async ([wiki, list]) => {
    try {
      const q = new URLSearchParams({ action: 'query', prop: 'pageimages', piprop: 'thumbnail', pithumbsize: '360', titles: list.map((r) => r.title).join('|'), format: 'json', formatversion: '2', redirects: '1' });
      const out = (await fetch(`https://${hostOf(wiki)}/w/api.php?${q}`, { headers: { 'User-Agent': config.userAgent }, signal: AbortSignal.timeout(4000) }).then((x) => x.json())) as Loose;
      const norm = new Map<string, string>([...(out.query.normalized || []), ...(out.query.redirects || [])].map((n: Loose) => [n.from, n.to]));
      const thumbs = new Map<string, string>((out.query.pages || []).filter((p: Loose) => p.thumbnail).map((p: Loose) => [p.title, p.thumbnail.source]));
      list.forEach((r) => { const t = norm.get(r.title) || r.title; r.thumb = thumbs.get(norm.get(t) || t) || null; });
    } catch { /* no pictures from this wiki now */ }
  }));
  return rows.map((r) => ({ title: r.title, url: r.url, wiki: r.wiki, words: r.wordCount || 0, by: r.participant ? r.participant.username : '', thumb: r.thumb && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(r.thumb) ? r.thumb.split('?')[0] : null }));
}

/** The report's numbers for an edition's events (ids), with the totals and the wikis its statistics have. */
export async function editionReport({ sr, edition: ed0, ids, totals, wikiRows }: { sr: Loose; edition: Loose; ids: number[]; totals: Loose; wikiRows: Loose[] }) {
  // Without dates of its own, the edition runs from its first event's start to its last event's end.
  const span = ids.length ? await prisma.contest.aggregate({ where: { id: { in: ids } }, _min: { startDate: true }, _max: { endDate: true } }) : { _min: { startDate: null }, _max: { endDate: null } };
  const edition: Loose = { ...ed0, startDate: ed0.startDate || span._min.startDate, endDate: ed0.endDate || span._max.endDate };
  const [people, reviewRows, subDates, picks] = await Promise.all([
    L.topPeople(ids, 10),
    ids.length ? prisma.review.groupBy({ by: ['jurorId'], where: { contestId: { in: ids } }, _count: { _all: true } }) : [],
    ids.length ? prisma.$queryRaw<{ submittedAt: Date }[]>`SELECT submittedAt FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' LIMIT 200000` : [],
    // Accepted work with its makers: only from events whose decisions and entrants are public.
    L.figureRules(ids).then((r) => pictures(ids.filter((id) => !r.unnamed.has(id)))),
  ]);
  const from = edition.startDate ? new Date(edition.startDate) : subDates.reduce<Date | null>((m, s) => (!m || s.submittedAt < m ? s.submittedAt : m), null) || new Date();
  const to = new Date(Math.min(Date.now(), edition.endDate ? new Date(edition.endDate).getTime() : Date.now()));
  return {
    c: { title: edition.title, startDate: edition.startDate, endDate: edition.endDate, timezone: 'UTC', primaryWiki: '', logoUrl: edition.logoUrl || sr.logoUrl || null },
    open: true, final: true,
    winners: people.filter((p) => p.accepted).map((p, i) => ({ rank: i + 1, name: p.username, accepted: p.accepted, words: p.words })),
    wikis: wikiRows,
    nums: {
      participants: totals.participants, entries: totals.entries, accepted: totals.approved, words: totals.approvedWords,
      reviews: (reviewRows as Loose[]).reduce((n, x) => n + x._count._all, 0), reviewers: reviewRows.length, withAccepted: null,
      stand: totals.survival && totals.survival.checked ? Math.round((totals.survival.stand / totals.survival.checked) * 100) : null,
    },
    series: dailySeries(subDates.map((s) => s.submittedAt), from, to > from ? to : from),
    pictures: picks,
    events: ids.length,
  };
}
