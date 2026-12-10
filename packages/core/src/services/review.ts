// The jury's review: verdicts and points, the queue, holds and locks, saving a review and the
// entry's decision, progress, settling appeals and handing over.
// Jury review: each jury member gives an entry a decision (accept or reject)
// and the event's marks. Once an entry has the reviews it needs, the majority
// decides, and its score is the average of the points. Also results and appeals.
import { prisma, Prisma } from '@zury/db';
import * as audit from './audit';
import * as notifications from './notification';
import * as participation from './participation';
import { jurorsFor } from './assignment';
import { markSeen, running } from './articleWatch';
import { repin } from './submission';
import { hiddenMode, archivedFor, resultsFinal, reviewsLocked } from '../events/context';
import type { Loose } from '../types';
const pathOf = (contest: Loose): string => contest.path || `/contest/${contest.id}`;

// Entries the jury can still decide on.
const REVIEWABLE = ['pending', 'validated', 'under_review'];
const DECISIONS = ['accept', 'reject'];

class ReviewError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const STATUS_GROUPS: Record<string, string[]> = { pending: ['pending', 'validated', 'under_review', 'invalid'], rejected: ['rejected', 'disqualified'] };

function markScheme(settings: Loose): Loose[] {
  if (settings.reviewMethod && settings.reviewMethod !== 'marks') return [];
  try {
    const marks = JSON.parse(settings.marks || '[]');
    return Array.isArray(marks) ? marks : [];
  } catch {
    return [];
  }
}

// { name: label } → total points; every mark must have one of its values.
function scoreMarks(scheme: Loose[], chosen: Loose | null | undefined): { marks: Loose; points: number } {
  let points = 0;
  const clean: Loose = {};
  for (const mark of scheme) {
    const label = chosen?.[mark.name];
    const value = mark.values.find((v: Loose) => v.label === label);
    if (!value) throw new ReviewError(`Choose a value for “${mark.name}”.`);
    clean[mark.name] = value.label;
    points += value.points;
  }
  return { marks: clean, points };
}

const METHODS = ['yesno', 'stars', 'number', 'marks'];

// A review's verdict and points by the event's method: yes/no (1/0), stars (1–5), a number
// (in the range when there is one), or the custom marks. With a score, the verdict follows the
// pass mark, and the entry is decided by the average (decisionRule "score").
function verdict(settings: Loose, { decision, marks, score }: Loose): { decision: string; marks: Loose; points: number } {
  const method = METHODS.includes(settings.reviewMethod) ? settings.reviewMethod : 'marks';
  const pass = Number(settings.passScore) || 0;
  if (method === 'stars' || method === 'number') {
    const n = Number(score);
    if (score === undefined || score === null || String(score).trim() === '' || !Number.isFinite(n)) throw new ReviewError('Give a score.');
    if (method === 'stars' && (!Number.isInteger(n * 2) || n < 0.5 || n > 5)) throw new ReviewError('Give half a star to five stars.');
    if (method === 'number' && ((settings.scoreMin != null && n < settings.scoreMin) || (settings.scoreMax != null && n > settings.scoreMax))) {
      throw new ReviewError('The score is outside the allowed range.');
    }
    return { decision: n >= pass ? 'accept' : 'reject', marks: {}, points: n };
  }
  if (!DECISIONS.includes(decision)) throw new ReviewError('Choose accept or reject.');
  if (method === 'yesno') return { decision, marks: {}, points: decision === 'accept' ? 1 : 0 };
  return { decision, ...scoreMarks(markScheme(settings), marks) };
}

// How far apart two reviews' points must be to count as a disagreement (null: by decision only).
function pointsGap(settings: Loose): number | null {
  const method = METHODS.includes(settings.reviewMethod) ? settings.reviewMethod : 'marks';
  if (method === 'stars') return 2;
  if (method === 'number') return settings.scoreMin != null && settings.scoreMax != null && settings.scoreMax > settings.scoreMin ? (settings.scoreMax - settings.scoreMin) * 0.4 : null;
  if (method === 'marks') {
    const top = markScheme(settings).reduce((n, m) => n + Math.max(0, ...(m.values || []).map((v: Loose) => Number(v.points) || 0)), 0);
    return top > 0 ? top * 0.4 : null;
  }
  return null;
}

// Reviewers who disagree on an entry: 'decision' (one accepted, another rejected), 'points' (far apart), or ''.
function disagreement(reviews: Loose[] | null | undefined, settings: Loose): string {
  const rs = (reviews || []).filter((r) => r.decision === 'accept' || r.decision === 'reject');
  if (rs.length < 2) return '';
  if (rs.some((r) => r.decision === 'accept') && rs.some((r) => r.decision === 'reject')) return 'decision';
  const gap = pointsGap(settings);
  if (gap == null) return '';
  const pts = rs.map((r) => Number(r.points) || 0);
  return Math.max(...pts) - Math.min(...pts) >= gap ? 'points' : '';
}

/**
 * The next entry for a jury member. wikis: the wikis they may judge (null = all).
 * after: skip entries up to this id (the "skip" button).
 */
// Reviewers see only the entries given to them: assigned by hand, shared out equally, or a set number each.
const assignedMode = (settings: Loose): boolean => ['assigned', 'equal', 'fixed'].includes(settings.reviewAssignment);

const DECISION_RULES = ['majority', 'unanimous', 'any', 'veto', 'first', 'last', 'score'];

/**
 * What the reviews so far make of an entry ({ status, score }), by the event's rule.
 * Reviews come oldest first. Until enough reviews are in, it stays under review, except with
 * "first", where the first review decides, and "veto", where one reject is enough.
 */
function decide(reviews: Loose[], settings: Loose): { status: string; score: number | null } {
  const required = Math.max(1, settings.requiredReviews || 1);
  const rule = ['stars', 'number'].includes(settings.reviewMethod) ? 'score' : DECISION_RULES.includes(settings.decisionRule) ? settings.decisionRule : 'majority';
  const score = reviews.length ? Math.round((reviews.reduce((n, r) => n + (r.points || 0), 0) / reviews.length) * 100) / 100 : null;
  const accepts = reviews.filter((r) => r.decision === 'accept').length;
  const rejects = reviews.filter((r) => r.decision === 'reject').length;
  const waiting = { status: 'under_review', score: null };
  if (!reviews.length) return waiting;
  if (rule === 'first') return { status: reviews[0].decision === 'accept' ? 'approved' : 'rejected', score };
  // The last review decides (once enough reviews are in).
  if (rule === 'last' && reviews.length >= required) {
    const last = [...reviews].sort((a, b) => new Date(a.updatedAt || a.createdAt || 0).getTime() - new Date(b.updatedAt || b.createdAt || 0).getTime()).pop() as Loose;
    return { status: last.decision === 'accept' ? 'approved' : 'rejected', score };
  }
  if (rule === 'veto' && rejects) return { status: 'rejected', score };
  if (reviews.length < required) return waiting;
  switch (rule) {
    case 'unanimous':
      return { status: rejects ? 'rejected' : 'approved', score };
    case 'any':
      return { status: accepts ? 'approved' : 'rejected', score };
    case 'veto':
      return { status: 'approved', score };
    case 'score':
      return { status: (score as number) >= (Number(settings.passScore) || 0) ? 'approved' : 'rejected', score };
    default: {
      if (accepts * 2 > reviews.length) return { status: 'approved', score };
      if (rejects * 2 > reviews.length) return { status: 'rejected', score };
      // A tie.
      if (settings.tieBreak === 'accept') return { status: 'approved', score };
      if (settings.tieBreak === 'wait') return waiting;
      return { status: 'rejected', score };
    }
  }
}

// ---- Set by hand: an organizer's final score and/or decision for an entry, with a reason. Kept in the
// entry's metadata as `override` ({ score, decision, reason, by, byId, at, round, jury }), apart from the
// reviews; `jury` is what the reviews make of it ({ status, score }). The entry's own status and score
// columns carry the final value, so results, rankings, statistics and exports read it as they are.
// An override belongs to the round it was set in: the next round starts from the jury again.
const OVERRIDABLE = ['pending', 'validated', 'under_review', 'approved', 'rejected'];
const OVERRIDE_DECISIONS = ['approved', 'rejected'];
type Override = { score: number | null; decision: string | null; reason: string; by: string; byId: number; at: string; round: number | null; jury: { status: string; score: number | null } };
const metaOf = (s: Loose): Loose => { try { return (typeof s.metadata === 'string' ? JSON.parse(s.metadata || '{}') : s.metadata) || {}; } catch { return {}; } };
function overrideOf(s: Loose): Override | null {
  const o = metaOf(s).override;
  if (!o || typeof o !== 'object' || !String(o.reason || '').trim()) return null;
  if (o.round != null && s.round != null && Number(o.round) !== Number(s.round)) return null;
  return o as Override;
}
const scoreRule = (settings: Loose): boolean => ['stars', 'number'].includes(settings.reviewMethod) || settings.decisionRule === 'score';
// The final { status, score } from the jury's: the override's values where it has them. A score set by hand
// without a decision decides by the pass mark where the event decides by score.
function finalOf(o: Override, jury: { status: string; score: number | null }, settings: Loose): { status: string; score: number | null } {
  const score = o.score != null ? Number(o.score) : jury.score;
  const status = o.decision && OVERRIDE_DECISIONS.includes(o.decision) ? o.decision
    : o.score != null && scoreRule(settings || {}) && settings.reviewMethod !== 'rank' ? (Number(o.score) >= (Number(settings.passScore) || 0) ? 'approved' : 'rejected')
    : jury.status;
  return { status, score };
}
/**
 * What to write when the reviews decide an entry again: the jury's { status, score }, or, with an override,
 * the override's final values and the jury's kept beside it (metadata). Every place that re-decides uses it.
 */
function settled(s: Loose, next: { status: string; score: number | null }, settings: Loose): { status: string; score: number | null; metadata?: string } {
  const o = s ? overrideOf(s) : null;
  if (!o) return { status: next.status, score: next.score };
  const m = metaOf(s);
  m.override = { ...o, jury: { status: next.status, score: next.score } };
  return { ...finalOf(o, next, settings), metadata: JSON.stringify(m) };
}
// The jury's own value for an entry right now (from its reviews; none: as it was before any override).
async function juryValue(db: Prisma.TransactionClient | typeof prisma, s: Loose, settings: Loose): Promise<{ status: string; score: number | null }> {
  const reviews = await db.review.findMany({ where: { submissionId: s.id }, orderBy: { createdAt: 'asc' } });
  if (reviews.length) return decide(reviews, settings);
  const o = overrideOf(s);
  return o && o.jury ? o.jury : { status: s.status, score: s.score ?? null };
}
const fmtScore = (n: number | null | undefined): string => (n == null ? '–' : String(Math.round(Number(n) * 100) / 100));
// The score an organizer may set: within the event's range (stars 0–5, a number in its range, marks up to their total).
function checkScore(settings: Loose, raw: unknown): number | null {
  if (raw === undefined || raw === null || String(raw).trim() === '') return null;
  const n = Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new ReviewError('Give a score of 0 or more.');
  const method = settings.reviewMethod;
  if (method === 'yesno') throw new ReviewError('This event has no score; set the decision instead.');
  if (method === 'stars' && n > 5) throw new ReviewError('Give half a star to five stars.');
  if (method === 'number' && ((settings.scoreMin != null && n < settings.scoreMin) || (settings.scoreMax != null && n > settings.scoreMax))) throw new ReviewError('The score is outside the allowed range.');
  return Math.round(n * 100) / 100;
}

/** An organizer sets an entry's final score and/or decision by hand, with a reason (history and audit log). */
async function setOverride({ actor, contest, settings, submissionId, score, decision, reason, permissions = null }: Loose): Promise<{ status: string; score: number | null }> {
  if (archivedFor(contest, permissions)) throw new ReviewError('This event is over: it can no longer change.');
  const why = String(reason || '').trim();
  if (!why) throw new ReviewError('Give a reason for setting it by hand.');
  if (why.length > 500) throw new ReviewError('Keep the reason to 500 characters.');
  const dec = decision ? String(decision) : '';
  if (dec && !OVERRIDE_DECISIONS.includes(dec)) throw new ReviewError('Unknown decision.');
  const sc = checkScore(settings, score);
  if (sc == null && !dec) throw new ReviewError('Set a score or a decision.');
  return txRetry(async (tx) => {
    const s = await tx.submission.findFirst({ where: { id: submissionId, contestId: contest.id } });
    if (!s) throw new ReviewError('That entry no longer exists.', 404);
    if (!OVERRIDABLE.includes(s.status)) throw new ReviewError('This entry cannot be decided now.');
    const jury = await juryValue(tx, s, settings);
    const o: Override = { score: sc, decision: dec || null, reason: why, by: actor.username, byId: actor.id, at: new Date().toISOString(), round: s.round ?? null, jury };
    const fin = finalOf(o, jury, settings);
    const m = metaOf(s);
    const was = overrideOf(s);
    m.override = o;
    const label = (v: { status: string; score: number | null }) => `${v.status} · ${fmtScore(v.score)}`;
    await tx.submission.update({
      where: { id: s.id },
      data: { status: fin.status, score: fin.score, metadata: JSON.stringify(m), history: { create: { actorId: actor.id, action: 'override_set', previousValue: label({ status: s.status, score: s.score }), newValue: label(fin), note: why } } },
    });
    await audit.record({ actorId: actor.id, contestId: contest.id, action: 'submission.override_set', entityType: 'Submission', entityId: s.id, details: { title: s.title, from: { status: s.status, score: s.score }, to: fin, jury, reason: why, note: why, replaced: was ? { score: was.score, decision: was.decision, reason: was.reason } : null } }, tx);
    return fin;
  });
}

/** The override taken away: the entry goes back to the jury's value (history and audit log). */
async function clearOverride({ actor, contest, settings, submissionId, permissions = null }: Loose): Promise<{ status: string; score: number | null }> {
  if (archivedFor(contest, permissions)) throw new ReviewError('This event is over: it can no longer change.');
  return txRetry(async (tx) => {
    const s = await tx.submission.findFirst({ where: { id: submissionId, contestId: contest.id } });
    if (!s) throw new ReviewError('That entry no longer exists.', 404);
    const o = overrideOf(s);
    if (!o) throw new ReviewError('Nothing was set by hand on this entry.');
    const jury = await juryValue(tx, s, settings);
    const m = metaOf(s);
    delete m.override;
    const keepStatus = !OVERRIDABLE.includes(s.status);
    const label = (v: { status: string; score: number | null }) => `${v.status} · ${fmtScore(v.score)}`;
    const next = keepStatus ? { status: s.status, score: s.score } : jury;
    await tx.submission.update({
      where: { id: s.id },
      data: { status: next.status, score: next.score, metadata: JSON.stringify(m), history: { create: { actorId: actor.id, action: 'override_removed', previousValue: label({ status: s.status, score: s.score }), newValue: label(next), note: o.reason.slice(0, 500) } } },
    });
    await audit.record({ actorId: actor.id, contestId: contest.id, action: 'submission.override_removed', entityType: 'Submission', entityId: s.id, details: { title: s.title, from: { status: s.status, score: s.score }, to: next, removed: { score: o.score, decision: o.decision, reason: o.reason, by: o.by } } }, tx);
    return next;
  });
}

/**
 * The entries a jury member works through, oldest first, and where they are.
 * filters: mode "waiting" (not yet reviewed by them, still needing reviews; the default),
 * "open" (everything not yet decided) or "mine" (what they reviewed, to correct it);
 * participantId, q (title), minWords, wiki (one of theirs).
 */
async function queue({ contestId, settings, jurorId, wikis = null, after = 0, filters = {} }: Loose): Promise<{ nextId: number | null; remaining: number; reviewedByMe: number; mode: string; ids: number[] }> {
  const required = Math.max(1, settings.requiredReviews || 1);
  const mode = ['open', 'mine'].includes(filters.mode) ? filters.mode : 'waiting';
  const onWikis = filters.wiki && (!wikis || wikis.includes(filters.wiki)) ? [filters.wiki] : wikis;
  const where: Loose = {
    contestId,
    ...(onWikis && { wiki: { in: onWikis } }),
    ...(mode === 'mine' ? { reviews: { some: { jurorId } } } : { status: { in: REVIEWABLE } }),
    ...(mode === 'waiting' && { reviews: { none: { jurorId } } }),
    // Handed out: the entries given to this reviewer, and every entry not given to anyone (open to all, as on Fountain).
    ...(mode !== 'mine' && assignedMode(settings) && { OR: [{ assignments: { some: { jurorId } } }, { assignments: { none: {} } }] }),
    ...(filters.participantId && { participantId: filters.participantId }),
    ...(filters.q && { title: { contains: filters.q } }),
    ...((filters.minWords || filters.maxWords) && { wordCount: { ...(filters.minWords && { gte: filters.minWords }), ...(filters.maxWords && { lte: filters.maxWords }) } }),
    ...((filters.from || filters.to) && { submittedAt: { ...(filters.from && { gte: filters.from }), ...(filters.to && { lte: filters.to }) } }),
    // The filter's statuses are the ones people see: Pending covers every waiting step, Not accepted both kinds of no.
    ...(filters.status && { status: STATUS_GROUPS[filters.status] ? { in: STATUS_GROUPS[filters.status] } : filters.status }),
    ...(filters.reviews === 'none' && { reviews: { none: {} } }),
    ...(filters.reviews === 'some' && { reviews: { some: {} } }),
    ...(filters.checks === 'warnings' && { validation: { contains: '"warnings":["' } }),
    ...(!settings.selfReview && { NOT: { participantId: jurorId } }),
    ...(settings.roundsOn && { round: settings.currentRound }),
  };
  // Conflicts of interest and banned participants: their entries stay out of this queue.
  const conflicted = (await prisma.reviewConflict.findMany({ where: { contestId, jurorId }, select: { participantId: true } })).map((c) => c.participantId);
  const banned = (await prisma.eventBlock.findMany({ where: { contestId, liftedAt: null }, select: { userId: true } })).map((b) => b.userId);
  const keepOut = [...new Set([...conflicted, ...banned])];
  if (keepOut.length && mode !== 'mine') where.AND = [...(where.AND || []), { participantId: { notIn: keepOut } }];
  // Entries from organizers or reviewers of this event.
  if (filters.by && filters.by.length) {
    const team = (await prisma.contestMembership.findMany({ where: { contestId, status: 'active', role: { in: filters.by } }, select: { userId: true } })).map((m) => m.userId);
    where.AND = [...(where.AND || []), { participantId: { in: team } }];
  }
  // On hold: out of the waiting queue; the "On hold" filter shows only them.
  if (filters.held) where.AND = [...(where.AND || []), { metadata: { contains: '"hold":{' } }];
  else if (mode === 'waiting') where.AND = [...(where.AND || []), { NOT: { metadata: { contains: '"hold":{' } } }];
  const order = QUEUE_SORTS[filters.sort] || QUEUE_SORTS.oldest;
  // Big events: the window works on the first 3000 in this order (enough to move through); the total is counted apart.
  const CAP = 3000;
  const candidates = await prisma.submission.findMany({ where, orderBy: [...order, { id: 'asc' }], select: { id: true }, take: CAP });
  const more = candidates.length === CAP ? await prisma.submission.count({ where }) : null;
  // Entries that already have all their reviews are waiting to be decided, not for this person.
  // Counted apart (counting inside the query above is slow on big events).
  // Entries at the event's most reviews are closed to anyone who hasn't reviewed them.
  let list = candidates;
  const maxReviews = participation.read(settings).rules.maxReviews;
  if ((mode === 'waiting' || (mode === 'open' && maxReviews)) && candidates.length) {
    const full = new Set<number>();
    for (let i = 0; i < candidates.length; i += 5000) {
      const ids = candidates.slice(i, i + 5000).map((c) => c.id);
      const counts = await prisma.review.groupBy({ by: ['submissionId'], where: { submissionId: { in: ids } }, _count: { _all: true } });
      const mine = mode === 'open' ? new Set((await prisma.review.findMany({ where: { submissionId: { in: ids }, jurorId }, select: { submissionId: true } })).map((r) => r.submissionId)) : new Set<number>();
      for (const r of counts) {
        const n = r._count._all;
        if ((mode === 'waiting' && n >= required) || (maxReviews && n >= maxReviews && !mine.has(r.submissionId))) full.add(r.submissionId);
      }
    }
    list = candidates.filter((c) => !full.has(c.id));
  }
  // The next one is the one after "after" in this order (from the start once past the end).
  const from = after ? list.findIndex((c) => c.id === after) : -1;
  const next = (from >= 0 ? list[from + 1] : null) || (from >= 0 ? list.find((c) => c.id !== after) : list[0]) || null;
  const reviewedByMe = await prisma.review.count({ where: { contestId, jurorId } });
  return { nextId: next ? next.id : null, remaining: more != null ? Math.max(list.length, more - (candidates.length - list.length)) : list.length, reviewedByMe, mode, ids: list.map((c) => c.id) };
}

// One page of the queue (in its order) for the entry picker, optionally searched by title.
async function queuePage({ ids, q = '', page = 1, perPage = 30 }: Loose): Promise<Loose> {
  let pool = ids;
  if (q) {
    const hits = await prisma.submission.findMany({ where: { id: { in: ids }, title: { contains: q } }, select: { id: true } });
    const set = new Set(hits.map((h) => h.id));
    pool = ids.filter((id: number) => set.has(id));
  }
  const slice = pool.slice((page - 1) * perPage, page * perPage);
  const rows = await prisma.submission.findMany({ where: { id: { in: slice } }, select: { id: true, title: true, wordCount: true, status: true, participant: { select: { username: true } } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return { items: slice.map((id: number) => byId.get(id)).filter(Boolean).map((r: Loose) => ({ ...r, position: ids.indexOf(r.id) + 1 })), total: pool.length, more: page * perPage < pool.length };
}

// Orders of the review queue.
const QUEUE_SORTS: Record<string, Loose[]> = {
  oldest: [{ submittedAt: 'asc' }],
  newest: [{ submittedAt: 'desc' }],
  'words-desc': [{ wordCount: { sort: 'desc', nulls: 'last' } }],
  'words-asc': [{ wordCount: { sort: 'asc', nulls: 'last' } }],
  title: [{ title: 'asc' }],
};

// Each jury member's work: reviews, accepted and rejected, and when they last reviewed.
async function juryActivity(contestId: number, { wiki }: Loose = {}): Promise<Loose[]> {
  const where = { contestId, ...(wiki && { submission: { wiki } }) };
  const [byDecision, last, agreeRows] = await Promise.all([
    prisma.review.groupBy({ by: ['jurorId', 'decision'], where, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['jurorId'], where, _max: { updatedAt: true } }),
    // Agreement: on decided entries that had at least two reviews, how often the reviewer's
    // verdict matched the decision.
    prisma.$queryRaw<Loose[]>`
      SELECT r.jurorId AS jurorId, COUNT(*) AS n,
             SUM((r.decision = 'accept' AND s.status = 'approved') OR (r.decision = 'reject' AND s.status = 'rejected')) AS agree
      FROM Review r JOIN Submission s ON s.id = r.submissionId
      WHERE r.contestId = ${contestId} ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty}
        AND s.status IN ('approved', 'rejected')
        AND (SELECT COUNT(*) FROM Review r2 WHERE r2.submissionId = r.submissionId) >= 2
      GROUP BY r.jurorId`,
  ]);
  // Assigned to each reviewer, and how many of those still wait for their review.
  const assignedRows = await prisma.$queryRaw<Loose[]>`
    SELECT a.jurorId AS jurorId, COUNT(*) AS assigned,
           SUM(s.status NOT IN ('approved', 'rejected', 'withdrawn') AND NOT EXISTS (SELECT 1 FROM Review r WHERE r.submissionId = a.submissionId AND r.jurorId = a.jurorId)) AS remaining
    FROM ReviewAssignment a JOIN Submission s ON s.id = a.submissionId
    WHERE a.contestId = ${contestId} ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty} AND s.status <> 'withdrawn'
    GROUP BY a.jurorId`;
  const assigned = new Map(assignedRows.map((a) => [Number(a.jurorId), { n: Number(a.assigned), left: Number(a.remaining || 0) }]));
  for (const id of assigned.keys()) if (!last.some((r) => r.jurorId === id)) last.push({ jurorId: id, _max: { updatedAt: null } } as (typeof last)[number]);
  const agreement = new Map(agreeRows.map((a) => [Number(a.jurorId), { n: Number(a.n), pct: Number(a.n) ? Math.round((Number(a.agree) / Number(a.n)) * 100) : null }]));
  const users = await prisma.user.findMany({ where: { id: { in: last.map((r) => r.jurorId) } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const rows = last.map((r) => {
    const of = (d: string) => byDecision.find((x) => x.jurorId === r.jurorId && x.decision === d)?._count._all || 0;
    const ag = agreement.get(r.jurorId);
    const as = assigned.get(r.jurorId);
    return { id: r.jurorId, username: name[r.jurorId], assigned: as ? as.n : null, remaining: as ? as.left : null, accepted: of('accept'), rejected: of('reject'), reviews: of('accept') + of('reject'), lastAt: r._max.updatedAt, agreement: ag ? ag.pct : null, agreementOf: ag ? ag.n : 0 };
  });
  const most = Math.max(1, ...rows.map((r) => r.reviews));
  return rows.sort((x, y) => y.reviews - x.reviews).map((r) => ({ ...r, share: Math.round((r.reviews / most) * 100) }));
}

async function entryForReview(contestId: number, submissionId: number) {
  return prisma.submission.findFirst({
    where: { id: submissionId, contestId },
    include: {
      participant: { select: { id: true, username: true } },
      submittedBy: { select: { id: true, username: true } },
      reviews: { include: { juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } },
    },
  });
}

/**
 * Saves (or updates) one jury member's review, then decides the entry once it
 * has enough reviews. Returns { status, decided }.
 */
// Why this person can't review this entry (null when they can): already decided, their own,
// not assigned to them (assigned modes), or it already has the most reviews the event allows.
// Someone who already reviewed it can always correct their review.
// Organizers may change any decision; reviewers may change their own at any time.
// "Under review" (on hold): one reviewer keeps an entry for up to three days; others cannot review it
// meanwhile. Only where an entry needs one review; at most three per reviewer in an event.
const HOLD_DAYS = 3;
const holdOf = (submission: Loose): Loose | null => { let m: Loose = {}; try { m = JSON.parse(submission.metadata || '{}'); } catch { m = {}; } const h = m.hold; const end = h && h.at ? (h.until ? new Date(h.until).getTime() : new Date(h.at).getTime() + HOLD_DAYS * 864e5) : 0; return end && Date.now() < end ? h : null; };
// The event's limits for it: days one reviewer may keep an entry (0: not allowed) and how many at once; 3 and 3 at most.
const holdRules = (settings: Loose): { days: number; max: number } => { const r = participation.read(settings).rules; const days = Math.min(HOLD_DAYS, Math.max(0, Number.parseInt(r.holdDays, 10))); const max = Math.min(3, Math.max(1, Number.parseInt(r.holdMax, 10) || 3)); return { days: Number.isFinite(days) ? days : HOLD_DAYS, max }; };
// Holds older than three days lapse: the entry goes back to the queue.
// Looked at most every ten minutes per event (the page asks on every view).
const holdSweeps = new Map<number, number>();
async function releaseStaleHolds(contestId: number): Promise<void> {
  if (Date.now() - (holdSweeps.get(contestId) || 0) < 600000) return;
  holdSweeps.set(contestId, Date.now());
  const held = await prisma.submission.findMany({ where: { contestId, metadata: { contains: '"hold":{' } }, select: { id: true, metadata: true } });
  for (const s of held) {
    if (holdOf(s)) continue;
    let m: Loose = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { continue; }
    delete m.hold;
    await prisma.submission.update({ where: { id: s.id }, data: { metadata: JSON.stringify(m) } });
  }
}

type Block = string | { text: string; name: string } | null;
async function reviewBlock(settings: Loose, submission: Loose, actorId: number, { contest = null, permissions = null }: { contest?: Loose | null; permissions?: Set<string> | null } = {}): Promise<Block> {
  if (contest && archivedFor(contest, permissions)) return 'This event is over: it can no longer change.';
  if (contest && reviewsLocked(contest, settings)) return 'The results are out: reviews are locked.';
  if (submission.reviews.some((r: Loose) => r.jurorId === actorId)) return null;
  const organizer = permissions && (permissions.has('manageEvent') || permissions.has('manageAppeals'));
  { const h = holdOf(submission); if (h && h.byId && h.byId !== actorId && !organizer) return { text: '{name} is considering this entry.', name: h.by }; }
  if (!REVIEWABLE.includes(submission.status) && !organizer) return 'This entry has already been decided.';
  if (settings.roundPaused && !organizer) return 'This round is paused.';
  if (settings.roundJurors && !organizer && !settings.roundJurors.includes(actorId)) return 'You are not on the jury of this round.';
  if (submission.participantId === actorId && !settings.selfReview) return "You can't review your own entry.";
  if (await prisma.reviewConflict.count({ where: { contestId: submission.contestId, jurorId: actorId, participantId: submission.participantId } })) return 'You have a conflict of interest with this participant.';
  if (assignedMode(settings)) {
    const given = await prisma.reviewAssignment.findMany({ where: { submissionId: submission.id }, select: { jurorId: true, juror: { select: { username: true } } } });
    // An entry given to no one is open to every reviewer.
    if (given.length && !given.some((a) => a.jurorId === actorId)) return { text: 'This entry is given to {name}.', name: given.map((a) => a.juror.username).join(', ') };
  }
  const maxReviews = participation.read(settings).rules.maxReviews;
  if (maxReviews && submission.reviews.length >= maxReviews) return 'This entry already has all the reviews it takes.';
  return null;
}

// The review lock: opening an entry in the review window holds it for 15 minutes, so two
// reviewers don't decide the same one at once. Opening another entry, or deciding, lets it go.
// Returns who holds it when someone else does ({ username, until }), else null.
const LOCK_MS = 15 * 60 * 1000;
async function takeLock(contestId: number, submissionId: number, userId: number): Promise<{ username: string; until: Date | null } | null> {
  const now = new Date();
  await prisma.submission.updateMany({ where: { contestId, reviewLockBy: userId, id: { not: submissionId } }, data: { reviewLockBy: null, reviewLockUntil: null } });
  const got = await prisma.submission.updateMany({
    where: { id: submissionId, contestId, OR: [{ reviewLockBy: null }, { reviewLockBy: userId }, { reviewLockUntil: { lt: now } }] },
    data: { reviewLockBy: userId, reviewLockUntil: new Date(now.getTime() + LOCK_MS) },
  });
  if (got.count) return null;
  const row = await prisma.submission.findUnique({ where: { id: submissionId }, select: { reviewLockBy: true, reviewLockUntil: true } });
  if (!row || !row.reviewLockBy) return null;
  const u = await prisma.user.findUnique({ where: { id: row.reviewLockBy }, select: { username: true } });
  return { username: u ? u.username : '', until: row.reviewLockUntil };
}
function releaseLock(submissionId: number, userId: number) {
  return prisma.submission.updateMany({ where: { id: submissionId, reviewLockBy: userId }, data: { reviewLockBy: null, reviewLockUntil: null } });
}
// Entries someone else has open right now, for the queue list: Map(submissionId -> username).
async function locksAmong(ids: number[], userId: number | null): Promise<Map<number, string>> {
  if (!ids.length) return new Map();
  const rows = await prisma.submission.findMany({ where: { id: { in: ids }, reviewLockBy: { not: null, ...(userId && { not: userId }) }, reviewLockUntil: { gt: new Date() } }, select: { id: true, reviewLockBy: true } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.reviewLockBy as number))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return new Map(rows.filter((r) => r.reviewLockBy !== userId).map((r): [number, string] => [r.id, users.get(r.reviewLockBy as number) || '']));
}

// Two saves of one review at once (a double click, two tabs): MariaDB says the row changed (1020,
// Prisma P2034), or the first save of a review lands twice (P2002). The transaction is run again, a few
// times, before giving up.
async function txRetry<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, opts?: Loose): Promise<T> {
  for (let i = 0; ; i += 1) {
    try { return await prisma.$transaction(fn, opts); } catch (err) {
      const e = err as Loose;
      const clash = e && (e.code === 'P2034' || e.code === 'P2002' || /1020|Record has changed since last read|deadlock/i.test(String(e.message)));
      if (!clash || i >= 3) throw err;
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

async function saveReview({ actor, contest, settings, submission, decision, marks, score, comment, source = '', notify = 'auto', note = '', permissions = null, checks = null }: Loose): Promise<{ status: string; decided: boolean }> {
  // The event's checklist comes first: a failing answer rejects the entry (no stars or score needed),
  // with the question as the reason. Only when every answer passes do the stars or the score decide.
  // The checklist belongs to Yes / No marking (a photo event's screening round).
  const list: participation.ChecklistItem[] = checks && !['stars', 'number'].includes(settings.reviewMethod) ? participation.read(settings).checklist : [];
  const failed = list.filter((c, i) => checks[i] === c.reject);
  let given: { decision: string; marks: Loose; points: number };
  if (failed.length) {
    given = { decision: 'reject', marks: {}, points: 0 };
    if (!String(comment || '').trim()) comment = failed.map((c) => c.q).join(' · ');
  } else {
    // Accepting counts unanswered checklist questions as passed: only a failing answer stops it.
    given = verdict(settings, { decision, marks, score });
  }
  decision = given.decision;
  if (decision === 'reject' && !String(comment || '').trim()) throw new ReviewError('Give a reason to reject.');
  const blocked = await reviewBlock(settings, submission, actor.id, { contest, permissions });
  if (blocked) throw new ReviewError(typeof blocked === 'string' ? blocked : blocked.text.replace('{name}', blocked.name), 403);
  const scored = given;
  const required = Math.max(1, settings.requiredReviews || 1);

  return txRetry(async (tx) => {
    const data = { decision, marks: JSON.stringify(scored.marks), points: scored.points, comment: String(comment || '').trim().slice(0, 2000), source };
    // A changed decision keeps the earlier one in the entry's history.
    const earlier = submission.reviews.find((r: Loose) => r.jurorId === actor.id);
    if (earlier && earlier.decision !== decision) {
      await tx.submissionHistory.create({ data: { submissionId: submission.id, actorId: actor.id, action: 'review_changed', previousValue: earlier.decision, newValue: decision, note: data.comment.slice(0, 500) || null } });
    }
    await tx.review.upsert({
      where: { submissionId_jurorId: { submissionId: submission.id, jurorId: actor.id } },
      update: data,
      create: { ...data, contestId: contest.id, submissionId: submission.id, jurorId: actor.id },
    });
    const reviews = await tx.review.findMany({ where: { submissionId: submission.id }, orderBy: { createdAt: 'asc' } });
    // An organizer's override (set by hand) keeps the final value; the jury's is kept beside it.
    const fresh = await tx.submission.findUnique({ where: { id: submission.id }, select: { id: true, metadata: true, round: true, status: true, score: true } });
    const fin = settled(fresh || submission, decide(reviews, settings), settings);
    const { status, score } = fin;
    // Reviewers newly disagreeing on it: the organizers hear (once, when it starts).
    if (disagreement(reviews, settings) && !disagreement(submission.reviews, settings)) {
      const orgs = await tx.contestMembership.findMany({ where: { contestId: contest.id, role: 'organizer', status: 'active', userId: { not: actor.id } }, select: { userId: true } });
      await notifications.notify(orgs.map((o) => o.userId), {
        kind: 'review.split',
        message: 'Reviewers disagree on “{title}” in {event}.',
        params: { title: submission.title, event: contest.title },
        link: `${pathOf(contest)}/patrol?show=split#patrol-list`,
        contestId: contest.id,
      }, tx);
    }
    if (status !== submission.status || score !== submission.score || fin.metadata) {
      await tx.submission.update({
        where: { id: submission.id },
        data: {
          status,
          score,
          ...(fin.metadata && { metadata: fin.metadata }),
          ...(status !== submission.status && {
            history: { create: { actorId: actor.id, action: 'reviewed', previousValue: submission.status, newValue: status, note: `${reviews.length}/${required}` } },
          }),
        },
      });
    }
    // The participant hears when their entry is decided (if the event notifies participants).
    // Not accepted: the bell rings by itself. Otherwise the reviewer chooses (bell, on-wiki message or nothing).
    const said = String(comment || '').trim();
    const ring = notify === 'bell' || notify === 'onwiki' || (notify === 'auto' && (status === 'rejected' || said));
    // Hidden until results: the participant hears nothing before the results are published.
    if (ring && !(hiddenMode(settings) && !contest.resultsPublishedAt) && (status !== submission.status || said) && ['approved', 'rejected'].includes(status) && settings.participantNotificationsEnabled !== false && submission.participantId !== actor.id) {
      await notifications.notify(submission.participantId, {
        kind: 'entry.decided',
        message: note || (status === 'approved' ? (said ? 'Your entry “{title}” in {event} was accepted. Note: {note}' : 'Your entry “{title}” in {event} was accepted.') : (said ? 'Your entry “{title}” in {event} was not accepted. Reason: {note}' : 'Your entry “{title}” in {event} was not accepted.')),
        params: { title: submission.title, event: contest.title, note: said.slice(0, 300) },
        link: `${pathOf(contest)}/submissions?mine=1`,
        contestId: contest.id,
      }, tx);
    }
    // No activity-log row per review: the review and the entry's history already record it,
    // and big events have hundreds of thousands of them.
    return { status, decided: status !== 'under_review' };
  });
}

// Review progress: totals and each jury member's count.
async function progress(contestId: number, { wiki }: Loose = {}) {
  const where = { contestId, ...(wiki && { wiki }) };
  const [byStatus, byJuror] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['jurorId'], where: { contestId, ...(wiki && { submission: { wiki } }) }, _count: { _all: true } }),
  ]);
  const count = (statuses: string[]): number => byStatus.filter((r) => statuses.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
  const users = await prisma.user.findMany({ where: { id: { in: byJuror.map((r) => r.jurorId) } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  return {
    waiting: count(REVIEWABLE),
    decided: count(['approved', 'rejected']),
    approved: count(['approved']),
    rejected: count(['rejected']),
    jurors: byJuror.map((r) => ({ username: name[r.jurorId], reviews: r._count._all })).sort((a, b) => b.reviews - a.reviews),
  };
}

// upheld: the entry goes back to the jury; dismissed: the earlier decision stands.
// Who may settle an appeal: the entry's own reviewers and organizers (manageAppeals), any way.
async function appealRights({ actor, permissions, appeal }: Loose): Promise<{ accept: boolean; uphold: boolean; dismiss: boolean }> {
  const reviewed = await prisma.review.count({ where: { submissionId: appeal.submissionId, jurorId: actor.id } });
  const superuser = !!(permissions && permissions.has('deleteAnything'));
  const manager = !!(permissions && permissions.has('manageAppeals'));
  const may = !!reviewed || manager || superuser;
  return { accept: may, uphold: may, dismiss: may };
}

// accept: the entry is accepted; uphold: back to the reviewers; dismiss: the decision stands.
async function resolveAppeal({ actor, contest, appealId, action, response, permissions = null, settings = null }: Loose): Promise<void> {
  if (!['uphold', 'dismiss', 'accept'].includes(action)) throw new ReviewError('Unknown action.');
  if (archivedFor(contest, permissions)) throw new ReviewError('This event is over: it can no longer change.');
  const found = await prisma.appeal.findFirst({ where: { id: appealId, contestId: contest.id } });
  if (found && permissions) {
    const rights: Loose = await appealRights({ actor, permissions, appeal: found });
    if (!rights[action]) throw new ReviewError(action === 'dismiss' ? 'Someone who did not review this entry decides to dismiss.' : "You don't have permission to do that.", 403);
  }
  if (action === 'accept') return acceptOnAppeal({ actor, contest, appealId, response, settings });
  return prisma.$transaction(async (tx) => {
    const appeal = await tx.appeal.findFirst({ where: { id: appealId, contestId: contest.id, status: 'open' }, include: { submission: true } });
    if (!appeal || appeal.submission.status !== 'appealed') throw new ReviewError('That appeal is already closed.');
    const upheld = action === 'uphold';
    const history = await tx.submissionHistory.findFirst({ where: { submissionId: appeal.submissionId, action: 'appealed' }, orderBy: { id: 'desc' } });
    const previous = history?.previousValue || 'rejected';
    const settled = await tx.appeal.updateMany({ where: { id: appeal.id, status: 'open' }, data: { status: upheld ? 'upheld' : 'dismissed', response: String(response || '').trim().slice(0, 2000), resolvedById: actor.id, resolvedAt: new Date() } });
    if (settled.count !== 1) throw new ReviewError('That appeal is already closed.');
    if (upheld) await tx.review.deleteMany({ where: { submissionId: appeal.submissionId } });
    // The appeal won: a score or decision set by hand gives way (kept in the history). Dismissed: it stays.
    if (upheld) await dropOverrideForAppeal(tx, actor, contest, appeal.submission);
    const status = upheld ? 'under_review' : previous;
    await tx.submission.update({
      where: { id: appeal.submissionId },
      data: { status, score: upheld ? null : appeal.submission.score, history: { create: { actorId: actor.id, action: upheld ? 'appeal_upheld' : 'appeal_dismissed', previousValue: 'appealed', newValue: status } } },
    });
    await notifications.notify(appeal.submission.participantId, {
      kind: 'appeal.resolved',
      message: upheld ? 'Your appeal for “{title}” was upheld: the entry will be reviewed again.' : 'Your appeal for “{title}” was dismissed.',
      params: { title: appeal.submission.title },
      link: `${pathOf(contest)}/submissions/${appeal.submissionId}`,
      contestId: contest.id,
    }, tx);
    await audit.record({ actorId: actor.id, contestId: contest.id, action: `appeal.${upheld ? 'upheld' : 'dismissed'}`, entityType: 'Submission', entityId: appeal.submissionId, details: { title: appeal.submission.title } }, tx);
  });
}

// An accepted (or upheld) appeal takes away an organizer's override: an entry-history row and an audit row say so.
async function dropOverrideForAppeal(tx: Prisma.TransactionClient, actor: Loose, contest: Loose, sub: Loose): Promise<void> {
  const m = metaOf(sub);
  if (!m.override) return;
  const o = m.override as Loose;
  delete m.override;
  await tx.submission.update({ where: { id: sub.id }, data: { metadata: JSON.stringify(m), history: { create: { actorId: actor.id, action: 'override_removed', previousValue: `${sub.status} · ${fmtScore(sub.score)}`, newValue: 'appeal', note: `Removed by accepted appeal. Was: ${String(o.reason || '').slice(0, 400)}` } } } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'submission.override_removed', entityType: 'Submission', entityId: sub.id, details: { title: sub.title, note: 'removed by accepted appeal', removed: { score: o.score, decision: o.decision, reason: o.reason, by: o.by }, byAppeal: true } }, tx);
}

// The reviewer (or an organizer) accepts the entry: its reviews become "accept" and it is decided as accepted.
async function acceptOnAppeal({ actor, contest, appealId, response, settings }: Loose): Promise<void> {
  settings = settings || await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  return prisma.$transaction(async (tx) => {
    const appeal = await tx.appeal.findFirst({ where: { id: appealId, contestId: contest.id, status: 'open' }, include: { submission: true } });
    if (!appeal || appeal.submission.status !== 'appealed') throw new ReviewError('That appeal is already closed.');
    const sid = appeal.submissionId;
    // The appeal wins over a score or decision set by hand (kept in the history).
    await dropOverrideForAppeal(tx, actor, contest, appeal.submission);
    const settled = await tx.appeal.updateMany({ where: { id: appeal.id, status: 'open' }, data: { status: 'upheld', response: String(response || '').trim().slice(0, 2000), resolvedById: actor.id, resolvedAt: new Date() } });
    if (settled.count !== 1) throw new ReviewError('That appeal is already closed.');
    // A reject turned accept gets an accept's points: 1 in Yes/No, at least the pass mark for a score.
    const method = settings.reviewMethod;
    const acceptPoints = (old: unknown): number => (method === 'yesno' ? 1 : ['stars', 'number'].includes(method) ? Math.max(Number(old) || 0, Number(settings.passScore) || 0) : Number(old) || 0);
    const mine = await tx.review.findUnique({ where: { submissionId_jurorId: { submissionId: sid, jurorId: actor.id } } });
    if (!mine) await tx.review.create({ data: { contestId: contest.id, submissionId: sid, jurorId: actor.id, decision: 'accept', points: acceptPoints(0), comment: '' } });
    for (const r of await tx.review.findMany({ where: { submissionId: sid, decision: 'reject' }, select: { id: true, points: true } })) {
      await tx.review.update({ where: { id: r.id }, data: { decision: 'accept', points: acceptPoints(r.points) } });
    }
    const reviews = await tx.review.findMany({ where: { submissionId: sid } });
    const { score } = decide(reviews, settings);
    await tx.submission.update({ where: { id: sid }, data: { status: 'approved', score, history: { create: { actorId: actor.id, action: 'appeal_accepted', previousValue: 'appealed', newValue: 'approved' } } } });
    await notifications.notify(appeal.submission.participantId, { kind: 'appeal.resolved', message: 'Your appeal for “{title}” was accepted: the entry is now accepted.', params: { title: appeal.submission.title }, link: `${pathOf(contest)}/submissions/${sid}`, contestId: contest.id }, tx);
    await audit.record({ actorId: actor.id, contestId: contest.id, action: 'appeal.accepted', entityType: 'Submission', entityId: sid, details: { title: appeal.submission.title } }, tx);
  });
}

function appeals(contestId: number) {
  return prisma.appeal.findMany({
    where: { contestId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: { submission: { select: { id: true, title: true, url: true, wiki: true, status: true, wordCount: true, reviews: { select: { jurorId: true, decision: true, comment: true, juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } } } }, user: { select: { username: true } }, resolvedBy: { select: { username: true } } },
  });
}

async function handOver({ actor, contest, settings, submissionId, toId }: Loose): Promise<void> {
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: contest.id } });
  if (!entry) throw new ReviewError('That entry no longer exists.');
  if (toId === actor.id || toId === entry.participantId) throw new ReviewError('Choose another reviewer.');
  if (!(await jurorsFor(contest.id, entry.wiki, settings)).includes(toId)) throw new ReviewError('This person is not on the reviewers for this wiki.');
  if (settings.reviewAssignment === 'assigned') {
    await prisma.reviewAssignment.deleteMany({ where: { contestId: contest.id, submissionId, jurorId: actor.id } });
    await prisma.reviewAssignment.upsert({ where: { submissionId_jurorId: { submissionId, jurorId: toId } }, update: {}, create: { contestId: contest.id, submissionId, jurorId: toId, assignedById: actor.id } });
  }
  await notifications.notify(toId, {
    kind: 'review.handover',
    message: settings.reviewAssignment === 'assigned' ? '{who} handed you “{title}” to review in {event}.' : '{who} asks you to review “{title}” in {event}.',
    params: { who: actor.username, title: entry.title, event: contest.title },
    link: `${pathOf(contest)}/review?entry=${submissionId}`,
    contestId: contest.id,
  });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'review.handover', entityType: 'Submission', entityId: submissionId, details: { title: entry.title, to: toId } });
}

// Reviewers who could take this entry (for the hand-over list).
async function handOverChoices({ contest, settings, entry, me }: Loose): Promise<{ id: number; username: string }[]> {
  const ids = (await jurorsFor(contest.id, entry.wiki, settings)).filter((id) => id !== me && id !== entry.participantId);
  if (!ids.length) return [];
  return prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true }, orderBy: { username: 'asc' } });
}
// The review window's tools.

// One decision and comment for many entries; what was saved and what stood in the way (as messages).
async function bulkSave({ actor, contest, settings, ids, decision, marks = {}, comment, source = 'bulk', permissions = null, canJudge = () => true }: Loose): Promise<{ saved: number; problems: string[] }> {
  const list = ([] as unknown[]).concat(ids || []).map(Number).filter(Boolean).slice(0, 500);
  let saved = 0;
  const problems = new Set<string>();
  for (const id of list) {
    const entry = await entryForReview(contest.id, id);
    if (!entry || !canJudge(entry)) { problems.add('Some entries are not yours to review.'); continue; }
    try {
      await saveReview({ actor, contest, settings, submission: entry, decision, marks, comment, source, permissions });
      saved += 1;
    } catch (err) {
      if (!(err instanceof ReviewError)) throw err;
      problems.add(err.message);
    }
  }
  return { saved, problems: [...problems] };
}

// The entry decided again from the reviews it has (none left: waiting again).
async function redecide(submissionId: number, settings: Loose): Promise<void> {
  const s = await prisma.submission.findUnique({ where: { id: submissionId } });
  const left = await prisma.review.findMany({ where: { submissionId }, orderBy: { createdAt: 'asc' } });
  const next = left.length ? decide(left, settings) : { status: 'pending', score: null };
  if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id: s.id }, data: settled(s, next, settings) });
}

// One review deleted; the entry is decided again from the reviews left. False when there was no such review.
async function deleteReview({ actor, contest, settings, submissionId, reviewId }: Loose): Promise<boolean> {
  const r = await prisma.review.findFirst({ where: { id: reviewId, submissionId, contestId: contest.id }, include: { juror: { select: { username: true } } } });
  if (!r) return false;
  await prisma.review.delete({ where: { id: r.id } });
  const s = await prisma.submission.findUnique({ where: { id: r.submissionId } });
  await redecide(r.submissionId, settings);
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'review.deleted', entityType: 'Submission', entityId: r.submissionId, details: { title: s?.title, juror: r.juror.username, decision: r.decision } });
  return true;
}

// Patrol: the entry goes back to the reviewers (its reviews cleared), and its "shrunk" flag counts as seen.
async function reopenEntry({ actor, contestId, submission }: Loose): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.review.deleteMany({ where: { submissionId: submission.id } });
    await tx.submission.update({ where: { id: submission.id }, data: { status: 'under_review', score: null, history: { create: { actorId: actor.id, action: 'patrol_reopened', previousValue: submission.status, newValue: 'under_review' } } } });
  });
  await markSeen(submission, 'shrunk').catch(() => null);
  await audit.record({ actorId: actor.id, contestId, action: 'patrol.reopened', entityType: 'Submission', entityId: submission.id, details: { title: submission.title } });
}

// A reviewer's favourite photos (a double click adds one once).
async function setFave({ contestId, userId, submissionId, on }: Loose): Promise<void> {
  if (on) await prisma.fave.createMany({ data: [{ contestId, userId, submissionId }], skipDuplicates: true });
  else await prisma.fave.deleteMany({ where: { userId, submissionId } });
}

// A reviewer reports a problem with an entry: it goes into the entry's history and to the organizers' bell.
async function flagEntry({ actor, contest, submission, why, link }: Loose): Promise<void> {
  await prisma.submissionHistory.create({ data: { submissionId: submission.id, actorId: actor.id, action: 'flagged', note: why } });
  const orgs = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: 'organizer', status: 'active', userId: { not: actor.id } }, select: { userId: true }, distinct: ['userId'] });
  await notifications.notify(orgs.map((o) => o.userId), { kind: 'entry.flagged', message: 'A juror reported a problem with “{title}” in {event}.', params: { title: submission.title, event: contest.title }, link, contestId: contest.id });
}

// A participant may appeal a decision on their own entry: while the event is not over, once results are
// out when hidden, when the event takes appeals, for a decided-against entry, before the appeal deadline.
const APPEALABLE = ['rejected', 'disqualified'];
function canAppeal({ submission, contest, settings, user, now = new Date() }: Loose): boolean {
  if (!user || submission.participantId !== user.id) return false;
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  // Hidden until results: nothing to appeal against before the results are out.
  if (hiddenMode(settings) && !contest.resultsPublishedAt) return false;
  if (!settings.appealsEnabled || !APPEALABLE.includes(submission.status)) return false;
  const appealRule = participation.read(settings).rules.appeals;
  if (appealRule === 'off' || (appealRule === 'rejected' && submission.status !== 'rejected')) return false;
  return !contest.appealDeadline || now <= contest.appealDeadline;
}

/** A participant's appeal: the entry goes to "appealed" and its reviewers are told. */
async function createAppeal({ user, contest, settings, submission, reason }: Loose): Promise<Loose> {
  if (!canAppeal({ submission, contest, settings, user })) throw new ReviewError('This entry cannot be appealed.');
  reason = String(reason || '').trim();
  if (reason.length < 10 || reason.length > 2000) throw new ReviewError('Explain the appeal in 10 to 2000 characters.');
  const maxAppeals = participation.read(settings).rules.maxAppeals || 1;
  if ((await prisma.appeal.count({ where: { submissionId: submission.id } })) >= maxAppeals) throw new ReviewError('This entry cannot be appealed again.');
  // While the event runs, the page as it is now replaces the entry's revision; after the end the end-time revision stays.
  if (running(contest) && !resultsFinal(contest, settings)) await repin(submission).catch(() => null);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.submission.updateMany({ where: { id: submission.id, status: submission.status }, data: { status: 'appealed' } });
    if (claimed.count !== 1) throw new ReviewError('This entry cannot be appealed.');
    const appeal = await tx.appeal.create({ data: { contestId: contest.id, submissionId: submission.id, userId: user.id, reason } });
    await tx.submissionHistory.create({ data: { submissionId: submission.id, actorId: user.id, action: 'appealed', previousValue: submission.status, newValue: 'appealed', note: reason.slice(0, 500) } });
    await audit.record({ actorId: user.id, contestId: contest.id, action: 'appeal.created', entityType: 'Submission', entityId: submission.id, details: { title: submission.title } }, tx);
    const judges = await tx.review.findMany({ where: { submissionId: submission.id }, select: { jurorId: true } });
    for (const id of new Set(judges.map((j) => j.jurorId))) {
      await notifications.notify(id, { kind: 'appeal.created', message: 'An entry you reviewed, “{title}” in {event}, was appealed.', params: { title: submission.title, event: contest.title }, link: `${pathOf(contest)}/patrol?show=appeals`, contestId: contest.id }, tx);
    }
    return appeal;
  });
}

// Many reviews deleted at once (ticked entries): organizers and superusers any, others only their own;
// each entry touched is decided again from the reviews left. How many reviews went.
async function deleteReviews({ contestId, settings, ids, actorId, higher }: { contestId: number; settings: Loose; ids: unknown; actorId: number; higher: boolean }): Promise<number> {
  const list = ([] as unknown[]).concat(ids || []).map(Number).filter(Number.isInteger).slice(0, 500);
  const where = { contestId, submissionId: { in: list }, ...(higher ? {} : { jurorId: actorId }) };
  // Reviewers' own reviews stay once the results are out (until an organizer reopens reviews).
  if (!higher && reviewsLocked(await prisma.contest.findUnique({ where: { id: contestId }, select: { resultsPublishedAt: true } }), settings)) throw new ReviewError('The results are out: reviews are locked.', 409);
  const gone = await prisma.review.findMany({ where, select: { submissionId: true } });
  await prisma.review.deleteMany({ where });
  for (const id of new Set(gone.map((g) => g.submissionId))) {
    const s = await prisma.submission.findUnique({ where: { id } });
    const left = await prisma.review.findMany({ where: { submissionId: id }, orderBy: { createdAt: 'asc' } });
    const next = left.length ? decide(left, settings) : { status: 'pending', score: null };
    if (s && ['pending', 'validated', 'under_review', 'approved', 'rejected'].includes(s.status)) await prisma.submission.update({ where: { id }, data: settled(s, next, settings) });
  }
  return gone.length;
}

export {
  APPEALABLE, canAppeal, createAppeal, deleteReviews,
  bulkSave, redecide, deleteReview, reopenEntry, setFave, flagEntry,
  REVIEWABLE, DECISIONS, METHODS, DECISION_RULES, QUEUE_SORTS, HOLD_DAYS, LOCK_MS, ReviewError,
  markScheme, scoreMarks, verdict, pointsGap, disagreement, assignedMode, decide,
  OVERRIDABLE, overrideOf, settled, setOverride, clearOverride,
  queue, queuePage, juryActivity, entryForReview,
  holdOf, holdRules, releaseStaleHolds, reviewBlock, takeLock, releaseLock, locksAmong,
  saveReview, progress, appealRights, resolveAppeal, appeals, handOver, handOverChoices,
};
export type { Block, Override };
