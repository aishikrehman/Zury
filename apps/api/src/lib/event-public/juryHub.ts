// The reviewers' progress, and the "share out again" of the waiting entries (reviewService.rebalance).
import { prisma } from '@zury/db';
import { participation, review, assignment, audit, eventTypes, eventContext, registry } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';

const CLOSED = ['completed', 'archived', 'cancelled'];

/** Who may open /review-stats. */
export function reviewTeam(c: EventContext): boolean {
  const hidden = eventContext.hiddenFor(c.permissions, c.contest, c.settings);
  return (!hidden && ['reviewEvent', 'reviewAssignedEntry', 'manageEvent', 'manageJury', 'assignJury'].some((p) => c.permissions.has(p)))
    || c.scope.wikisWith('reviewAssignedEntry').length > 0;
}

export const takesEntries = (c: EventContext) => eventTypes.takesEntries(c.contest.type);

/** The hub's figures, or null when this person may not see the reviewers (or nobody reviews here). */
export async function juryHubData(c: EventContext, user: Loose | null): Promise<Loose | null> {
  const pp = participation.read(c.settings) as Loose;
  const members = await prisma.contestMembership.findMany({
    where: { contestId: c.contest.id, status: 'active' },
    include: { user: { select: { id: true, username: true } } },
    orderBy: [{ role: 'asc' }, { user: { username: 'asc' } }],
  });
  const roles = user ? members.filter((m) => m.user && m.user.id === user.id).map((m) => m.role) : [];
  const hasReviews = c.settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: c.contest.id }, take: 1 })) > 0;
  const seeJury = takesEntries(c) && hasReviews
    && ((pp.rules && pp.rules.stats === 'anyone') || roles.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => c.scope.permissions.has(p)));
  if (!seeJury) return null;
  const wiki = c.wikiScope?.wiki;
  const [jp, activity] = await Promise.all([review.progress(c.contest.id, { wiki }), review.juryActivity(c.contest.id, { wiki })]);
  // Reviewers who haven't reviewed anything yet are listed too, with zeros.
  const seen = new Set(activity.map((x) => x.id));
  for (const m of members) {
    if (m.role !== 'jury' || !m.user || seen.has(m.user.id) || (wiki && m.wiki && m.wiki !== wiki)) continue;
    seen.add(m.user.id);
    activity.push({ id: m.user.id, username: m.user.username, assigned: null, remaining: null, accepted: 0, rejected: 0, reviews: 0, lastAt: null, agreement: null, share: 0 });
  }
  // Days each reviewer reviewed on (in the event's time zone), and the entries each keeps under consideration now.
  const [revDays, held] = await Promise.all([
    prisma.review.findMany({ where: { contestId: c.contest.id, ...(wiki && { submission: { wiki } }) }, select: { jurorId: true, createdAt: true } }),
    prisma.submission.findMany({ where: { contestId: c.contest.id, ...(wiki && { wiki }), status: { notIn: ['approved', 'rejected', 'withdrawn', 'disqualified'] }, metadata: { contains: '"hold"' } }, select: { metadata: true } }),
  ]);
  let dayOf: Intl.DateTimeFormat;
  try { dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: c.contest.timezone || 'UTC' }); } catch { dayOf = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC' }); }
  const days = new Map<number, Set<string>>();
  for (const r of revDays) { const set = days.get(r.jurorId) || new Set<string>(); set.add(dayOf.format(r.createdAt)); days.set(r.jurorId, set); }
  const holding = new Map<number, number>();
  for (const s2 of held) { const h = review.holdOf(s2); if (h && h.byId) holding.set(Number(h.byId), (holding.get(Number(h.byId)) || 0) + 1); }
  // Overdue: given entries not reviewed past the event's due days. Busy now: the reviewer's own switch.
  const dueN = assignment.dueDays(c.eventSettings || c.settings);
  const lateBy = new Map<number, number>();
  if (dueN) {
    const openRows = await prisma.reviewAssignment.findMany({ where: { contestId: c.contest.id, createdAt: { lt: new Date(Date.now() - dueN * 864e5) }, submission: { status: { in: assignment.REVIEWABLE }, ...(wiki && { wiki }) } }, select: { jurorId: true, submission: { select: { reviews: { select: { jurorId: true } } } } } });
    for (const a of openRows) if (!a.submission.reviews.some((r) => r.jurorId === a.jurorId)) lateBy.set(a.jurorId, (lateBy.get(a.jurorId) || 0) + 1);
  }
  const busyNow = await assignment.busyIds(activity.map((x) => x.id));
  const roleOf: Record<string, string[]> = {};
  for (const m of members) if (m.user) (roleOf[m.user.username] ||= []).push(m.role);
  const assignedMode = ['assigned', 'equal', 'fixed'].includes(c.settings.reviewAssignment);
  const open = !CLOSED.includes(c.contest.status);
  return {
    jury: {
      progress: { waiting: jp.waiting, decided: jp.decided, approved: jp.approved, rejected: jp.rejected },
      activity: activity.map((j) => ({ id: j.id, username: j.username, assigned: j.assigned ?? null, remaining: j.remaining ?? null, reviews: j.reviews || 0, accepted: j.accepted || 0, rejected: j.rejected || 0, agreement: j.agreement ?? null, lastAt: j.lastAt || null, days: days.get(j.id)?.size || 0, holding: holding.get(j.id) || 0, overdue: lateBy.get(j.id) || 0, busy: busyNow.has(j.id), roles: (roleOf[j.username] || []).filter((r) => r !== 'jury').map((r) => ({ key: r, label: registry.EVENT_ROLES[r] ? registry.EVENT_ROLES[r].label : r })) })),
    },
    canRebalance: assignedMode && open && (c.permissions.has('assignJury') || c.permissions.has('manageAssignments')),
    canReviewHere: c.permissions.has('reviewEvent') && open,
  };
}

/** Takes back every unreviewed assignment and shares the waiting entries out again (reviews given stay). */
export async function rebalance({ actor, contest, settings, wiki = null, mode = 'share' }: Loose) {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, submission: { status: { in: assignment.REVIEWABLE }, ...(wiki && { wiki }) } },
    select: { id: true, jurorId: true, submissionId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  const pending = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId));
  const before = new Set(pending.map((a) => a.submissionId + ':' + a.jurorId));
  if (pending.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: pending.map((a) => a.id) } } });
  const r = await assignment.distribute({ actor, contest, settings, wiki, weigh: mode === 'equal' ? 'none' : 'done' });
  const after = await prisma.reviewAssignment.findMany({ where: { contestId: contest.id, submission: { status: { in: assignment.REVIEWABLE }, ...(wiki && { wiki }) } }, select: { submissionId: true, jurorId: true } });
  const moved = after.filter((a) => !before.has(a.submissionId + ':' + a.jurorId)).length;
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.rebalanced', entityType: 'Contest', entityId: contest.id, details: { mode, taken: pending.length, created: r.created, moved, unfilled: r.unfilled } });
  return { before: pending.length, created: r.created, moved, unfilled: r.unfilled };
}
