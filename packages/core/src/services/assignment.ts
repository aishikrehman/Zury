// Sharing entries out to reviewers.
import { prisma } from '@zury/db';
import * as audit from './audit';
import * as notifications from './notification';
import { RIGHTS_MAX_AGE_MS } from '../permissions/rights';
import type { Loose } from '../types';
const pathOf = (contest: Loose): string => contest.path || `/contest/${contest.id}`;

// Entries the jury can still decide on.
const REVIEWABLE = ['pending', 'validated', 'under_review'];

// Jury members who may review entries from this wiki: event-wide jury and that wiki's jury.
// Who may review a wiki's entries, by the event's choice of reviewers: its jury, the wiki's
// local admins (signed in to Zury, rights checked in the last week), and/or its participants.
async function jurorsFor(contestId: number, wiki: string, settings: Loose | null = null): Promise<number[]> {
  let who: string[] = ['jury'];
  try {
    if (settings && settings.reviewers) who = JSON.parse(settings.reviewers);
  } catch {
    /* the jury */
  }
  const notBlocked = { eventBlocks: { none: { contestId, liftedAt: null } } };
  const ids: number[] = [];
  const roles = [...(who.includes('jury') ? ['jury'] : []), ...(who.includes('participants') ? ['participant'] : [])];
  if (roles.length) {
    const rows = await prisma.contestMembership.findMany({
      where: { contestId, role: { in: roles }, status: 'active', OR: [{ role: 'participant' }, { wiki: { in: ['', wiki] } }], user: notBlocked },
      select: { userId: true },
    });
    ids.push(...rows.map((r) => r.userId));
  }
  if (who.includes('localAdmins')) {
    const admins = await prisma.userWikiRole.findMany({
      where: { wiki, rightName: 'sysop', verifiedAt: { gte: new Date(Date.now() - RIGHTS_MAX_AGE_MS) }, user: { status: 'active', ...notBlocked } },
      select: { userId: true },
    });
    ids.push(...admins.map((r) => r.userId));
  }
  return [...new Set(ids)];
}

/**
 * Gives every entry still waiting for the jury as many jury members as it
 * needs reviews, picking the least busy each time and never the entry's own
 * author. Existing assignments are kept. Returns { created, unfilled }.
 */
// ids: only these entries (new ones, when shared out automatically). actor: null when automatic.
// With "a set number each", nobody gets more than assignPerJuror.
// weigh: how busy each reviewer already counts as. 'assigned' (the default): every entry given to
// them. 'done': every entry they have been given or have reviewed, so whoever has done more gets
// fewer of the new ones (proportional). 'none': nobody, so the entries are split equally.
async function distribute({ actor, contest, settings, wiki, ids = null, exclude = [], weigh = 'assigned' }: Loose): Promise<{ created: number; unfilled: number }> {
  const required = Math.max(1, settings.requiredReviews || 1);
  const cap = settings.reviewAssignment === 'fixed' && settings.assignPerJuror > 0 ? settings.assignPerJuror : Infinity;
  const entries = await prisma.submission.findMany({
    where: { contestId: contest.id, status: { in: REVIEWABLE }, ...(wiki && { wiki }), ...(ids && { id: { in: ids } }) },
    orderBy: { id: 'asc' },
    select: { id: true, wiki: true, participantId: true, assignments: { select: { jurorId: true } }, reviews: { select: { jurorId: true } } },
  });
  let loads = new Map<number, number>();
  if (weigh === 'done') {
    const seen = new Set<string>();
    const [given, reviewed] = await Promise.all([
      prisma.reviewAssignment.findMany({ where: { contestId: contest.id }, select: { jurorId: true, submissionId: true } }),
      prisma.review.findMany({ where: { contestId: contest.id }, select: { jurorId: true, submissionId: true } }),
    ]);
    for (const x of [...given, ...reviewed]) {
      const k = x.jurorId + ':' + x.submissionId;
      if (seen.has(k)) continue;
      seen.add(k);
      loads.set(x.jurorId, (loads.get(x.jurorId) || 0) + 1);
    }
  } else if (weigh !== 'none') {
    loads = new Map((await prisma.reviewAssignment.groupBy({ by: ['jurorId'], where: { contestId: contest.id }, _count: { _all: true } })).map((r) => [r.jurorId, r._count._all] as [number, number]));
  }
  const jurorCache = new Map<string, number[]>();
  const data: { contestId: number; submissionId: number; jurorId: number; assignedById: number | null }[] = [];
  let unfilled = 0;
  const conflicts = new Set((await prisma.reviewConflict.findMany({ where: { contestId: contest.id }, select: { jurorId: true, participantId: true } })).map((c) => c.jurorId + ':' + c.participantId));
  const banned = new Set((await prisma.eventBlock.findMany({ where: { contestId: contest.id, liftedAt: null }, select: { userId: true } })).map((b) => b.userId));
  // Hardest to place first: entries with the fewest possible reviewers get theirs before the pool runs low.
  for (const e of entries) if (!jurorCache.has(e.wiki)) jurorCache.set(e.wiki, await jurorsFor(contest.id, e.wiki, settings));
  const roundJury = settings.roundJurors ? new Set<number>(settings.roundJurors) : null;
  if (roundJury) for (const [k, v] of jurorCache) jurorCache.set(k, v.filter((id) => roundJury.has(id)));
  const options = (e: { wiki: string; participantId: number }) => jurorCache.get(e.wiki)!.filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId)).length;
  entries.sort((x, y) => options(x) - options(y) || x.id - y.id);
  for (const e of entries) {
    if (banned.has(e.participantId)) continue;
    if (!jurorCache.has(e.wiki)) jurorCache.set(e.wiki, (await jurorsFor(contest.id, e.wiki, settings)).filter((id) => !roundJury || roundJury.has(id)));
    const taken = new Set([...e.assignments.map((a) => a.jurorId), ...e.reviews.map((r) => r.jurorId)]);
    let missing = required - taken.size;
    const pool = jurorCache.get(e.wiki)!.filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId) && !taken.has(id) && !exclude.includes(id) && (loads.get(id) || 0) < cap);
    while (missing > 0 && pool.length) {
      pool.sort((a, b) => (loads.get(a) || 0) - (loads.get(b) || 0) || a - b);
      const jurorId = pool.shift()!;
      data.push({ contestId: contest.id, submissionId: e.id, jurorId, assignedById: actor ? actor.id : null });
      loads.set(jurorId, (loads.get(jurorId) || 0) + 1);
      missing -= 1;
    }
    if (missing > 0) unfilled += 1;
  }
  if (data.length) await prisma.reviewAssignment.createMany({ data });
  // Each juror hears once how many entries came their way.
  const perJuror = new Map<number, number>();
  for (const d of data) perJuror.set(d.jurorId, (perJuror.get(d.jurorId) || 0) + 1);
  for (const [jurorId, n] of perJuror) {
    if (!actor || jurorId !== actor.id) await notifications.notify(jurorId, { kind: 'review.assigned', message: 'You have {n} new entries to review in {event}.', params: { n, event: contest.title }, link: `${pathOf(contest)}/review`, contestId: contest.id });
  }
  if (data.length || !ids) await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'assignments.distributed', entityType: 'Contest', entityId: contest.id, details: { created: data.length, unfilled, wiki: wiki || undefined, automatic: !actor || undefined } });
  return { created: data.length, unfilled };
}

// New entries go to reviewers right away when the event shares them out automatically.
async function autoAssign({ contest, settings, ids }: { contest: Loose; settings: Loose; ids: number[] }) {
  if (!ids.length || !settings.juryReviewEnabled || !['equal', 'fixed'].includes(settings.reviewAssignment)) return null;
  return distribute({ actor: null, contest, settings, wiki: null, ids });
}

export { REVIEWABLE, pathOf, jurorsFor, distribute, autoAssign };
