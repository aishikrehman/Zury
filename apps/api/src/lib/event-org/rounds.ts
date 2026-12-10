// The rounds page of photo events: the later rounds set, the round under way closed (the entries that
// go through move on), or the last close undone; per-round figures and CSV lists.
// What the review itself uses (all, meta, current, overlay) is in @zury/core's rounds.
import { prisma } from '@zury/db';
import { audit, rounds as core, assignment, review, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';
import { rulesFor } from './inherit';

export class RoundError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}

const day = (v: unknown): string | null => { const d = v ? new Date(v as string) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null; };
const num = (v: unknown, d: number | null = null): number => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Number(v)) as number;

function cleanRound(r: Loose): core.RoundDef {
  const method = core.METHODS.includes(r && r.method) ? r.method : 'stars';
  const advance = core.ADVANCE.includes(r && r.advance) ? r.advance : 'top';
  return {
    name: String((r && r.name) || '').trim().slice(0, 80),
    method,
    requiredReviews: Math.max(1, Math.min(20, Math.round(num(r && r.requiredReviews, 1)))),
    scoreMin: method === 'number' ? num(r && r.scoreMin, 0) : null,
    scoreMax: method === 'number' ? num(r && r.scoreMax, 10) : null,
    advance,
    top: Math.max(1, Math.round(num(r && r.top, 10))),
    minScore: num(r && r.minScore, 0),
    due: day(r && r.due),
  };
}

export async function save({ actorId, contest, list, round1Due, metaList }: { actorId: number; contest: Loose; list: Loose[]; round1Due?: unknown; metaList?: Loose[] }): Promise<void> {
  const lock = (await rulesFor(contest)).rounds;
  // Rounds locked by the series or edition stay as they are; notes and reviewers still save.
  const rounds = lock && lock.mode === 'locked' && Array.isArray(lock.value) ? (lock.value as core.RoundDef[]) : (Array.isArray(list) ? list : []).slice(0, 9).map(cleanRound);
  const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { currentRound: true, followed: true, rounds: true } });
  const data: Loose = { rounds: JSON.stringify(rounds) };
  // Rounds of the event's own: it no longer follows the series' or edition's.
  if (s && s.rounds !== data.rounds) {
    let followed: Loose = {};
    try { followed = JSON.parse(s.followed || '{}') || {}; } catch { followed = {}; }
    if ('rounds' in followed) { delete followed.rounds; data.followed = JSON.stringify(followed); }
  }
  if (Array.isArray(metaList)) data.roundMeta = JSON.stringify(metaList.slice(0, rounds.length + 1).map((m) => ({ note: String(m.note || '').trim().slice(0, 2000), paused: !!m.paused, jurors: [...new Set(((m.jurors || []) as unknown[]).map(Number).filter(Number.isInteger))] })));
  if (round1Due !== undefined) data.round1Due = day(round1Due) ? new Date(day(round1Due) + 'T23:59:59Z') : null;
  if (s && (s.currentRound || 1) > rounds.length + 1) data.currentRound = rounds.length + 1;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data });
  await audit.record({ actorId, contestId: contest.id, action: 'rounds.saved', entityType: 'Contest', entityId: contest.id, details: { rounds: rounds.length } });
}

// The entries of round n that go on, by the next round's rule.
async function advancing(contest: Loose, n: number, next: core.RoundDef) {
  const approved = await prisma.submission.findMany({
    where: { contestId: contest.id, round: n, status: 'approved' },
    select: { id: true, score: true, participantId: true },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
  });
  if (next.advance === 'accepted') return approved;
  if (next.advance === 'score') return approved.filter((e) => (e.score || 0) >= next.minScore);
  // Top N: entries level with the last one go through too.
  if (approved.length <= next.top) return approved;
  const cut = approved[next.top - 1].score || 0;
  return approved.filter((e, i) => i < next.top || (e.score || 0) === cut);
}

// Counts per round and, for the round under way, what closing it would do.
export async function overview(contest: Loose, settings: Loose) {
  const rounds = core.all(contest, settings) as core.RoundDef[];
  const cur = core.current(contest, settings);
  const grouped = await prisma.submission.groupBy({ by: ['round', 'status'], where: { contestId: contest.id }, _count: { _all: true } });
  const counts = rounds.map(() => ({ total: 0, open: 0, approved: 0, rejected: 0 }));
  for (const g of grouped) {
    const c = counts[Math.min(rounds.length, Math.max(1, g.round)) - 1];
    if (!c) continue;
    c.total += g._count._all;
    if (['pending', 'validated', 'under_review', 'appealed'].includes(g.status)) c.open += g._count._all;
    else if (g.status === 'approved') c.approved += g._count._all;
    else c.rejected += g._count._all;
  }
  const next = cur < rounds.length ? rounds[cur] : null;
  const going = next ? await advancing(contest, cur, next) : [];
  const reviewedNext = cur > 1 ? await prisma.review.count({ where: { contestId: contest.id, submission: { round: cur } } }) : 0;
  return { rounds, current: cur, counts, next, going: going.length, goingPeople: new Set(going.map((e) => e.participantId)).size, canReopen: cur > 1 && reviewedNext === 0 };
}

export async function close({ actorId, contest, settings }: { actorId: number; contest: Loose; settings: Loose }): Promise<{ round: number; advanced: number }> {
  const ov = await overview(contest, settings);
  if (!ov.next) throw new RoundError('This is the last round.');
  if (ov.counts[ov.current - 1].open) throw new RoundError('Some entries of this round are still waiting for review.');
  const going = await advancing(contest, ov.current, ov.next);
  const ids = going.map((e) => e.id);
  await prisma.$transaction(async (tx) => {
    // Claim the close first: a second click finds the round already moved on.
    const claimed = await tx.contestSettings.updateMany({ where: { contestId: contest.id, currentRound: ov.current }, data: { currentRound: ov.current + 1 } });
    if (claimed.count !== 1) throw new RoundError('This round was already closed.', 409);
    // Read inside the close, so a review changed a moment ago is kept with the round.
    const reviews = ids.length ? await tx.review.findMany({ where: { submissionId: { in: ids } }, include: { submission: { select: { status: true, score: true } } } }) : [];
    if (reviews.length) {
      await tx.roundReview.createMany({
        data: reviews.map((r) => ({ contestId: contest.id, submissionId: r.submissionId, jurorId: r.jurorId, round: ov.current, decision: r.decision, marks: r.marks || '{}', points: r.points || 0, comment: r.comment || '', status: r.submission.status, score: r.submission.score, createdAt: r.createdAt })),
      });
      await tx.review.deleteMany({ where: { submissionId: { in: ids } } });
    }
    if (ids.length) {
      await tx.reviewAssignment.deleteMany({ where: { submissionId: { in: ids } } });
      await tx.submission.updateMany({ where: { id: { in: ids } }, data: { round: ov.current + 1, status: 'pending', score: null } });
      await tx.submissionHistory.createMany({ data: ids.map((id) => ({ submissionId: id, actorId, action: 'round_advanced', previousValue: String(ov.current), newValue: String(ov.current + 1) })) });
    }
  });
  if (ids.length) {
    const fresh = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
    if (fresh) await assignment.autoAssign({ contest, settings: core.overlay(contest, fresh), ids }).catch(() => null);
  }
  await audit.record({ actorId, contestId: contest.id, action: 'round.closed', entityType: 'Contest', entityId: contest.id, details: { round: ov.current, advanced: ids.length } });
  return { round: ov.current + 1, advanced: ids.length };
}

// Undo the last close, while nobody has reviewed in the new round yet.
export async function reopen({ actorId, contest, settings }: { actorId: number; contest: Loose; settings: Loose }): Promise<{ round: number }> {
  const ov = await overview(contest, settings);
  if (!ov.canReopen) throw new RoundError('The round can no longer be reopened.');
  const prev = ov.current - 1;
  const moved = await prisma.submission.findMany({ where: { contestId: contest.id, round: ov.current }, select: { id: true } });
  const ids = moved.map((m) => m.id);
  const kept = ids.length ? await prisma.roundReview.findMany({ where: { submissionId: { in: ids }, round: prev } }) : [];
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.contestSettings.updateMany({ where: { contestId: contest.id, currentRound: ov.current }, data: { currentRound: prev } });
    if (claimed.count !== 1) throw new RoundError('The round can no longer be reopened.', 409);
    for (const id of ids) {
      const rs = kept.filter((k) => k.submissionId === id);
      if (rs.length) await tx.review.createMany({ data: rs.map((r) => ({ contestId: contest.id, submissionId: id, jurorId: r.jurorId, decision: r.decision, marks: r.marks, points: r.points, comment: r.comment, createdAt: r.createdAt })) });
      await tx.submission.update({ where: { id }, data: { round: prev, status: (rs[0] && rs[0].status) || 'approved', score: rs[0] ? rs[0].score : null } });
    }
    if (ids.length) {
      await tx.reviewAssignment.deleteMany({ where: { submissionId: { in: ids } } });
      await tx.roundReview.deleteMany({ where: { submissionId: { in: ids }, round: prev } });
      await tx.submissionHistory.createMany({ data: ids.map((id) => ({ submissionId: id, actorId, action: 'round_reopened', previousValue: String(ov.current), newValue: String(prev) })) });
    }
  });
  await audit.record({ actorId, contestId: contest.id, action: 'round.reopened', entityType: 'Contest', entityId: contest.id, details: { round: prev } });
  return { round: prev };
}

// Pause or go on with the round under way (jurors cannot vote while it is paused).
export async function setPaused({ actorId, contest, settings, paused }: { actorId: number; contest: Loose; settings: Loose; paused: boolean }): Promise<{ round: number; paused: boolean }> {
  const n = core.current(contest, settings);
  const list = core.meta(settings, Math.max(n, core.all(contest, settings).length));
  list[n - 1].paused = !!paused;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { roundMeta: JSON.stringify(list) } });
  await audit.record({ actorId, contestId: contest.id, action: paused ? 'round.paused' : 'round.resumed', entityType: 'Contest', entityId: contest.id, details: { round: n } });
  return { round: n, paused: !!paused };
}

// Every vote of a round.
export async function votes(contest: Loose, settings: Loose, n: number): Promise<Loose[]> {
  const cur = core.current(contest, settings);
  const sub = { select: { title: true, participant: { select: { username: true } } } };
  if (n < cur) {
    const rows = await prisma.roundReview.findMany({ where: { contestId: contest.id, round: n }, include: { submission: sub }, orderBy: [{ submissionId: 'asc' }, { createdAt: 'asc' }] });
    const jurors = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.jurorId))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    return rows.map((r) => ({ round: n, file: r.submission.title, photographer: r.submission.participant ? r.submission.participant.username : '', juror: jurors[r.jurorId] || '', decision: r.decision, points: r.points, comment: r.comment || '', at: r.createdAt }));
  }
  const rows = await prisma.review.findMany({ where: { contestId: contest.id, submission: { round: n } }, include: { submission: sub, juror: { select: { username: true } } }, orderBy: [{ submissionId: 'asc' }, { createdAt: 'asc' }] });
  return rows.map((r) => ({ round: n, file: r.submission.title, photographer: r.submission.participant ? r.submission.participant.username : '', juror: r.juror ? r.juror.username : '', decision: r.decision, points: r.points, comment: r.comment || '', at: r.createdAt }));
}

// The photos of a round with their result there (Montage's "download list").
export async function entriesOf(contest: Loose, settings: Loose, n: number): Promise<Loose[]> {
  const cur = core.current(contest, settings);
  const subs = await prisma.submission.findMany({
    where: { contestId: contest.id, round: { gte: n } },
    select: { id: true, title: true, round: true, status: true, score: true, award: true, participant: { select: { username: true } }, roundReviews: { where: { round: n }, select: { status: true, score: true }, take: 1 } },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
  });
  return subs.map((s) => {
    const past = n < cur ? s.roundReviews[0] : null;
    return { file: s.title, photographer: s.participant ? s.participant.username : '', status: past ? past.status : s.status, score: past ? past.score : s.score, award: s.award || '', wentOn: s.round > n ? 'yes' : '' };
  });
}

// Montage-style figures for one round: each juror's progress (the round under way), how the votes fell,
// and, for the next round's cut, how many photos stay in at each score.
export async function stats(contest: Loose, settings: Loose, n: number): Promise<Loose> {
  const rounds = core.all(contest, settings) as core.RoundDef[];
  const cur = core.current(contest, settings);
  const method = (rounds[n - 1] || ({} as Loose)).method || 'stars';
  const live = await prisma.review.findMany({ where: { contestId: contest.id, submission: { round: n } }, select: { jurorId: true, decision: true, points: true } });
  const kept = n < cur ? await prisma.roundReview.findMany({ where: { contestId: contest.id, round: n }, select: { jurorId: true, decision: true, points: true } }) : [];
  const all = live.concat(kept);
  const dist: Loose = { votes: all.length, accept: 0, reject: 0, stars: [0, 0, 0, 0, 0], min: null, max: null, avg: null };
  for (const v of all) {
    if (v.decision === 'accept') dist.accept += 1; else if (v.decision === 'reject') dist.reject += 1;
    if (method === 'stars' && v.points >= 1 && v.points <= 5) dist.stars[Math.round(v.points) - 1] += 1;
  }
  if (method === 'number' && all.length) {
    const p = all.map((v) => v.points || 0);
    dist.min = Math.min(...p); dist.max = Math.max(...p); dist.avg = Math.round((p.reduce((a, b) => a + b, 0) / p.length) * 100) / 100;
  }
  let jurors: Loose[] = [];
  if (n === cur) {
    const entries = await prisma.submission.findMany({ where: { contestId: contest.id, round: n, status: { notIn: ['withdrawn', 'removed', 'disqualified'] } }, select: { id: true, participantId: true } });
    const ids = entries.map((e) => e.id);
    const assigned = ids.length ? await prisma.reviewAssignment.groupBy({ by: ['jurorId'], where: { submissionId: { in: ids } }, _count: { _all: true } }) : [];
    const own = core.meta(settings, n)[n - 1].jurors;
    let pool = own.length ? own : (await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: 'jury', status: 'active' }, select: { userId: true }, distinct: ['userId'] })).map((m) => m.userId);
    pool = [...new Set(pool.concat(live.map((v) => v.jurorId), assigned.map((a) => a.jurorId)))];
    const names = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: pool } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    const done: Record<number, number> = {}; live.forEach((v) => { done[v.jurorId] = (done[v.jurorId] || 0) + 1; });
    const asg = Object.fromEntries(assigned.map((a) => [a.jurorId, a._count._all]));
    jurors = pool.filter((id) => names[id]).map((id) => {
      const total = asg[id] != null ? asg[id] : entries.filter((e) => settings.selfReview || e.participantId !== id).length;
      return { id, username: names[id], done: Math.min(done[id] || 0, total), total };
    }).sort((a, b) => (b.total ? b.done / b.total : 0) - (a.total ? a.done / a.total : 0) || a.username.localeCompare(b.username));
  }
  // The cut: approved photos by score, how many stay in at each level.
  let cut: { score: number; count: number }[] = [];
  if (n === cur && rounds[n]) {
    const ok = await prisma.submission.findMany({ where: { contestId: contest.id, round: n, status: 'approved' }, select: { score: true }, orderBy: { score: 'desc' } });
    const levels = new Map<number, number>();
    ok.forEach((e, i) => { const sc = Math.round((e.score || 0) * 100) / 100; levels.set(sc, i + 1); });
    cut = [...levels].map(([score, count]) => ({ score, count })).slice(0, 12);
  }
  return { round: n, method, dist, jurors, cut, next: rounds[n] || null };
}

// One CSV cell: empty for nothing, dates as ISO; a cell that starts like a formula is written as text.
export function csvCell(v: unknown): string {
  const s0 = v == null ? '' : v instanceof Date ? v.toISOString() : v;
  const s = typeof s0 === 'string' && /^[=+\-@\t\r]/.test(s0) && !/^-?\d+(\.\d+)?$/.test(s0) ? `'${s0}` : String(s0);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---- A ranking round (method "rank"): each reviewer puts all the round's photos in order, best first.

/** The photos one reviewer ranks (all of the round's, not their own), in their order so far. */
export async function rankBoard(contest: Loose, settings: Loose, user: { id: number }) {
  const n = core.current(contest, settings);
  const conflicted = (await prisma.reviewConflict.findMany({ where: { contestId: contest.id, jurorId: user.id }, select: { participantId: true } })).map((c) => c.participantId);
  const banned = (await prisma.eventBlock.findMany({ where: { contestId: contest.id, liftedAt: null }, select: { userId: true } })).map((b) => b.userId);
  const keepOut = [...new Set([...conflicted, ...banned, ...(!settings.selfReview ? [user.id] : [])])];
  const entries = await prisma.submission.findMany({
    where: { contestId: contest.id, round: n, status: { notIn: ['withdrawn', 'disqualified', 'rejected'] }, ...(keepOut.length && { participantId: { notIn: keepOut } }) },
    select: { id: true, title: true, metadata: true, reviews: { where: { jurorId: user.id }, select: { points: true } } },
    orderBy: { id: 'asc' },
  });
  const mine = entries.some((e) => e.reviews.length);
  entries.sort((a, b) => ((b.reviews[0] || {}).points || 0) - ((a.reviews[0] || {}).points || 0) || a.id - b.id);
  return {
    round: n,
    saved: mine,
    entries: entries.map((e) => {
      let f: Loose = {};
      try { f = JSON.parse(e.metadata || '{}').file || {}; } catch { f = {}; }
      return { id: e.id, title: e.title.replace(/^[^:]+:/, ''), th: f.thumbUrl ? f.thumbUrl.replace(/\/\d+px-/, '/330px-') : '', big: f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '', mp: f.megapixels || null };
    }),
  };
}

/** One reviewer's order saved: first place gets N points, the last 1; each photo's score is the average. */
export async function saveRanking({ actor, contest, settings, order, permissions }: { actor: { id: number }; contest: Loose; settings: Loose; order: unknown; permissions: Set<string> }): Promise<{ ranked: number }> {
  const organizer = permissions.has('manageEvent') || permissions.has('manageAppeals');
  if (eventContext.archivedFor(contest, permissions)) throw new RoundError('This event is over: it can no longer change.');
  if (settings.roundPaused && !organizer) throw new RoundError('This round is paused.');
  if (eventContext.reviewsLocked(contest, settings)) throw new RoundError('The results are out: reviews are locked.', 409);
  if (settings.roundJurors && !organizer && !settings.roundJurors.includes(actor.id)) throw new RoundError('You are not on the jury of this round.', 403);
  const board = await rankBoard(contest, settings, actor);
  const ids = board.entries.map((e) => e.id);
  const seen = new Set<number>();
  const list = (Array.isArray(order) ? order : [order]).map(Number).filter((id) => ids.includes(id) && !seen.has(id) && !!seen.add(id));
  if (list.length !== ids.length) throw new RoundError('Rank every photo, each once.');
  const N = list.length;
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < N; i += 1) {
      const data = { decision: 'accept', marks: JSON.stringify({ rank: i + 1 }), points: N - i, comment: '' };
      await tx.review.upsert({ where: { submissionId_jurorId: { submissionId: list[i], jurorId: actor.id } }, update: data, create: { ...data, contestId: contest.id, submissionId: list[i], jurorId: actor.id } });
    }
    const reviews = await tx.review.findMany({ where: { submissionId: { in: list } } });
    const rows = await tx.submission.findMany({ where: { id: { in: list } }, select: { id: true, metadata: true, round: true, status: true, score: true } });
    for (const id of list) {
      const rule = { ...settings, reviewMethod: 'number', decisionRule: 'score', passScore: 0 };
      const d = review.decide(reviews.filter((r) => r.submissionId === id), rule);
      // A score set by hand by an organizer stays; the jury's is kept beside it.
      const row = rows.find((r) => r.id === id);
      await tx.submission.update({ where: { id }, data: row ? review.settled(row, d, rule) : { status: d.status, score: d.score } });
    }
  }, { timeout: 30000 });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'round.ranked', entityType: 'Contest', entityId: contest.id, details: { round: board.round, photos: N } });
  return { ranked: N };
}
