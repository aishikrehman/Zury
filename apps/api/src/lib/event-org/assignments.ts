// The assignments page: each reviewer's load, the entries waiting with who has them, handing entries out
// by hand or shared out, taking them back, and conflicts of interest. Sharing out itself is @zury/core's assignment.distribute.
import crypto from 'node:crypto';
import { prisma, Prisma } from '@zury/db';
import { audit, notification, review, assignment, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';

export class AssignError extends Error {}
const REVIEWABLE = review.REVIEWABLE as string[];
const pathOf = (c: Loose) => c.path || `/contest/${c.id}`;

/** Each reviewer's load and the entries still waiting with who has them; wiki limits both to one wiki. */
export async function overview({ contestId, settings, wiki }: { contestId: number; settings: Loose; wiki?: string | null }) {
  const required = Math.max(1, settings.requiredReviews || 1);
  // The reviewers, by the event's choice (jury, local admins, participants), with the wikis they review.
  const wikiList = wiki ? [wiki] : (await prisma.contestWiki.findMany({ where: { contestId, status: { not: 'pending' } }, select: { wiki: true } })).map((w) => w.wiki);
  const pool = new Map<number, string[]>();
  for (const w of wikiList) for (const id of await assignment.jurorsFor(contestId, w, settings)) pool.set(id, [...(pool.get(id) || []), w]);
  const people = await prisma.user.findMany({ where: { id: { in: [...pool.keys()] } }, select: { id: true, username: true, avatarUrl: true, profile: true } });
  // Each assigned entry is due within the event's days (if it has them); open ones past it are overdue.
  const days = assignment.dueDays(settings);
  const now = Date.now();
  const lastReview = new Map((await prisma.review.groupBy({ by: ['jurorId'], where: { contestId }, _max: { updatedAt: true } })).map((r) => [r.jurorId, r._max.updatedAt]));
  const jurors = new Map(people.map((u) => [u.id, { id: u.id, username: u.username, avatarUrl: u.avatarUrl, wikis: pool.get(u.id)!.length === wikiList.length && wikiList.length > 1 ? [''] : pool.get(u.id)!, assigned: 0, reviewed: 0, overdue: 0, lastAt: lastReview.get(u.id) || null, busy: assignment.busyOf(u.profile) }]));
  const assignments = await prisma.reviewAssignment.findMany({
    where: { contestId, ...(wiki && { submission: { wiki } }) },
    select: { id: true, jurorId: true, submissionId: true, createdAt: true, submission: { select: { status: true, reviews: { select: { jurorId: true } } } } },
  });
  for (const a of assignments) {
    const j = jurors.get(a.jurorId);
    if (!j) continue;
    j.assigned += 1;
    if (a.submission.reviews.some((r) => r.jurorId === a.jurorId)) j.reviewed += 1;
    else if (REVIEWABLE.includes(a.submission.status) && assignment.overdue(a.createdAt, days, now)) j.overdue += 1;
  }
  const entries = await prisma.submission.findMany({
    where: { contestId, status: { in: REVIEWABLE }, ...(wiki && { wiki }) },
    orderBy: { id: 'asc' },
    take: 300,
    select: {
      id: true, title: true, wiki: true, url: true, participant: { select: { username: true } },
      assignments: { select: { id: true, jurorId: true, createdAt: true, juror: { select: { username: true } } } },
      reviews: { select: { jurorId: true } },
    },
  });
  // Every waiting entry with fewer reviewers than it needs (the list shows the first 300).
  const [{ n }] = await prisma.$queryRaw<{ n: bigint | number }[]>`
    SELECT COUNT(*) AS n FROM Submission s
    WHERE s.contestId = ${contestId} AND s.status IN (${Prisma.join(REVIEWABLE)}) ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty}
      AND (SELECT COUNT(*) FROM ReviewAssignment a WHERE a.submissionId = s.id) < ${required}`;
  return {
    required,
    dueDays: days,
    jurors: [...jurors.values()].map((j) => ({ ...j, remaining: j.assigned - j.reviewed })).sort((a, b) => a.username.localeCompare(b.username)),
    entries: entries.map(({ assignments: as, reviews, ...e }) => ({
      ...e,
      assignees: as.map((a) => {
        const done = reviews.some((r) => r.jurorId === a.jurorId);
        return { id: a.id, jurorId: a.jurorId, username: a.juror.username, done, dueAt: done ? null : assignment.dueAt(a.createdAt, days), overdue: !done && assignment.overdue(a.createdAt, days, now) };
      }),
    })),
    unassigned: Number(n),
  };
}

export async function assign({ actor, contest, settings = null, submissionId, jurorId }: { actor: Loose; contest: Loose; settings?: Loose | null; submissionId: number; jurorId: number }): Promise<void> {
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: contest.id } });
  if (!entry) throw new AssignError('That entry no longer exists.');
  if (await prisma.reviewConflict.count({ where: { contestId: contest.id, jurorId, participantId: entry.participantId } })) throw new AssignError('This reviewer has a conflict of interest with the participant.');
  if (entry.participantId === jurorId) throw new AssignError("Reviewers can't review their own entries.");
  if (!(await assignment.jurorsFor(contest.id, entry.wiki, settings)).includes(jurorId)) throw new AssignError('This person is not on the reviewers for this wiki.');
  await prisma.reviewAssignment.upsert({
    where: { submissionId_jurorId: { submissionId, jurorId } },
    update: {},
    create: { contestId: contest.id, submissionId, jurorId, assignedById: actor.id },
  });
  if (jurorId !== actor.id) await notification.notify(jurorId, { kind: 'review.assigned', message: 'You have a new entry to review in {event}.', params: { event: contest.title }, link: `${pathOf(contest)}/review`, contestId: contest.id });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignment.added', entityType: 'Submission', entityId: submissionId, details: { title: entry.title, jurorId } });
}

// Unreviewed assignments only: a review already given stays.
export async function unassign({ actor, contest, assignmentId }: { actor: Loose; contest: Loose; assignmentId: number }): Promise<void> {
  const a = await prisma.reviewAssignment.findFirst({ where: { id: assignmentId, contestId: contest.id }, include: { submission: { select: { title: true } } } });
  if (!a) throw new AssignError('That assignment no longer exists.');
  await prisma.reviewAssignment.delete({ where: { id: a.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignment.removed', entityType: 'Submission', entityId: a.submissionId, details: { title: a.submission.title, jurorId: a.jurorId } });
}

// An entry one reviewer has not reviewed yet goes to another (an overdue one, say), with the same checks as giving it by hand.
export async function move({ actor, contest, settings = null, assignmentId, jurorId }: { actor: Loose; contest: Loose; settings?: Loose | null; assignmentId: number; jurorId: number }): Promise<void> {
  const a = await prisma.reviewAssignment.findFirst({ where: { id: assignmentId, contestId: contest.id }, include: { submission: { select: { title: true, reviews: { select: { jurorId: true } } } } } });
  if (!a) throw new AssignError('That assignment no longer exists.');
  if (a.submission.reviews.some((r) => r.jurorId === a.jurorId)) throw new AssignError('This entry is already reviewed by them.');
  if (a.jurorId === jurorId) throw new AssignError('Choose another reviewer.');
  const has = await prisma.reviewAssignment.count({ where: { submissionId: a.submissionId, jurorId } }) + await prisma.review.count({ where: { submissionId: a.submissionId, jurorId } });
  if (has) throw new AssignError('That reviewer already has this entry.');
  await assign({ actor, contest, settings, submissionId: a.submissionId, jurorId });
  await prisma.reviewAssignment.delete({ where: { id: a.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignment.moved', entityType: 'Submission', entityId: a.submissionId, details: { title: a.submission.title, from: a.jurorId, to: jurorId } });
}

// Takes back everything a reviewer hasn't reviewed yet (e.g. when they step down).
export async function releaseJuror({ actor, contest, jurorId, wiki }: { actor: Loose; contest: Loose; jurorId: number; wiki?: string | null }): Promise<number> {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, jurorId, submission: { reviews: { none: { jurorId } }, ...(wiki && { wiki }) } },
    select: { id: true },
  });
  if (open.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: open.map((a) => a.id) } } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.released', entityType: 'User', entityId: jurorId, details: { count: open.length } });
  return open.length;
}

// ---- Sharing out, rebalancing and the inactive's entries: first a preview, then the same plan saved.
// 'distribute': every waiting entry short of reviewers gets them. 'rebalance': every unreviewed assignment
// of a waiting entry taken back and the pool shared out again ('share': whoever has reviewed more gets fewer;
// 'equal': the waiting entries split evenly). 'reassign': the entries of reviewers who have not reviewed
// for some days go to the others.
export type Job = { kind: 'distribute' } | { kind: 'rebalance'; mode: 'share' | 'equal' } | { kind: 'reassign'; days: number } | { kind: 'overdue' };
export interface Prepared { job: Job; plan: assignment.Plan; inactive: number[]; ids: number[] | null; token: string }

// Unreviewed assignments of the entries waiting for the jury.
async function openAssignments(contestId: number, wiki: string | null) {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } },
    orderBy: { id: 'asc' },
    select: { id: true, jurorId: true, submissionId: true, createdAt: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  return open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId));
}

/** Works out the job without saving anything. The token names the plan: a confirmed run is saved only if it comes out the same. */
export async function prepare({ contest, settings, wiki = null, job }: { contest: Loose; settings: Loose; wiki?: string | null; job: Job }): Promise<Prepared> {
  let inactive: number[] = [];
  let ids: number[] | null = null;
  let p: assignment.Plan;
  if (job.kind === 'rebalance') {
    const pending = await openAssignments(contest.id, wiki);
    p = await assignment.plan({ contest, settings, wiki, weigh: job.mode === 'equal' ? 'none' : 'done', drop: pending.map(({ id, jurorId, submissionId }) => ({ id, jurorId, submissionId })) });
  } else if (job.kind === 'reassign') {
    const since = new Date(Date.now() - Math.max(1, job.days) * 864e5);
    const pending = await openAssignments(contest.id, wiki);
    const last = new Map((await prisma.review.groupBy({ by: ['jurorId'], where: { contestId: contest.id }, _max: { updatedAt: true } })).map((r) => [r.jurorId, r._max.updatedAt]));
    inactive = [...new Set(pending.filter((a) => { const l = last.get(a.jurorId); return l ? l < since : a.createdAt < since; }).map((a) => a.jurorId))].sort((x, y) => x - y);
    const taken = pending.filter((a) => inactive.includes(a.jurorId));
    ids = [...new Set(taken.map((a) => a.submissionId))];
    p = await assignment.plan({ contest, settings, wiki, ids, exclude: inactive, drop: taken.map(({ id, jurorId, submissionId }) => ({ id, jurorId, submissionId })) });
  } else if (job.kind === 'overdue') {
    // Entries past their due time go to other reviewers; those who let them pass get none of them.
    const days = assignment.dueDays(settings);
    const taken = (await openAssignments(contest.id, wiki)).filter((a) => assignment.overdue(a.createdAt, days));
    inactive = [...new Set(taken.map((a) => a.jurorId))].sort((x, y) => x - y);
    ids = [...new Set(taken.map((a) => a.submissionId))];
    p = await assignment.plan({ contest, settings, wiki, ids, exclude: inactive, drop: taken.map(({ id, jurorId, submissionId }) => ({ id, jurorId, submissionId })) });
  } else {
    p = await assignment.plan({ contest, settings, wiki });
  }
  const token = crypto.createHash('sha1').update(JSON.stringify([job, wiki, p.signature])).digest('hex').slice(0, 20);
  return { job, plan: p, inactive, ids, token };
}

/** Saves a prepared plan, with the job's own note in the log. */
export async function run({ actor, contest, wiki = null, prepared }: { actor: Loose; contest: Loose; wiki?: string | null; prepared: Prepared }) {
  const { job, plan: p, inactive, ids } = prepared;
  if ((job.kind === 'reassign' || job.kind === 'overdue') && !inactive.length) return { created: 0, unfilled: 0, taken: 0, moved: 0, reviewers: 0 };
  const before = new Set(p.drop.map((a) => a.submissionId + ':' + a.jurorId));
  const moved = p.rows.filter((r) => !before.has(r.submissionId + ':' + r.jurorId)).length;
  const { created, unfilled } = await assignment.apply({ actor, contest, wiki, ids: job.kind === 'reassign' || job.kind === 'overdue' ? ids : null, plan: p });
  if (job.kind === 'rebalance') await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.rebalanced', entityType: 'Contest', entityId: contest.id, details: { mode: job.mode, taken: p.drop.length, created, moved, unfilled } });
  if (job.kind === 'overdue') await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.overdueMoved', entityType: 'Contest', entityId: contest.id, details: { reviewers: inactive, taken: p.drop.length, created, unfilled } });
  if (job.kind === 'reassign') await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.reassigned', entityType: 'Contest', entityId: contest.id, details: { days: job.days, reviewers: inactive, taken: p.drop.length, created, unfilled } });
  return { created, unfilled, taken: p.drop.length, moved, reviewers: inactive.length };
}

/** The preview as the page shows it: each reviewer's share, the entries left short and why, and the conflicts that counted. */
export async function describe({ contest, prepared, local, many }: { contest: Loose; prepared: Prepared; local: (w: string) => string; many: boolean }) {
  const { plan: p, job } = prepared;
  const SHORT_SHOWN = 50;
  const shortRows = p.short.slice(0, SHORT_SHOWN);
  const busy = new Set(p.busy);
  const people = new Set<number>([...p.pool.map((x) => x.jurorId), ...p.rows.map((r) => r.jurorId), ...p.drop.map((d) => d.jurorId), ...p.conflicts.flatMap((c) => [c.jurorId, c.participantId]), ...shortRows.map((s) => s.participantId)]);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: [...people] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  const titles = new Map((await prisma.submission.findMany({ where: { contestId: contest.id, id: { in: shortRows.map((s) => s.submissionId) } }, select: { id: true, title: true, wiki: true, url: true } })).map((e) => [e.id, e]));
  // Each reviewer: entries given now (by wiki when the event has several) and, rebalancing, taken back.
  const by = new Map<number, { id: number; username: string; given: number; back: number; wikis: Map<string, number> }>();
  const row = (id: number) => {
    if (!by.has(id)) by.set(id, { id, username: names.get(id) || '?', given: 0, back: 0, wikis: new Map() });
    return by.get(id)!;
  };
  for (const x of p.pool) row(x.jurorId);
  for (const r of p.rows) { const j = row(r.jurorId); j.given += 1; j.wikis.set(r.wiki, (j.wikis.get(r.wiki) || 0) + 1); }
  for (const d of p.drop) row(d.jurorId).back += 1;
  const before = new Set(p.drop.map((a) => a.submissionId + ':' + a.jurorId));
  return {
    kind: job.kind,
    action: `/assignments/${job.kind}`,
    fields: job.kind === 'rebalance' ? { mode: job.mode } : job.kind === 'reassign' ? { days: String(job.days) } : {},
    token: prepared.token,
    many,
    given: p.rows.length,
    taken: p.drop.length,
    moved: p.rows.filter((r) => !before.has(r.submissionId + ':' + r.jurorId)).length,
    inactive: prepared.inactive.map((id) => names.get(id) || '?'),
    jurors: [...by.values()]
      .map((j) => ({ id: j.id, username: j.username, busy: busy.has(j.id), given: j.given, back: j.back, wikis: many ? [...j.wikis].map(([w, n]) => ({ wiki: w, wikiText: local(w), n })).sort((a, b) => b.n - a.n) : [] }))
      .sort((a, b) => b.given - a.given || a.username.localeCompare(b.username)),
    unfilled: p.unfilled,
    reasons: (Object.entries(p.reasons) as [string, number][]).map(([key, n]) => ({ key, n })).sort((a, b) => b.n - a.n),
    short: shortRows.map((s) => { const e = titles.get(s.submissionId); return { id: s.submissionId, title: e?.title || '', wiki: s.wiki, url: e?.url || '', wikiText: many ? local(s.wiki) : undefined, participant: names.get(s.participantId) || '?', missing: s.missing, reason: s.reason }; }),
    conflicts: p.conflicts.map((c) => ({ juror: names.get(c.jurorId) || '?', participant: names.get(c.participantId) || '?', entries: c.entries })),
    banned: p.banned,
  };
}

// Conflicts of interest: a reviewer who must not review one participant's entries.
export async function conflicts(contestId: number) {
  const rows = await prisma.reviewConflict.findMany({ where: { contestId }, orderBy: { createdAt: 'desc' } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.jurorId, r.participantId]))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  // Declared by the reviewer themselves: the reason is in the activity log (the row has no room for it).
  const self = rows.filter((r) => r.createdById === r.jurorId);
  const said = self.length ? await prisma.auditLog.findMany({ where: { contestId, action: 'conflict.declared', entityId: { in: [...new Set(self.map((r) => String(r.jurorId)))] } }, orderBy: { createdAt: 'desc' }, select: { entityId: true, details: true } }) : [];
  const reasonOf = (r: { jurorId: number; participantId: number }) => {
    for (const a of said) { let d: Loose = {}; try { d = JSON.parse(String(a.details || '{}')) || {}; } catch { d = {}; } if (a.entityId === String(r.jurorId) && d.participantId === r.participantId) return String(d.reason || ''); }
    return '';
  };
  return rows.map((r) => ({ id: r.id, juror: users.get(r.jurorId) || '?', participant: users.get(r.participantId) || '?', self: r.createdById === r.jurorId, reason: r.createdById === r.jurorId ? reasonOf(r) : '', at: r.createdAt }));
}

export async function addConflict({ actor, contest, jurorName, participantName }: { actor: Loose; contest: Loose; jurorName: unknown; participantName: unknown }): Promise<number> {
  const find = (n: unknown) => prisma.user.findFirst({ where: { username: String(n || '').trim().replace(/_/g, ' ') }, select: { id: true, username: true } });
  const [j, p] = await Promise.all([find(jurorName), find(participantName)]);
  if (!j || !p) throw new AssignError('Both people must have signed in to Zury once.');
  if (j.id === p.id) throw new AssignError('Choose two different people.');
  await prisma.reviewConflict.upsert({ where: { contestId_jurorId_participantId: { contestId: contest.id, jurorId: j.id, participantId: p.id } }, update: {}, create: { contestId: contest.id, jurorId: j.id, participantId: p.id, createdById: actor.id } });
  // An open assignment between them goes back to the pool.
  const gone = await prisma.reviewAssignment.deleteMany({ where: { contestId: contest.id, jurorId: j.id, submission: { participantId: p.id, reviews: { none: { jurorId: j.id } } } } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.added', entityType: 'User', entityId: j.id, details: { juror: j.username, participant: p.username, unassigned: gone.count } });
  return gone.count;
}

/**
 * A reviewer declares a conflict of interest with an entry's participant (with a short reason): the conflict is kept,
 * their open assignments for that participant's entries go back and are shared out to other reviewers. Where they
 * already reviewed the entry, that review stays until an organizer decides (they hear of it); once reviews are
 * locked, an entry already reviewed cannot be declared.
 */
export async function declareConflict({ actor, contest, settings, submissionId, reason }: { actor: Loose; contest: Loose; settings: Loose; submissionId: number; reason: unknown }): Promise<{ unassigned: number; reassigned: number }> {
  const why = String(reason || '').replace(/s+/g, ' ').trim();
  if (!why) throw new AssignError('Give a short reason.');
  if (why.length > 300) throw new AssignError('Keep the reason to 300 characters.');
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: contest.id }, select: { id: true, title: true, participantId: true, participant: { select: { username: true } }, reviews: { where: { jurorId: actor.id }, select: { id: true } } } });
  if (!entry) throw new AssignError('That entry no longer exists.');
  if (entry.participantId === actor.id) throw new AssignError('This is your own entry.');
  const reviewed = entry.reviews.length > 0;
  if (reviewed && eventContextLocked(contest, settings)) throw new AssignError('You already reviewed this entry and reviews are locked; ask an organizer.');
  await prisma.reviewConflict.upsert({ where: { contestId_jurorId_participantId: { contestId: contest.id, jurorId: actor.id, participantId: entry.participantId } }, update: {}, create: { contestId: contest.id, jurorId: actor.id, participantId: entry.participantId, createdById: actor.id } });
  // Their open assignments for this participant's entries go back, and to other reviewers (the conflict keeps them out).
  const open = await prisma.reviewAssignment.findMany({ where: { contestId: contest.id, jurorId: actor.id, submission: { participantId: entry.participantId, reviews: { none: { jurorId: actor.id } } } }, select: { id: true, submissionId: true } });
  if (open.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: open.map((a) => a.id) } } });
  let reassigned = 0;
  const ids = open.map((a) => a.submissionId);
  if (ids.length && review.assignedMode(settings)) reassigned = (await assignment.distribute({ actor: null, contest, settings, wiki: null, ids }).catch(() => ({ created: 0 }))).created;
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.declared', entityType: 'User', entityId: actor.id, details: { juror: actor.username, participant: entry.participant.username, participantId: entry.participantId, title: entry.title, submissionId: entry.id, reason: why, note: why, unassigned: open.length, reassigned, reviewed } });
  if (reviewed) {
    const orgs = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: 'organizer', status: 'active', userId: { not: actor.id } }, select: { userId: true }, distinct: ['userId'] });
    await notification.notify(orgs.map((o) => o.userId), { kind: 'conflict.declared', message: '{who} declared a conflict of interest on “{title}”, which they already reviewed.', params: { who: actor.username, title: entry.title }, link: `${pathOf(contest)}/review?entry=${entry.id}`, contestId: contest.id }).catch(() => null);
  }
  return { unassigned: open.length, reassigned };
}
const eventContextLocked = (contest: Loose, settings: Loose) => eventContext.reviewsLocked(contest, settings) || eventContext.archivedFor(contest, null);

export async function removeConflict({ actor, contest, id }: { actor: Loose; contest: Loose; id: number }): Promise<void> {
  const r = await prisma.reviewConflict.findFirst({ where: { id, contestId: contest.id } });
  if (!r) return;
  await prisma.reviewConflict.delete({ where: { id: r.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.removed', entityType: 'User', entityId: r.jurorId, details: { participantId: r.participantId } });
}
