// One person's work across a series or an edition: per event their entries, how they were decided, words,
// rank and the reviews they gave.
import { prisma } from '@zury/db';
import { eventContext, participation } from '@zury/core';
import { leaderboard } from '../event-public/leaderboard';
import { publishedBoard } from '../event-public/resultsCopy';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const GROUP: Record<string, string> = { approved: 'accepted', rejected: 'rejected', disqualified: 'rejected', invalid: 'rejected', withdrawn: 'withdrawn' };
export const groupOf = (s: string) => GROUP[s] || 'pending';

export async function findPerson(username: string) {
  const name = String(username || '').replace(/_/g, ' ').trim();
  if (!name) return null;
  return prisma.user.findFirst({ where: { username: name, status: 'active' }, select: { id: true, username: true, homeWiki: true, avatarUrl: true, lastLoginAt: true } });
}

export async function inEvent({ contest, settings, person, showNotes }: { contest: Loose; settings: Loose; person: Loose; showNotes: boolean }) {
  const [entries, roles, reviewsGiven, board] = await Promise.all([
    prisma.submission.findMany({
      where: { contestId: contest.id, participantId: person.id, status: { not: 'withdrawn' } },
      orderBy: { submittedAt: 'desc' },
      select: { id: true, title: true, url: true, wiki: true, status: true, wordCount: true, submittedAt: true, reviews: { where: showNotes ? { comment: { not: '' } } : { id: -1 }, select: { comment: true, decision: true } } },
    }),
    prisma.contestMembership.findMany({ where: { contestId: contest.id, userId: person.id, status: 'active' }, select: { role: true, wiki: true, assignedAt: true } }),
    prisma.review.groupBy({ by: ['decision'], where: { contestId: contest.id, jurorId: person.id }, _count: { _all: true } }),
    publishedBoard(contest, settings, null).then((b) => b || leaderboard({ contest, settings, wiki: null })).catch(() => [] as Loose[]),
  ]);
  const count = (g: string) => entries.filter((e) => groupOf(e.status) === g).length;
  const words = (g?: string) => entries.filter((e) => !g || groupOf(e.status) === g).reduce((a, e) => a + (e.wordCount || 0), 0);
  const row = (board as Loose[]).find((r) => r.participantId === person.id);
  return {
    contest: { id: contest.id, title: contest.title, path: contest.path },
    path: contest.path || `/contest/${contest.id}`,
    roles: [...new Set(roles.map((r) => r.role))],
    since: roles.length ? roles.reduce((a, r) => (r.assignedAt < a ? r.assignedAt : a), roles[0].assignedAt) : null,
    entries: entries.map(({ reviews, ...e }) => ({ ...e, group: groupOf(e.status), notes: ['accepted', 'rejected'].includes(groupOf(e.status)) ? reviews.map((r) => r.comment) : [] })),
    totals: { entries: entries.length, accepted: count('accepted'), pending: count('pending'), rejected: count('rejected'), words: words(), wordsAccepted: words('accepted') },
    rank: row && (row.points || row.words || row.entries) ? row.rank : null,
    ranked: (board as Loose[]).length,
    reviews: { accept: reviewsGiven.find((r) => r.decision === 'accept')?._count._all || 0, reject: reviewsGiven.find((r) => r.decision === 'reject')?._count._all || 0 },
  };
}

// What the event itself keeps back from this viewer: anonymous or blind entrants before the results (unless it is
// oneself), how entries fare while hidden until results, the rank before the results are open, and reviewers'
// counts unless the event shows its reviewers to anyone.
function hideWhatTheEventHides(s: Loose, c: Loose, st: Loose, self: boolean) {
  const open = eventContext.resultsOpen(c, st);
  if (!open) s.rank = null;
  if (!self && !open && (st.anonymousParticipants || eventContext.blindOn(c, st))) {
    s.entries = [];
    s.roles = s.roles.filter((r: string) => r !== 'participant');
    s.totals = { entries: 0, accepted: 0, pending: 0, rejected: 0, words: 0, wordsAccepted: 0 };
  }
  if (!c.resultsPublishedAt && eventContext.hiddenMode(st)) {
    s.entries = s.entries.map((e: Loose) => (e.group === 'withdrawn' ? e : { ...e, status: 'pending', group: 'pending', notes: [] }));
    s.totals = { ...s.totals, accepted: 0, rejected: 0, pending: s.entries.length, wordsAccepted: 0 };
  }
  const rules = ((participation.read(st) as Loose).rules || {}) as Loose;
  if (!self && rules.stats !== 'anyone') s.reviews = { accept: 0, reject: 0 };
}

/** The person's events in the series (or the edition), each summed, and the totals; null when there is nothing. */
export async function personAcross({ series, edition, username, viewer }: { series: Loose; edition: Loose | null; username: string; viewer: Loose | null; lang?: string }) {
  const person = await findPerson(username);
  if (!person) return null;
  const editionIds = edition ? [edition.id] : (await prisma.edition.findMany({ where: { seriesId: series.id }, select: { id: true } })).map((e) => e.id);
  const contests = await prisma.contest.findMany({
    where: { deletedAt: null, ...(edition ? { editionId: edition.id } : { OR: [{ seriesId: series.id }, { editionId: { in: editionIds } }] }), visibility: 'public', status: { not: 'draft' } },
    include: { settings: true },
    orderBy: { startDate: 'desc' },
  });
  const showNotes = viewer?.id === person.id;
  const list: Loose[] = [];
  for (const c of contests) {
    const s: Loose = await inEvent({ contest: c, settings: c.settings || {}, person, showNotes });
    hideWhatTheEventHides(s, c, c.settings || {}, showNotes);
    if (s.entries.length || s.roles.length || s.reviews.accept || s.reviews.reject) list.push(s);
  }
  if (!list.length) return null;
  const sum = (k: string) => list.reduce((a, s) => a + s.totals[k], 0);
  return {
    person: { id: person.id, username: person.username, avatarUrl: person.avatarUrl, homeWiki: person.homeWiki },
    isSelf: viewer?.id === person.id,
    data: {
      events: list,
      totals: { events: list.length, entries: sum('entries'), accepted: sum('accepted'), pending: sum('pending'), rejected: sum('rejected'), words: sum('words'), wordsAccepted: sum('wordsAccepted') },
      reviews: { accept: list.reduce((a, s) => a + s.reviews.accept, 0), reject: list.reduce((a, s) => a + s.reviews.reject, 0) },
    },
  };
}
