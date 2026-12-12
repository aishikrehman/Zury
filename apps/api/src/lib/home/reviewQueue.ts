import { prisma } from '@zury/db';
import { review, assignment } from '@zury/core';
import { eventPath } from './cards';
import { flagsOf } from './dash';
import { CONTEST_TYPES } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const DAY = 86400000;
const OVER = ['completed', 'archived', 'cancelled'];
const CONTEST = { id: true, title: true, type: true, status: true, path: true, endDate: true, reviewDeadline: true, timezone: true, settings: true } as const;

async function juryEventsFor(userId: number) {
  const memberships: { contestId: number; contest: Loose; wiki: string }[] = await prisma.contestMembership.findMany({
    where: { userId, role: 'jury', status: 'active', contest: { deletedAt: null, status: { notIn: OVER } } },
    select: { contestId: true, wiki: true, contest: { select: CONTEST } },
  });
  const scoped = await prisma.scopeRole.findMany({ where: { userId, role: 'jury', appliesToChildren: true }, select: { seriesId: true, editionId: true } });
  if (scoped.length) {
    const seriesIds = scoped.map((s) => s.seriesId).filter((x): x is number => !!x);
    const editionIds = scoped.map((s) => s.editionId).filter((x): x is number => !!x);
    const below = await prisma.contest.findMany({
      where: { deletedAt: null, status: { notIn: OVER }, OR: [{ editionId: { in: editionIds } }, { seriesId: { in: seriesIds } }, { editionOf: { seriesId: { in: seriesIds } } }] },
      select: CONTEST,
    });
    const have = new Set(memberships.map((m) => m.contestId));
    for (const c of below) if (!have.has(c.id)) memberships.push({ contestId: c.id, contest: c, wiki: '' });
  }
  const byContest = new Map<number, { contest: Loose; wikis: string[] }>();
  for (const m of memberships) {
    const entry = byContest.get(m.contestId) || { contest: m.contest, wikis: [] };
    entry.wikis.push(m.wiki || '');
    byContest.set(m.contestId, entry);
  }
  const events: Loose[] = [];
  for (const { contest, wikis } of byContest.values()) {
    const all = wikis.includes('') ? null : wikis;
    const q = await review.queue({ contestId: contest.id, settings: contest.settings || {}, jurorId: userId, wikis: all });
    events.push({ contest, path: eventPath(contest), remaining: q.remaining, reviewed: q.reviewedByMe, wikis: all });
  }
  return events.sort((x, y) => y.remaining - x.remaining);
}

async function targetsFor(uid: number, contests: Loose[]) {
  const list = contests.slice(0, 12);
  const ids = list.map((c) => c.id);
  if (!ids.length) return null;
  const now = Date.now();
  const open = { contestId: { in: ids }, status: { notIn: ['draft', 'withdrawn'] } };
  const [given, doneRows, week, allRows, mineRows] = await Promise.all([
    prisma.reviewAssignment.groupBy({ by: ['contestId'], where: { jurorId: uid, contestId: { in: ids } }, _count: { _all: true } }),
    prisma.reviewAssignment.groupBy({ by: ['contestId'], where: { jurorId: uid, contestId: { in: ids }, submission: { reviews: { some: { jurorId: uid } } } }, _count: { _all: true } }),
    prisma.review.count({ where: { jurorId: uid, createdAt: { gte: new Date(now - 7 * DAY) } } }),
    prisma.submission.groupBy({ by: ['contestId'], where: open, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['contestId'], where: { ...open, reviews: { some: { jurorId: uid } } }, _count: { _all: true } }),
  ]);
  const n = (rows: { contestId: number; _count: { _all: number } }[], id: number) => (rows.find((r) => r.contestId === id) || { _count: { _all: 0 } })._count._all;
  const perDay = Math.round((week / 7) * 10) / 10;
  const targets = list
    .map((contest) => (n(given, contest.id) ? { contest, given: n(given, contest.id), done: n(doneRows, contest.id) } : { contest, given: n(allRows, contest.id), done: n(mineRows, contest.id) }))
    .filter((x) => x.given)
    .map((x) => {
      const left = Math.max(0, x.given - x.done);
      const by = x.contest.reviewDeadline || x.contest.endDate;
      const end = by ? new Date(by).getTime() : null;
      const daysLeft = end && end > now ? Math.max(1, Math.ceil((end - now) / DAY)) : null;
      const need = left && daysLeft ? Math.ceil(left / daysLeft) : 0;
      return { title: x.contest.title, path: eventPath(x.contest), given: x.given, done: x.done, left, days: perDay ? Math.ceil(left / perDay) : null, daysLeft, need, behind: !!(need && perDay < need) };
    });
  return { targets, week, perDay };
}

export async function myQueue(userId: number, startToday: Date) {
  const events = await juryEventsFor(userId);
  const ids = events.map((e) => e.contest.id);
  const now = Date.now();
  const since30 = new Date(startToday.getTime() - 29 * DAY);
  const running = events.filter((e) => !OVER.includes(e.contest.status)).map((e) => e.contest.id);
  const [mine, byEvent, totals, appeals, recent] = await Promise.all([
    prisma.review.findMany({ where: { jurorId: userId, createdAt: { gte: since30 } }, select: { createdAt: true } }),
    prisma.review.groupBy({ by: ['contestId', 'decision'], where: { jurorId: userId, contestId: { in: ids } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: ids }, status: { not: 'withdrawn' } }, _count: { _all: true } }),
    prisma.appeal.groupBy({ by: ['contestId'], where: { contestId: { in: ids }, status: 'open' }, _count: { _all: true } }),
    prisma.submission.findMany({ where: { contestId: { in: running }, status: { not: 'withdrawn' }, metadata: { contains: '"watch"' } }, orderBy: { updatedAt: 'desc' }, take: 300, select: { id: true, title: true, status: true, metadata: true, contestId: true } }),
  ]);
  const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const perDay = Array.from({ length: 30 }, (_, i) => ({ at: ymd(new Date(since30.getTime() + i * DAY)), n: 0 }));
  for (const r of mine) { const i = Math.floor((r.createdAt.getTime() - since30.getTime()) / DAY); if (perDay[i]) perDay[i].n += 1; }
  let streak = 0;
  for (let i = perDay.length - 1; i >= 0 && perDay[i].n; i -= 1) streak += 1;
  const weekAgo = new Date(startToday.getTime() - 6 * DAY);
  const count = (rows: { _count: { _all: number } }[]) => rows.reduce((a, g) => a + g._count._all, 0);
  const stats = {
    waiting: events.reduce((a, e) => a + e.remaining, 0),
    today: mine.filter((r) => r.createdAt >= startToday).length,
    week: mine.filter((r) => r.createdAt >= weekAgo).length,
    accepted: count(byEvent.filter((g) => g.decision === 'accept')),
    rejected: count(byEvent.filter((g) => g.decision === 'reject')),
    other: count(byEvent.filter((g) => !['accept', 'reject'].includes(g.decision))),
    perDay, streak,
  };
  const DECIDED = ['approved', 'rejected', 'disqualified'];
  const mineOpen = await prisma.reviewAssignment.findMany({ where: { jurorId: userId, contestId: { in: running }, submission: { status: { in: review.REVIEWABLE as string[] }, reviews: { none: { jurorId: userId } } } }, select: { contestId: true, createdAt: true } });
  const dueOf = (e: Loose) => {
    const days = assignment.dueDays(e.contest.settings);
    if (!days) return { overdue: 0, nextDue: null as Date | null };
    const mine = mineOpen.filter((a) => a.contestId === e.contest.id);
    const ahead = mine.map((a) => assignment.dueAt(a.createdAt, days)!).filter((d) => d.getTime() >= now).sort((x, y) => x.getTime() - y.getTime());
    return { overdue: mine.filter((a) => assignment.overdue(a.createdAt, days, now)).length, nextDue: ahead[0] || null };
  };
  const cards = events.map((e) => {
    const id = e.contest.id;
    const t = totals.filter((g) => g.contestId === id);
    const end = e.contest.endDate ? new Date(e.contest.endDate).getTime() : null;
    return {
      id, title: e.contest.title, type: e.contest.type, typeLabel: CONTEST_TYPES[e.contest.type] || e.contest.type, path: e.path, wikis: e.wikis, remaining: e.remaining, reviewed: e.reviewed,
      mineAccept: count(byEvent.filter((g) => g.contestId === id && g.decision === 'accept')),
      mineReject: count(byEvent.filter((g) => g.contestId === id && g.decision === 'reject')),
      total: count(t), decided: count(t.filter((g) => DECIDED.includes(g.status))),
      appeals: appeals.find((g) => g.contestId === id)?._count._all || 0,
      daysLeft: end && end > now ? Math.ceil((end - now) / DAY) : null,
      finished: OVER.includes(e.contest.status),
      ...dueOf(e),
    };
  });
  const byId = new Map(cards.map((e) => [e.id, e]));
  const patrol = recent.map((s) => ({ s, flags: flagsOf(s), ev: byId.get(s.contestId) })).filter((x) => x.flags.length && x.ev).slice(0, 20)
    .map((x) => ({ id: x.s.id, title: x.s.title, flags: x.flags, eventTitle: x.ev!.title, path: x.ev!.path }));
  const appealList = cards.filter((e) => e.appeals && !e.finished).map((e) => ({ eventTitle: e.title, n: e.appeals, path: e.path }));
  const reviewing = await targetsFor(userId, events.filter((e) => !OVER.includes(e.contest.status)).map((e) => e.contest));
  const heldRows = running.length ? await prisma.submission.findMany({ where: { contestId: { in: running }, status: { in: ['pending', 'validated', 'under_review'] }, metadata: { contains: `"byId":${userId}` } }, select: { id: true, title: true, contestId: true, metadata: true }, take: 50 }) : [];
  const evById = new Map(events.map((e) => [e.contest.id, e]));
  const held = heldRows.flatMap((r) => {
    const h = review.holdOf(r);
    const ev = evById.get(r.contestId);
    if (!h || Number(h.byId) !== userId || !ev) return [];
    return [{ id: r.id, title: r.title, path: ev.path, eventTitle: ev.contest.title, until: h.until || null }];
  });
  return { events: cards, stats, patrol, appealList, reviewing, held };
}
