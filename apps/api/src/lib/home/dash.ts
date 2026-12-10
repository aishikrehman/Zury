// The dashboard's data. Dates and texts in the page's language are made
// by the page; here are the facts.
import type { FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { submission, participation } from '@zury/core';
import { CARD_SELECT } from './cards';
import { month } from './calendar';
import { eventProject } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 86400000;

/** A person's events with all their roles in each, newest first. */
export async function listForUser(userId: number, { publicOnly = false } = {}) {
  const memberships = await prisma.contestMembership.findMany({
    where: { userId, status: 'active', contest: publicOnly ? { visibility: 'public', status: { not: 'draft' }, deletedAt: null } : { deletedAt: null } },
    include: { contest: { select: CARD_SELECT } },
    orderBy: { contest: { startDate: 'desc' } },
  });
  const by = new Map<number, { contest: Loose; roles: string[] }>();
  for (const m of memberships) {
    if (!by.has(m.contestId)) by.set(m.contestId, { contest: m.contest as Loose, roles: [] });
    const roles = by.get(m.contestId)!.roles;
    if (!roles.includes(m.role)) roles.push(m.role);
  }
  return [...by.values()];
}

/** Events hidden until their results. */
export async function hiddenEventIds(): Promise<number[]> {
  const rows = await prisma.contest.findMany({ where: { resultsPublishedAt: null, deletedAt: null, settings: { participation: { contains: '"hidden":"on"' } } }, select: { id: true } });
  return rows.map((r) => r.id);
}

const HIDDEN_AS_WAITING = ['approved', 'rejected', 'disqualified', 'under_review', 'appealed'];
const maskStatus = (st: string) => (HIDDEN_AS_WAITING.includes(st) ? 'pending' : st);
export const MINE_SORTS: Record<string, Loose> = { newest: { submittedAt: 'desc' }, oldest: { submittedAt: 'asc' }, title: { title: 'asc' }, words: { wordCount: { sort: 'desc', nulls: 'last' } } };

/** One's entries. */
export async function listMine(userId: number, { status = '', contestId = null as number | null, q = '', sort = 'newest' } = {}) {
  const base: Loose = { participantId: userId, contest: { deletedAt: null } };
  const hiddenIds = await hiddenEventIds();
  const shownBase = hiddenIds.length ? { ...base, contestId: { notIn: hiddenIds } } : base;
  const decidedFilter = HIDDEN_AS_WAITING.includes(status) && hiddenIds.length;
  const where: Loose = { ...(decidedFilter ? shownBase : base), ...(submission.STATUSES.includes(status) && { status }), ...(contestId && { contestId }), ...(q && { title: { contains: q } }) };
  if (!contestId) {
    where.OR = [
      { contest: { deletedAt: null, status: { in: ['published', 'upcoming', 'active', 'paused', 'submission_closed', 'under_review'] } } },
      { status: { in: ['rejected', 'disqualified', 'appealed'] } },
      { reviews: { some: { comment: { not: '' } } } },
    ];
  }
  const [items, byStatus, words] = await Promise.all([
    prisma.submission.findMany({
      where,
      orderBy: [MINE_SORTS[sort] || MINE_SORTS.newest, { id: 'desc' }],
      take: 500,
      select: { id: true, contestId: true, title: true, url: true, wiki: true, status: true, wordCount: true, submittedAt: true, contest: { select: { id: true, title: true, status: true, path: true, settings: { select: { participation: true, wordCountEnabled: true, rankBy: true } } } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { createdAt: 'asc' } } },
    }),
    prisma.submission.groupBy({ by: ['status'], where: base, _count: { _all: true } }),
    prisma.submission.aggregate({ where: { ...shownBase, status: 'approved' }, _sum: { wordCount: true } }),
  ]);
  let counts: Record<string, number> = Object.fromEntries(byStatus.map((g) => [g.status, g._count._all]));
  if (hiddenIds.length) {
    const hid = new Set(hiddenIds);
    for (const it of items as Loose[]) if (hid.has(it.contestId)) { it.status = maskStatus(it.status); it.reviews = []; }
    const inHidden = await prisma.submission.groupBy({ by: ['status'], where: { ...base, contestId: { in: hiddenIds } }, _count: { _all: true } });
    for (const g of inHidden) { if (!HIDDEN_AS_WAITING.includes(g.status)) continue; counts[g.status] -= g._count._all; counts.pending = (counts.pending || 0) + g._count._all; }
    counts = Object.fromEntries(Object.entries(counts).filter(([, n]) => n > 0));
  }
  return { items: items as Loose[], counts, total: Object.values(counts).reduce((a, b) => a + b, 0), approvedWords: words._sum.wordCount || 0 };
}

// Patrol marks (deleted, redirected, moved, much shorter articles).
export function flagsOf(s: { metadata?: string | null }): string[] {
  let m: Loose = {};
  try { m = JSON.parse(s.metadata || '{}') || {}; } catch { m = {}; }
  const w = m.watch || {};
  const out: string[] = [];
  if (['deleted', 'redirect', 'moved'].includes(w.state) && !(w.seen && w.seen[w.state])) out.push(w.state);
  if (w.shrunk) out.push('shrunk');
  if (w.grew && !(w.seen && w.seen.grew)) out.push('grew');
  return out;
}

const brief = (c: Loose) => ({ id: c.id, title: c.title, path: c.path || `/contest/${c.id}`, status: c.status, timezone: c.timezone, primaryWiki: c.primaryWiki });

// Ready to submit, deadlines, my numbers, appeals I can make, my streak, certificates and my goal.
async function extras(user: Loose, myEvents: { contest: Loose; roles: string[] }[]) {
  const uid = user.id;
  const now = Date.now();
  const live = myEvents.filter((e) => ['active', 'submission_closed', 'under_review', 'results_pending'].includes(e.contest.status));
  const ready = myEvents
    .filter((e) => e.roles.includes('participant') && e.contest.status === 'active' && ['writing', 'editathon'].includes(e.contest.type))
    .slice(0, 4)
    .map((e) => ({ contest: brief(e.contest), src: `/api/events/${e.contest.id}/submit/mine` }));
  const at = (d: unknown) => (d ? new Date(d as string).getTime() : null);
  const countdowns: Loose[] = [];
  for (const e of live) {
    const c = e.contest;
    const add = (kind: string, when: number | null) => { if (when && when > now) countdowns.push({ contest: brief(c), kind, at: new Date(when).toISOString() }); };
    if (e.roles.includes('participant')) add('submit', at(c.submissionDeadline) || at(c.endDate));
    if (e.roles.includes('participant')) add('appeal', at(c.appealDeadline));
  }
  countdowns.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

  const decided = await prisma.submission.groupBy({ by: ['status'], where: { participantId: uid, status: { in: ['approved', 'rejected', 'disqualified'] }, contest: { deletedAt: null } }, _count: { _all: true } });
  const nOf = (s: string) => (decided.find((r) => r.status === s) || { _count: { _all: 0 } })._count._all;
  const acc = nOf('approved'); const rej = nOf('rejected') + nOf('disqualified');
  const rate = acc + rej ? Math.round((acc / (acc + rej)) * 100) : null;
  const rankIds = myEvents.filter((e) => e.roles.includes('participant') && e.contest.status !== 'draft').slice(0, 6).map((e) => e.contest.id as number);
  const rankRows = rankIds.length ? await prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: rankIds }, status: 'approved' }, _sum: { wordCount: true }, _count: { _all: true } }) : [];
  const ranks = rankIds.map((cid) => {
    const rows = rankRows.filter((r) => r.contestId === cid).sort((a, b) => (b._sum.wordCount || 0) - (a._sum.wordCount || 0) || b._count._all - a._count._all);
    const i = rows.findIndex((r) => r.participantId === uid);
    if (i < 0) return null;
    const ev = myEvents.find((e) => e.contest.id === cid)!;
    return { contest: brief(ev.contest), place: i + 1, of: rows.length, words: rows[i]._sum.wordCount || 0, accepted: rows[i]._count._all };
  }).filter(Boolean).sort((a, b) => a!.place - b!.place).slice(0, 4);

  const rejected = await prisma.submission.findMany({
    where: { participantId: uid, status: { in: ['rejected', 'disqualified'] }, appeals: { none: {} }, contest: { deletedAt: null, status: { notIn: ['archived', 'cancelled', 'draft'] } } },
    orderBy: { updatedAt: 'desc' }, take: 20,
    select: { id: true, title: true, contestId: true, contest: { select: { id: true, title: true, path: true, appealDeadline: true } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { updatedAt: 'desc' }, take: 1 } },
  });
  const settingsRows = rejected.length ? await prisma.contestSettings.findMany({ where: { contestId: { in: [...new Set(rejected.map((s) => s.contestId))] } }, select: { contestId: true, appealsEnabled: true } }) : [];
  const appealsOn = new Set(settingsRows.filter((s) => s.appealsEnabled).map((s) => s.contestId));
  const appealable = rejected
    .filter((s) => appealsOn.has(s.contestId) && (!s.contest.appealDeadline || new Date(s.contest.appealDeadline).getTime() > now))
    .slice(0, 5)
    .map((s) => ({ id: s.id, title: s.title, contest: { id: s.contest.id, title: s.contest.title, path: s.contest.path || `/contest/${s.contest.id}` }, comment: s.reviews[0] ? s.reviews[0].comment : '', until: s.contest.appealDeadline }));

  const since = new Date(now - 84 * DAY);
  const [subDays, revDays] = await Promise.all([
    prisma.submission.findMany({ where: { OR: [{ participantId: uid }, { submittedById: uid }], submittedAt: { gte: since } }, select: { submittedAt: true } }),
    prisma.review.findMany({ where: { jurorId: uid, createdAt: { gte: since } }, select: { createdAt: true } }),
  ]);
  const days = new Map<string, number>();
  for (const d of [...subDays.map((x) => x.submittedAt), ...revDays.map((x) => x.createdAt)]) {
    if (!d) continue;
    const k = new Date(d).toISOString().slice(0, 10);
    days.set(k, (days.get(k) || 0) + 1);
  }
  const key = (t: number) => new Date(t).toISOString().slice(0, 10);
  let current = 0;
  for (let t = days.has(key(now)) ? now : now - DAY; days.has(key(t)); t -= DAY) current++;
  let best = 0; let run = 0;
  const cells: { day: string; n: number }[] = [];
  for (let i = 83; i >= 0; i--) {
    const k = key(now - i * DAY);
    const n = days.get(k) || 0;
    run = n ? run + 1 : 0; best = Math.max(best, run);
    cells.push({ day: k, n });
  }
  const streak = { current, best, active: days.size, cells };

  const certificates = (await prisma.certificateIssue.findMany({ where: { userId: uid, contest: { deletedAt: null } }, orderBy: { issuedAt: 'desc' }, take: 60, select: { kind: true, facts: true, issuedAt: true, contest: { select: { id: true, title: true, path: true } } } }))
    .map((c) => {
      let f: Loose = {};
      try { f = JSON.parse(c.facts || '{}'); } catch { f = {}; }
      return { contest: { id: c.contest.id, title: c.contest.title, path: c.contest.path || `/contest/${c.contest.id}` }, kind: c.kind, accepted: f.accepted || 0, reviews: f.reviews || 0, sessions: f.sessions || 0, issuedAt: c.issuedAt };
    });

  let goal: Loose | null = null;
  try { goal = JSON.parse(user.uiPrefs || '{}').goal || null; } catch { goal = null; }
  if (goal && (goal.words || goal.articles)) {
    const d = new Date(now);
    const from = goal.period === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1)) : goal.period === 'all' ? null : new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const to = goal.period === 'month' ? new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)) : goal.period === 'all' ? null : new Date(Date.UTC(d.getUTCFullYear() + 1, 0, 1));
    const got = await prisma.submission.aggregate({ where: { participantId: uid, status: 'approved', ...(from && { submittedAt: { gte: from } }) }, _sum: { wordCount: true }, _count: { _all: true } });
    const pace = from && to ? Math.min(1, (now - from.getTime()) / (to.getTime() - from.getTime())) : null;
    goal = { ...goal, words: Number(goal.words) || 0, articles: Number(goal.articles) || 0, gotWords: got._sum.wordCount || 0, gotArticles: got._count._all, pace };
  } else goal = null;

  return { goal, ready, countdowns: countdowns.slice(0, 6), myNumbers: { rate, accepted: acc, rejected: rej, ranks }, appealable, streak, certificates };
}

export async function dashboard(req: FastifyRequest, query: Loose, pendingFor: (req: FastifyRequest) => Promise<Loose | null>) {
  const user = req.user as Loose;
  const uid = user.id as number;
  const canSeePending = req.permissions.has('manageAnyEvent');
  const [myEvents, submissionCount, calendar, pendingWikis] = await Promise.all([
    listForUser(uid),
    prisma.submission.count({ where: { participantId: uid, contest: { deletedAt: null } } }),
    month(query.month, { memberships: { some: { userId: uid, status: 'active' } } }),
    canSeePending ? prisma.contestWiki.findMany({ where: { status: 'pending', contest: { deletedAt: null } }, include: { contest: { select: { id: true, title: true, path: true } } }, orderBy: { createdAt: 'asc' }, take: 20 }) : [],
  ]);
  const inEvents = new Set(myEvents.map((e) => e.contest.id));
  const langCode = user.preferredLanguage || String(user.homeWiki || '').replace(/(wiki|wiktionary|wikibooks|wikisource|wikiquote|wikivoyage|wikinews|wikiversity)$/, '') || 'en';
  const inLang = (w: string | null | undefined) => (w || '').startsWith(langCode) && ['wiki', 'wikisource', 'wiktionary', 'wikibooks', 'wikiquote', 'wikivoyage', 'wikinews', 'wikiversity'].includes((w || '').slice(langCode.length));
  const mineFilters = {
    status: submission.STATUSES.includes(query.status) ? String(query.status) : '',
    contestId: Number.parseInt(query.event, 10) || null,
    q: typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '',
    sort: Object.keys(MINE_SORTS).includes(query.sort) ? String(query.sort) : 'newest',
  };
  const orgIds = myEvents.filter((e) => e.roles.includes('organizer')).map((e) => e.contest.id as number).slice(0, 30);
  const briefSel = { select: { id: true, title: true, status: true, contest: { select: { id: true, title: true, path: true } } }, orderBy: { submittedAt: 'desc' as const }, take: 200 };
  const day = new Date(Date.now() - DAY);
  const openEvents = myEvents.filter((e) => !['archived', 'cancelled'].includes(e.contest.status));
  const runIds = openEvents.map((e) => e.contest.id as number).slice(0, 80);
  const hiddenIds = await hiddenEventIds();
  const [approvals, suggestedRows, flaggedRows, mine, [myWaiting, myRejected], [todayRows, waitRows, peopleRows, pubRows], extra, notableRows] = await Promise.all([
    pendingFor(req).catch(() => null),
    prisma.contest.findMany({ where: { deletedAt: null, visibility: 'public', status: { in: ['active', 'upcoming', 'published'] } }, select: { id: true, title: true, path: true, status: true, approval: true, primaryWiki: true, startDate: true, endDate: true, timezone: true, wikis: { select: { wiki: true } } }, orderBy: [{ endDate: 'asc' }], take: 60 }).catch(() => []),
    orgIds.length ? prisma.submission.findMany({ where: { contestId: { in: orgIds }, status: { not: 'withdrawn' }, metadata: { contains: '"watch"' } }, select: { contestId: true, metadata: true } }) : [],
    listMine(uid, mineFilters),
    Promise.all([
      prisma.submission.findMany({ where: { participantId: uid, status: { in: ['pending', 'validated', 'under_review', 'appealed'] }, contest: { deletedAt: null } }, ...briefSel }),
      prisma.submission.findMany({ where: { participantId: uid, status: { in: ['rejected', 'disqualified', 'invalid'] }, contest: { deletedAt: null }, contestId: { notIn: hiddenIds } }, ...briefSel }),
    ]),
    runIds.length ? Promise.all([
      prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, submittedAt: { gte: day } }, _count: { _all: true } }),
      prisma.submission.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, status: { in: ['pending', 'validated', 'under_review'] } }, _count: { _all: true } }),
      prisma.contestMembership.groupBy({ by: ['contestId'], where: { contestId: { in: runIds }, role: 'participant', status: 'active' }, _count: { _all: true } }),
      prisma.contest.findMany({ where: { id: { in: runIds } }, select: { id: true, resultsPublishedAt: true } }),
    ]) : [[], [], [], []] as Loose[][],
    extras(user, myEvents),
    prisma.submission.findMany({
      where: { participantId: uid, contest: { deletedAt: null, status: 'active' }, contestId: { notIn: hiddenIds }, OR: [{ status: 'rejected' }, { status: 'approved', reviews: { some: { comment: { not: '' } } } }] },
      orderBy: { updatedAt: 'desc' }, take: 8,
      select: { title: true, status: true, contest: { select: { title: true, path: true, id: true } }, reviews: { where: { comment: { not: '' } }, select: { comment: true }, orderBy: { updatedAt: 'desc' }, take: 1 } },
    }),
  ]);
  const suggested = (suggestedRows as Loose[])
    .filter((ev) => !inEvents.has(ev.id) && (!ev.approval || ev.approval === 'approved'))
    .filter((ev) => inLang(ev.primaryWiki) || (ev.wikis || []).some((w: Loose) => inLang(w.wiki)) || (ev.wikis || []).length > 1)
    .sort((x, y) => Number(y.status === 'active') - Number(x.status === 'active'))
    .slice(0, 6);
  const patrolBy = new Map<number, number>();
  for (const r of flaggedRows as Loose[]) if (flagsOf(r).length) patrolBy.set(r.contestId, (patrolBy.get(r.contestId) || 0) + 1);
  const patrol = myEvents.filter((e) => patrolBy.has(e.contest.id)).map((e) => ({ contest: brief(e.contest), n: patrolBy.get(e.contest.id) }));
  const countOf = (rows: Loose[], id: number) => (rows.find((r) => r.contestId === id) || { _count: { _all: 0 } })._count._all;
  const published = new Map((pubRows as Loose[]).map((r) => [r.id, r.resultsPublishedAt]));
  const LIVE = ['published', 'upcoming', 'active', 'submission_closed', 'paused'];
  const ORDER = ['live', 'review', 'results', 'draft'];
  const running = openEvents.filter((e) => runIds.includes(e.contest.id)).map((e) => {
    const c = e.contest;
    const waiting = countOf(waitRows as Loose[], c.id);
    const tags: string[] = [];
    const staff = e.roles.some((x) => x !== 'participant');
    if (LIVE.includes(c.status)) tags.push('live');
    if (staff && (waiting || c.status === 'under_review')) tags.push('review');
    if (staff && !['draft', 'completed'].includes(c.status) && !published.get(c.id)) tags.push('results');
    if (c.status === 'draft') tags.push('draft');
    return { contest: brief(c), endDate: c.endDate, roles: e.roles, tags, today: countOf(todayRows as Loose[], c.id), waiting, people: countOf(peopleRows as Loose[], c.id) };
  }).filter((r) => r.tags.length && r.contest.status !== 'completed')
    .sort((a, b) => Math.min(...a.tags.map((x) => ORDER.indexOf(x)), 9) - Math.min(...b.tags.map((x) => ORDER.indexOf(x)), 9) || new Date(b.endDate || 0).getTime() - new Date(a.endDate || 0).getTime());
  // Entries one may still take back: the event allows it and their review has not started (submission.reviewStartedIds).
  const open = mine.items.filter((s) => submission.WITHDRAWABLE.includes(s.status) && !['completed', 'archived', 'cancelled'].includes(s.contest.status)
    && ['participant', 'both'].includes(String((participation.read(s.contest.settings || {}) as Loose).rules?.withdraw)));
  const openIds = open.map((s) => s.id);
  const started = await submission.reviewStartedIds(openIds);
  const canWithdraw = new Set<number>(openIds.filter((id) => !started.has(id)));
  const wordsOn = (s: Loose | null | undefined) => !!(s && (s.wordCountEnabled || ['words', 'both'].includes(s.rankBy)));
  const organizersOnly = (s: Loose | null | undefined) => String((s && s.participation) || '').includes('"submitVia":"organizers"');
  return {
    ...extra,
    running,
    notable: notableRows.map((x) => ({ title: x.title, status: x.status, contest: { id: x.contest.id, title: x.contest.title, path: x.contest.path || `/contest/${x.contest.id}` }, comment: x.reviews[0] ? x.reviews[0].comment : '' })),
    mine: {
      counts: mine.counts, total: mine.total, approvedWords: mine.approvedWords,
      items: mine.items.map((s) => ({ id: s.id, contestId: s.contestId, title: s.title, url: s.url, status: s.status, wordCount: s.wordCount, submittedAt: s.submittedAt, reviews: s.reviews, canWithdraw: canWithdraw.has(s.id), contest: { id: s.contest.id, title: s.contest.title, status: s.contest.status, path: s.contest.path || `/contest/${s.contest.id}`, words: wordsOn(s.contest.settings), organizersOnly: organizersOnly(s.contest.settings) } })),
    },
    filters: mineFilters,
    withdrawable: submission.WITHDRAWABLE,
    patrol,
    approvals,
    suggested: suggested.map((c) => ({ projColor: eventProject(c).color, projIcon: eventProject(c).icon, id: c.id, title: c.title, path: c.path || `/contest/${c.id}`, status: c.status, primaryWiki: c.primaryWiki, startDate: c.startDate, endDate: c.endDate, timezone: c.timezone, wikis: c.wikis })),
    myEventsCount: myEvents.length,
    organizing: myEvents.filter((e) => e.roles.includes('organizer')).length,
    juryCount: myEvents.filter((e) => e.roles.includes('jury')).length,
    submissionCount,
    calendar,
    pendingWikis: (pendingWikis as Loose[]).map((w) => ({ wiki: w.wiki, createdAt: w.createdAt, contest: { id: w.contest.id, title: w.contest.title, path: w.contest.path || `/contest/${w.contest.id}` } })),
    glance: { myWaiting: myWaiting.map((s) => ({ id: s.id, title: s.title, contest: { title: s.contest.title, path: s.contest.path || `/contest/${s.contest.id}` } })), myRejected: myRejected.map((s) => ({ id: s.id, title: s.title, contest: { title: s.contest.title, path: s.contest.path || `/contest/${s.contest.id}` } })) },
  };
}
