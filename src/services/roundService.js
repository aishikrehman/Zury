// Photo events judged in rounds. Round 1 uses the event's review settings; the later rounds are
// listed in settings.rounds, each with one marking type. Closing a round moves the entries that
// go through into the next one, with their reviews of the closed round kept in RoundReview.
// Writing events never have rounds: everything here is a no-op for them.
const prisma = require('../config/prisma');
const audit = require('./auditService');

const PHOTO_TYPES = ['photo', 'photowalk'];
// rank: each juror puts all the round's photos in order (best first); points by place (Borda).
const METHODS = ['yesno', 'stars', 'number', 'rank'];
const day = (v) => { const d = v ? new Date(v) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : null; };
const ADVANCE = ['accepted', 'top', 'score'];

const num = (v, d = null) => (v === '' || v == null || !Number.isFinite(Number(v)) ? d : Number(v));

function cleanRound(r, i) {
  const method = METHODS.includes(r && r.method) ? r.method : 'stars';
  const advance = ADVANCE.includes(r && r.advance) ? r.advance : 'top';
  return {
    name: String((r && r.name) || '').trim().slice(0, 80) ,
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

// Per-round extras (round 1 first): directions for the jury, paused, and the round's own jurors.
function meta(settings, count) {
  let list = [];
  try { list = JSON.parse((settings && settings.roundMeta) || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  const n = count || Math.max(list.length, 1);
  return Array.from({ length: n }, (_, i) => {
    const m = list[i] || {};
    return { note: String(m.note || '').slice(0, 2000), paused: !!m.paused, jurors: Array.isArray(m.jurors) ? m.jurors.map(Number).filter(Number.isInteger) : [] };
  });
}

// The later rounds (2, 3, …) as saved.
function later(settings) {
  try {
    const list = JSON.parse((settings && settings.rounds) || '[]');
    return Array.isArray(list) ? list.map(cleanRound) : [];
  } catch {
    return [];
  }
}

const enabled = (contest, settings) => !!contest && PHOTO_TYPES.includes(contest.type) && later(settings).length > 0;

// Every round, the first one read from the event's own review settings.
function all(contest, settings) {
  const first = {
    name: '',
    method: ['stars', 'number'].includes(settings.reviewMethod) ? settings.reviewMethod : 'yesno',
    requiredReviews: Math.max(1, settings.requiredReviews || 1),
    scoreMin: settings.scoreMin,
    scoreMax: settings.scoreMax,
    due: day(settings.round1Due),
  };
  return [first, ...later(settings)];
}

function current(contest, settings) {
  if (!enabled(contest, settings)) return 1;
  return Math.max(1, Math.min(all(contest, settings).length, settings.currentRound || 1));
}

// The settings the review works with in the round under way: the round's marking type and the
// reviews it needs. Round 1 (and every writing event) gets the settings unchanged.
function overlay(contest, settings) {
  if (!enabled(contest, settings)) return settings;
  const n = current(contest, settings);
  const m = meta(settings, n)[n - 1];
  const out = { ...settings, roundsOn: true, currentRound: n, roundDue: day(settings.round1Due), roundNote: m.note, roundPaused: m.paused, roundJurors: m.jurors.length ? m.jurors : null };
  if (n === 1) return out;
  const r = later(settings)[n - 2];
  Object.assign(out, {
    reviewMethod: r.method,
    requiredReviews: r.requiredReviews,
    decisionRule: r.method === 'yesno' ? 'majority' : 'score',
    roundDue: r.due,
    passScore: 0,
    marks: '[]',
    ...(r.method === 'number' && { scoreMin: r.scoreMin, scoreMax: r.scoreMax }),
  });
  // The checklist belongs to round 1 (Yes/No screening).
  try {
    const p = JSON.parse(settings.participation || '{}');
    if (p && p.checklist) { delete p.checklist; out.participation = JSON.stringify(p); }
  } catch { /* left as it is */ }
  return out;
}

async function save({ actor, contest, list, round1Due, metaList }) {
  const rounds = (Array.isArray(list) ? list : []).slice(0, 9).map(cleanRound);
  const s = await prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { currentRound: true } });
  const data = { rounds: JSON.stringify(rounds) };
  if (Array.isArray(metaList)) data.roundMeta = JSON.stringify(metaList.slice(0, rounds.length + 1).map((m) => ({ note: String(m.note || '').trim().slice(0, 2000), paused: !!m.paused, jurors: [...new Set((m.jurors || []).map(Number).filter(Number.isInteger))] })));
  if (round1Due !== undefined) data.round1Due = day(round1Due) ? new Date(day(round1Due) + 'T23:59:59Z') : null;
  if (s && s.currentRound > rounds.length + 1) data.currentRound = rounds.length + 1;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'rounds.saved', entityType: 'Contest', entityId: contest.id, details: { rounds: rounds.length } });
  return rounds;
}

// Counts per round and, for the round under way, what closing it would do.
async function overview(contest, settings) {
  const rounds = all(contest, settings);
  const cur = current(contest, settings);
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

// The entries of round n that go on, by the next round's rule.
async function advancing(contest, n, next) {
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

async function close({ actor, contest, settings }) {
  const ov = await overview(contest, settings);
  if (!ov.next) throw Object.assign(new Error('This is the last round.'), { status: 400 });
  if (ov.counts[ov.current - 1].open) throw Object.assign(new Error('Some entries of this round are still waiting for review.'), { status: 400 });
  const going = await advancing(contest, ov.current, ov.next);
  const ids = going.map((e) => e.id);
  await prisma.$transaction(async (tx) => {
    // Claim the close first: a second click finds the round already moved on.
    const claimed = await tx.contestSettings.updateMany({ where: { contestId: contest.id, currentRound: ov.current }, data: { currentRound: ov.current + 1 } });
    if (claimed.count !== 1) throw Object.assign(new Error('This round was already closed.'), { status: 409 });
    // Read inside the close, so a review changed a moment ago is kept with the round, not lost.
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
      await tx.submissionHistory.createMany({ data: ids.map((id) => ({ submissionId: id, actorId: actor.id, action: 'round_advanced', previousValue: String(ov.current), newValue: String(ov.current + 1) })) });
    }
  });
  if (ids.length) {
    const fresh = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
    if (fresh) await require('./reviewService').autoAssign({ contest, settings: overlay(contest, fresh), ids }).catch(() => null);
  }
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'round.closed', entityType: 'Contest', entityId: contest.id, details: { round: ov.current, advanced: ids.length } });
  return { round: ov.current + 1, advanced: ids.length };
}

// Undo the last close, while nobody has reviewed in the new round yet.
async function reopen({ actor, contest, settings }) {
  const ov = await overview(contest, settings);
  if (!ov.canReopen) throw Object.assign(new Error('The round can no longer be reopened.'), { status: 400 });
  const prev = ov.current - 1;
  const moved = await prisma.submission.findMany({ where: { contestId: contest.id, round: ov.current }, select: { id: true } });
  const ids = moved.map((m) => m.id);
  const kept = ids.length ? await prisma.roundReview.findMany({ where: { submissionId: { in: ids }, round: prev } }) : [];
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.contestSettings.updateMany({ where: { contestId: contest.id, currentRound: ov.current }, data: { currentRound: prev } });
    if (claimed.count !== 1) throw Object.assign(new Error('The round can no longer be reopened.'), { status: 409 });
    for (const id of ids) {
      const rs = kept.filter((k) => k.submissionId === id);
      if (rs.length) {
        await tx.review.createMany({ data: rs.map((r) => ({ contestId: contest.id, submissionId: id, jurorId: r.jurorId, decision: r.decision, marks: r.marks, points: r.points, comment: r.comment, createdAt: r.createdAt })) });
      }
      await tx.submission.update({ where: { id }, data: { round: prev, status: (rs[0] && rs[0].status) || 'approved', score: rs[0] ? rs[0].score : null } });
    }
    if (ids.length) {
      await tx.reviewAssignment.deleteMany({ where: { submissionId: { in: ids } } });
      await tx.roundReview.deleteMany({ where: { submissionId: { in: ids }, round: prev } });
      await tx.submissionHistory.createMany({ data: ids.map((id) => ({ submissionId: id, actorId: actor.id, action: 'round_reopened', previousValue: String(ov.current), newValue: String(prev) })) });
    }
  });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'round.reopened', entityType: 'Contest', entityId: contest.id, details: { round: prev } });
  return { round: prev };
}

async function votes(contest, settings, n) {
  const cur = current(contest, settings);
  const pick = { submission: { select: { title: true, participant: { select: { username: true } } } }, juror: { select: { username: true } } };
  const rows = n < cur
    ? await prisma.roundReview.findMany({ where: { contestId: contest.id, round: n }, include: { submission: pick.submission }, orderBy: [{ submissionId: 'asc' }, { createdAt: 'asc' }] })
    : await prisma.review.findMany({ where: { contestId: contest.id, submission: { round: n } }, include: pick, orderBy: [{ submissionId: 'asc' }, { createdAt: 'asc' }] });
  const jurors = n < cur ? Object.fromEntries((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.jurorId))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username])) : {};
  return rows.map((r) => ({ round: n, file: r.submission.title, photographer: r.submission.participant ? r.submission.participant.username : '', juror: r.juror ? r.juror.username : jurors[r.jurorId] || '', decision: r.decision, points: r.points, comment: r.comment || '', at: r.createdAt }));
}

// A ranking round: the photos one juror ranks (all of the round's, not their own), in their order so far.
async function rankBoard(contest, settings, user) {
  const n = current(contest, settings);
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
  return { round: n, saved: mine, entries: entries.map((e) => { let f = {}; try { f = JSON.parse(e.metadata || '{}').file || {}; } catch { f = {}; } return { id: e.id, title: e.title.replace(/^[^:]+:/, ''), th: f.thumbUrl ? f.thumbUrl.replace(/\/\d+px-/, '/330px-') : '', big: f.thumbUrl ? (f.width >= 1920 ? f.thumbUrl.replace(/\/\d+px-/, '/1920px-') : (f.url || f.thumbUrl)) : '', mp: f.megapixels || null }; }) };
}

// Saves one juror's order: first place gets N points, the last 1. Each photo's score is the average.
async function saveRanking({ actor, contest, settings, order, permissions = null }) {
  const rs = require('./reviewService');
  const organizer = !!(permissions && (permissions.has('manageEvent') || permissions.has('manageAppeals')));
  if (rs.archivedFor(contest, permissions)) throw Object.assign(new Error('This event is over: it can no longer change.'), { status: 400 });
  if (settings.roundPaused && !organizer) throw Object.assign(new Error('This round is paused.'), { status: 400 });
  if (settings.roundJurors && !organizer && !settings.roundJurors.includes(actor.id)) throw Object.assign(new Error('You are not on the jury of this round.'), { status: 403 });
  const board = await rankBoard(contest, settings, actor);
  const ids = board.entries.map((e) => e.id);
  const seen = new Set();
  const list = (Array.isArray(order) ? order : [order]).map(Number).filter((id) => ids.includes(id) && !seen.has(id) && seen.add(id));
  if (list.length !== ids.length) throw Object.assign(new Error('Rank every photo, each once.'), { status: 400 });
  const N = list.length;
  const { decide } = require('./reviewService');
  await prisma.$transaction(async (tx) => {
    for (let i = 0; i < N; i += 1) {
      const data = { decision: 'accept', marks: JSON.stringify({ rank: i + 1 }), points: N - i, comment: '' };
      await tx.review.upsert({ where: { submissionId_jurorId: { submissionId: list[i], jurorId: actor.id } }, update: data, create: { ...data, contestId: contest.id, submissionId: list[i], jurorId: actor.id } });
    }
    const reviews = await tx.review.findMany({ where: { submissionId: { in: list } } });
    for (const id of list) {
      const d = decide(reviews.filter((r) => r.submissionId === id), { ...settings, reviewMethod: 'number', decisionRule: 'score', passScore: 0 });
      await tx.submission.update({ where: { id }, data: { status: d.status, score: d.score } });
    }
  }, { timeout: 30000 });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'round.ranked', entityType: 'Contest', entityId: contest.id, details: { round: board.round, photos: N } });
  return { ranked: N };
}

// Pause or go on with the round under way (jurors cannot vote while it is paused).
async function setPaused({ actor, contest, settings, paused }) {
  const n = current(contest, settings);
  const list = meta(settings, Math.max(n, all(contest, settings).length));
  list[n - 1].paused = !!paused;
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { roundMeta: JSON.stringify(list) } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: paused ? 'round.paused' : 'round.resumed', entityType: 'Contest', entityId: contest.id, details: { round: n } });
  return { round: n, paused: !!paused };
}

// The photos of a round with their result there: for a CSV (Montage's "download list").
async function entriesOf(contest, settings, n) {
  const cur = current(contest, settings);
  const subs = await prisma.submission.findMany({
    where: { contestId: contest.id, round: { gte: n } },
    select: { id: true, title: true, round: true, status: true, score: true, award: true, participant: { select: { username: true } }, roundReviews: { where: { round: n }, select: { status: true, score: true }, take: 1 } },
    orderBy: [{ score: 'desc' }, { id: 'asc' }],
  });
  return subs.map((s) => {
    const past = n < cur ? s.roundReviews[0] : null;
    const passed = s.round > n;
    return { file: s.title, photographer: s.participant ? s.participant.username : '', status: past ? past.status : s.status, score: past ? past.score : s.score, award: s.award || '', wentOn: passed ? 'yes' : '' };
  });
}

// Montage-style figures for one round: each juror's progress (the round under way), how the votes
// fell, and, for the next round's cut, how many photos stay in at each score.
async function stats(contest, settings, n) {
  const rounds = all(contest, settings);
  const cur = current(contest, settings);
  const method = (rounds[n - 1] || {}).method || 'stars';
  const live = await prisma.review.findMany({ where: { contestId: contest.id, submission: { round: n } }, select: { jurorId: true, decision: true, points: true } });
  const kept = n < cur ? await prisma.roundReview.findMany({ where: { contestId: contest.id, round: n }, select: { jurorId: true, decision: true, points: true } }) : [];
  const votes = live.concat(kept);
  const dist = { votes: votes.length, accept: 0, reject: 0, stars: [0, 0, 0, 0, 0], min: null, max: null, avg: null };
  for (const v of votes) {
    if (v.decision === 'accept') dist.accept += 1; else if (v.decision === 'reject') dist.reject += 1;
    if (method === 'stars' && v.points >= 1 && v.points <= 5) dist.stars[Math.round(v.points) - 1] += 1;
  }
  if (method === 'number' && votes.length) {
    const p = votes.map((v) => v.points || 0);
    dist.min = Math.min(...p); dist.max = Math.max(...p); dist.avg = Math.round((p.reduce((a, b) => a + b, 0) / p.length) * 100) / 100;
  }
  let jurors = [];
  if (n === cur) {
    const entries = await prisma.submission.findMany({ where: { contestId: contest.id, round: n, status: { notIn: ['withdrawn', 'removed', 'disqualified'] } }, select: { id: true, participantId: true } });
    const ids = entries.map((e) => e.id);
    const assigned = ids.length ? await prisma.reviewAssignment.groupBy({ by: ['jurorId'], where: { submissionId: { in: ids } }, _count: { _all: true } }) : [];
    const own = meta(settings, n)[n - 1].jurors;
    let pool = own.length ? own : (await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: 'jury', status: 'active' }, select: { userId: true }, distinct: ['userId'] })).map((m) => m.userId);
    pool = [...new Set(pool.concat(live.map((v) => v.jurorId), assigned.map((a) => a.jurorId)))];
    const names = Object.fromEntries((await prisma.user.findMany({ where: { id: { in: pool } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    const done = {}; live.forEach((v) => { done[v.jurorId] = (done[v.jurorId] || 0) + 1; });
    const asg = Object.fromEntries(assigned.map((a) => [a.jurorId, a._count._all]));
    jurors = pool.filter((id) => names[id]).map((id) => {
      const total = asg[id] != null ? asg[id] : entries.filter((e) => settings.selfReview || e.participantId !== id).length;
      return { id, username: names[id], done: Math.min(done[id] || 0, total), total };
    }).sort((a, b) => (b.total ? b.done / b.total : 0) - (a.total ? a.done / a.total : 0) || a.username.localeCompare(b.username));
  }
  // The cut: approved photos by score, how many stay in at each level.
  let cut = [];
  if (n === cur && rounds[n]) {
    const ok = await prisma.submission.findMany({ where: { contestId: contest.id, round: n, status: 'approved' }, select: { score: true }, orderBy: { score: 'desc' } });
    const levels = new Map();
    ok.forEach((e, i) => { const sc = Math.round((e.score || 0) * 100) / 100; levels.set(sc, i + 1); });
    cut = [...levels].map(([score, count]) => ({ score, count })).slice(0, 12);
  }
  return { round: n, method, dist, jurors, cut, next: rounds[n] || null };
}

module.exports = { PHOTO_TYPES, METHODS, ADVANCE, later, all, meta, enabled, current, overlay, save, overview, close, reopen, votes, rankBoard, saveRanking, setPaused, entriesOf, stats };
