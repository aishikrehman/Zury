// The assignments page: each reviewer's load, the entries waiting with who has them, handing entries out
// by hand or shared out, taking them back, and conflicts of interest. Sharing out itself is @zury/core's assignment.distribute.
import { prisma, Prisma } from '@zury/db';
import { audit, notification, review, assignment } from '@zury/core';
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
  const people = await prisma.user.findMany({ where: { id: { in: [...pool.keys()] } }, select: { id: true, username: true } });
  const lastReview = new Map((await prisma.review.groupBy({ by: ['jurorId'], where: { contestId }, _max: { updatedAt: true } })).map((r) => [r.jurorId, r._max.updatedAt]));
  const jurors = new Map(people.map((u) => [u.id, { id: u.id, username: u.username, wikis: pool.get(u.id)!.length === wikiList.length && wikiList.length > 1 ? [''] : pool.get(u.id)!, assigned: 0, reviewed: 0, lastAt: lastReview.get(u.id) || null }]));
  const assignments = await prisma.reviewAssignment.findMany({
    where: { contestId, ...(wiki && { submission: { wiki } }) },
    select: { id: true, jurorId: true, submissionId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  for (const a of assignments) {
    const j = jurors.get(a.jurorId);
    if (!j) continue;
    j.assigned += 1;
    if (a.submission.reviews.some((r) => r.jurorId === a.jurorId)) j.reviewed += 1;
  }
  const entries = await prisma.submission.findMany({
    where: { contestId, status: { in: REVIEWABLE }, ...(wiki && { wiki }) },
    orderBy: { id: 'asc' },
    take: 300,
    select: {
      id: true, title: true, wiki: true, url: true, participant: { select: { username: true } },
      assignments: { select: { id: true, jurorId: true, juror: { select: { username: true } } } },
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
    jurors: [...jurors.values()].map((j) => ({ ...j, remaining: j.assigned - j.reviewed })).sort((a, b) => a.username.localeCompare(b.username)),
    entries: entries.map(({ assignments: as, reviews, ...e }) => ({
      ...e,
      assignees: as.map((a) => ({ id: a.id, jurorId: a.jurorId, username: a.juror.username, done: reviews.some((r) => r.jurorId === a.jurorId) })),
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

// Every unreviewed assignment of a waiting entry taken back and the pool shared out again.
// 'share': whoever has reviewed more gets fewer; 'equal': the waiting entries split evenly.
export async function rebalance({ actor, contest, settings, wiki = null, mode = 'share' }: { actor: Loose; contest: Loose; settings: Loose; wiki?: string | null; mode?: string }) {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } },
    select: { id: true, jurorId: true, submissionId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  const pending = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId));
  const before = new Set(pending.map((a) => a.submissionId + ':' + a.jurorId));
  if (pending.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: pending.map((a) => a.id) } } });
  const r = await assignment.distribute({ actor, contest, settings, wiki, weigh: mode === 'equal' ? 'none' : 'done' });
  const after = await prisma.reviewAssignment.findMany({ where: { contestId: contest.id, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } }, select: { submissionId: true, jurorId: true } });
  const moved = after.filter((a) => !before.has(a.submissionId + ':' + a.jurorId)).length;
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.rebalanced', entityType: 'Contest', entityId: contest.id, details: { mode, taken: pending.length, created: r.created, moved, unfilled: r.unfilled } });
  return { before: pending.length, created: r.created, moved, unfilled: r.unfilled };
}

// The entries of reviewers who have not reviewed for some days go to the others.
export async function reassignInactive({ actor, contest, settings, wiki = null, days = 7 }: { actor: Loose; contest: Loose; settings: Loose; wiki?: string | null; days?: number }) {
  const since = new Date(Date.now() - Math.max(1, days) * 864e5);
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } },
    select: { id: true, jurorId: true, submissionId: true, createdAt: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  const pending = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId));
  const last = new Map((await prisma.review.groupBy({ by: ['jurorId'], where: { contestId: contest.id }, _max: { updatedAt: true } })).map((r) => [r.jurorId, r._max.updatedAt]));
  const inactive = new Set(pending.filter((a) => { const l = last.get(a.jurorId); return l ? l < since : a.createdAt < since; }).map((a) => a.jurorId));
  if (!inactive.size) return { reviewers: 0, moved: 0, unfilled: 0 };
  const taken = pending.filter((a) => inactive.has(a.jurorId));
  await prisma.reviewAssignment.deleteMany({ where: { id: { in: taken.map((a) => a.id) } } });
  const ids = [...new Set(taken.map((a) => a.submissionId))];
  const { created, unfilled } = await assignment.distribute({ actor, contest, settings, wiki, ids, exclude: [...inactive] });
  await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'assignments.reassigned', entityType: 'Contest', entityId: contest.id, details: { days, reviewers: [...inactive], taken: taken.length, created, unfilled } });
  return { reviewers: inactive.size, moved: taken.length, unfilled };
}

// Conflicts of interest: a reviewer who must not review one participant's entries.
export async function conflicts(contestId: number) {
  const rows = await prisma.reviewConflict.findMany({ where: { contestId }, orderBy: { createdAt: 'desc' } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.jurorId, r.participantId]))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return rows.map((r) => ({ id: r.id, juror: users.get(r.jurorId) || '?', participant: users.get(r.participantId) || '?' }));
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

export async function removeConflict({ actor, contest, id }: { actor: Loose; contest: Loose; id: number }): Promise<void> {
  const r = await prisma.reviewConflict.findFirst({ where: { id, contestId: contest.id } });
  if (!r) return;
  await prisma.reviewConflict.delete({ where: { id: r.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.removed', entityType: 'User', entityId: r.jurorId, details: { participantId: r.participantId } });
}
