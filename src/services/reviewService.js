// Jury review: each jury member gives an entry a decision (accept or reject)
// and the event's marks. Once an entry has the reviews it needs, the majority
// decides, and its score is the average of the points. Also results and appeals.
const prisma = require('../config/prisma');
const audit = require('./auditService');
const notifications = require('./notificationService');
const pathOf = (contest) => contest.path || `/contest/${contest.id}`;
const { readTypeConfig } = require('../events/eventTypes');

// Entries the jury can still decide on.
const REVIEWABLE = ['pending', 'validated', 'under_review'];
const DECISIONS = ['accept', 'reject'];

class ReviewError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

function markScheme(settings) {
  if (settings.reviewMethod && settings.reviewMethod !== 'marks') return [];
  try {
    const marks = JSON.parse(settings.marks || '[]');
    return Array.isArray(marks) ? marks : [];
  } catch {
    return [];
  }
}

// { name: label } → total points; every mark must have one of its values.
function scoreMarks(scheme, chosen) {
  let points = 0;
  const clean = {};
  for (const mark of scheme) {
    const label = chosen?.[mark.name];
    const value = mark.values.find((v) => v.label === label);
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
function verdict(settings, { decision, marks, score }) {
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
function pointsGap(settings) {
  const method = METHODS.includes(settings.reviewMethod) ? settings.reviewMethod : 'marks';
  if (method === 'stars') return 2;
  if (method === 'number') return settings.scoreMin != null && settings.scoreMax != null && settings.scoreMax > settings.scoreMin ? (settings.scoreMax - settings.scoreMin) * 0.4 : null;
  if (method === 'marks') {
    const top = markScheme(settings).reduce((n, m) => n + Math.max(0, ...(m.values || []).map((v) => Number(v.points) || 0)), 0);
    return top > 0 ? top * 0.4 : null;
  }
  return null;
}

// Reviewers who disagree on an entry: 'decision' (one accepted, another rejected), 'points' (far apart), or ''.
function disagreement(reviews, settings) {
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
const assignedMode = (settings) => ['assigned', 'equal', 'fixed'].includes(settings.reviewAssignment);

const DECISION_RULES = ['majority', 'unanimous', 'any', 'veto', 'first', 'last', 'score'];

/**
 * What the reviews so far make of an entry ({ status, score }), by the event's rule.
 * Reviews come oldest first. Until enough reviews are in, it stays under review, except with
 * "first", where the first review decides, and "veto", where one reject is enough.
 */
function decide(reviews, settings) {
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
    const last = [...reviews].sort((a, b) => new Date(a.updatedAt || a.createdAt || 0) - new Date(b.updatedAt || b.createdAt || 0)).pop();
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
      return { status: score >= (Number(settings.passScore) || 0) ? 'approved' : 'rejected', score };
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

/**
 * The entries a jury member works through, oldest first, and where they are.
 * filters: mode "waiting" (not yet reviewed by them, still needing reviews; the default),
 * "open" (everything not yet decided) or "mine" (what they reviewed, to correct it);
 * participantId, q (title), minWords, wiki (one of theirs).
 */
async function queue({ contestId, settings, jurorId, wikis = null, after = 0, filters = {} }) {
  const required = Math.max(1, settings.requiredReviews || 1);
  const mode = ['open', 'mine'].includes(filters.mode) ? filters.mode : 'waiting';
  const onWikis = filters.wiki && (!wikis || wikis.includes(filters.wiki)) ? [filters.wiki] : wikis;
  const where = {
    contestId,
    ...(onWikis && { wiki: { in: onWikis } }),
    ...(mode === 'mine' ? { reviews: { some: { jurorId } } } : { status: { in: REVIEWABLE } }),
    ...(mode === 'waiting' && { reviews: { none: { jurorId } } }),
    ...(mode !== 'mine' && assignedMode(settings) && { assignments: { some: { jurorId } } }),
    ...(filters.participantId && { participantId: filters.participantId }),
    ...(filters.q && { title: { contains: filters.q } }),
    ...((filters.minWords || filters.maxWords) && { wordCount: { ...(filters.minWords && { gte: filters.minWords }), ...(filters.maxWords && { lte: filters.maxWords }) } }),
    ...((filters.from || filters.to) && { submittedAt: { ...(filters.from && { gte: filters.from }), ...(filters.to && { lte: filters.to }) } }),
    ...(filters.status && { status: filters.status }),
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
  const maxReviews = require('./participationService').read(settings).rules.maxReviews;
  if ((mode === 'waiting' || (mode === 'open' && maxReviews)) && candidates.length) {
    const full = new Set();
    for (let i = 0; i < candidates.length; i += 5000) {
      const ids = candidates.slice(i, i + 5000).map((c) => c.id);
      const counts = await prisma.review.groupBy({ by: ['submissionId'], where: { submissionId: { in: ids } }, _count: { _all: true } });
      const mine = mode === 'open' ? new Set((await prisma.review.findMany({ where: { submissionId: { in: ids }, jurorId }, select: { submissionId: true } })).map((r) => r.submissionId)) : new Set();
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
async function queuePage({ ids, q = '', page = 1, perPage = 30 }) {
  let pool = ids;
  if (q) {
    const hits = await prisma.submission.findMany({ where: { id: { in: ids }, title: { contains: q } }, select: { id: true } });
    const set = new Set(hits.map((h) => h.id));
    pool = ids.filter((id) => set.has(id));
  }
  const slice = pool.slice((page - 1) * perPage, page * perPage);
  const rows = await prisma.submission.findMany({ where: { id: { in: slice } }, select: { id: true, title: true, wordCount: true, status: true, participant: { select: { username: true } } } });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return { items: slice.map((id) => byId.get(id)).filter(Boolean).map((r) => ({ ...r, position: ids.indexOf(r.id) + 1 })), total: pool.length, more: page * perPage < pool.length };
}

// Orders of the review queue.
const QUEUE_SORTS = {
  oldest: [{ submittedAt: 'asc' }],
  newest: [{ submittedAt: 'desc' }],
  'words-desc': [{ wordCount: { sort: 'desc', nulls: 'last' } }],
  'words-asc': [{ wordCount: { sort: 'asc', nulls: 'last' } }],
  title: [{ title: 'asc' }],
};

// Each jury member's work: reviews, accepted and rejected, and when they last reviewed.
async function juryActivity(contestId, { wiki } = {}) {
  const where = { contestId, ...(wiki && { submission: { wiki } }) };
  const { Prisma } = require('@prisma/client');
  const [byDecision, last, agreeRows] = await Promise.all([
    prisma.review.groupBy({ by: ['jurorId', 'decision'], where, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['jurorId'], where, _max: { updatedAt: true } }),
    // Agreement: on decided entries that had at least two reviews, how often the reviewer's
    // verdict matched the decision.
    prisma.$queryRaw`
      SELECT r.jurorId AS jurorId, COUNT(*) AS n,
             SUM((r.decision = 'accept' AND s.status = 'approved') OR (r.decision = 'reject' AND s.status = 'rejected')) AS agree
      FROM Review r JOIN Submission s ON s.id = r.submissionId
      WHERE r.contestId = ${contestId} ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty}
        AND s.status IN ('approved', 'rejected')
        AND (SELECT COUNT(*) FROM Review r2 WHERE r2.submissionId = r.submissionId) >= 2
      GROUP BY r.jurorId`,
  ]);
  // Assigned to each reviewer, and how many of those still wait for their review.
  const assignedRows = await prisma.$queryRaw`
    SELECT a.jurorId AS jurorId, COUNT(*) AS assigned,
           SUM(s.status NOT IN ('approved', 'rejected', 'withdrawn') AND NOT EXISTS (SELECT 1 FROM Review r WHERE r.submissionId = a.submissionId AND r.jurorId = a.jurorId)) AS remaining
    FROM ReviewAssignment a JOIN Submission s ON s.id = a.submissionId
    WHERE a.contestId = ${contestId} ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty} AND s.status <> 'withdrawn'
    GROUP BY a.jurorId`;
  const assigned = new Map(assignedRows.map((a) => [Number(a.jurorId), { n: Number(a.assigned), left: Number(a.remaining || 0) }]));
  for (const id of assigned.keys()) if (!last.some((r) => r.jurorId === id)) last.push({ jurorId: id, _max: { updatedAt: null } });
  const agreement = new Map(agreeRows.map((a) => [Number(a.jurorId), { n: Number(a.n), pct: Number(a.n) ? Math.round((Number(a.agree) / Number(a.n)) * 100) : null }]));
  const users = await prisma.user.findMany({ where: { id: { in: last.map((r) => r.jurorId) } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const rows = last.map((r) => {
    const of = (d) => byDecision.find((x) => x.jurorId === r.jurorId && x.decision === d)?._count._all || 0;
    const ag = agreement.get(r.jurorId);
    const as = assigned.get(r.jurorId);
    return { id: r.jurorId, username: name[r.jurorId], assigned: as ? as.n : null, remaining: as ? as.left : null, accepted: of('accept'), rejected: of('reject'), reviews: of('accept') + of('reject'), lastAt: r._max.updatedAt, agreement: ag ? ag.pct : null, agreementOf: ag ? ag.n : 0 };
  });
  const most = Math.max(1, ...rows.map((r) => r.reviews));
  return rows.sort((x, y) => y.reviews - x.reviews).map((r) => ({ ...r, share: Math.round((r.reviews / most) * 100) }));
}

async function entryForReview(contestId, submissionId) {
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
const holdOf = (submission) => { let m = {}; try { m = JSON.parse(submission.metadata || '{}'); } catch { m = {}; } const h = m.hold; const end = h && h.at ? (h.until ? new Date(h.until).getTime() : new Date(h.at).getTime() + HOLD_DAYS * 864e5) : 0; return end && Date.now() < end ? h : null; };
// The event's limits for it: days one reviewer may keep an entry (0: not allowed) and how many at once; 3 and 3 at most.
const holdRules = (settings) => { const r = require('./participationService').read(settings).rules; const days = Math.min(HOLD_DAYS, Math.max(0, Number.parseInt(r.holdDays, 10))); const max = Math.min(3, Math.max(1, Number.parseInt(r.holdMax, 10) || 3)); return { days: Number.isFinite(days) ? days : HOLD_DAYS, max }; };
// Holds older than three days lapse: the entry goes back to the queue.
// Looked at most every ten minutes per event (the page asks on every view).
const holdSweeps = new Map();
async function releaseStaleHolds(contestId) {
  if (Date.now() - (holdSweeps.get(contestId) || 0) < 600000) return;
  holdSweeps.set(contestId, Date.now());
  const held = await prisma.submission.findMany({ where: { contestId, metadata: { contains: '"hold":{' } }, select: { id: true, metadata: true } });
  for (const s of held) {
    if (holdOf(s)) continue;
    let m = {}; try { m = JSON.parse(s.metadata || '{}'); } catch { continue; }
    delete m.hold;
    await prisma.submission.update({ where: { id: s.id }, data: { metadata: JSON.stringify(m) } });
  }
}

async function reviewBlock(settings, submission, actorId, { contest = null, permissions = null } = {}) {
  if (contest && archivedFor(contest, permissions)) return 'This event is over: it can no longer change.';
  if (submission.reviews.some((r) => r.jurorId === actorId)) return null;
  const organizer = permissions && (permissions.has('manageEvent') || permissions.has('manageAppeals'));
  { const h = holdOf(submission); if (h && h.byId && h.byId !== actorId && !organizer) return { text: '{name} is considering this entry.', name: h.by }; }
  if (!REVIEWABLE.includes(submission.status) && !organizer) return 'This entry has already been decided.';
  if (settings.roundPaused && !organizer) return 'This round is paused.';
  if (settings.roundJurors && !organizer && !settings.roundJurors.includes(actorId)) return 'You are not on the jury of this round.';
  if (submission.participantId === actorId && !settings.selfReview) return "You can't review your own entry.";
  if (await prisma.reviewConflict.count({ where: { contestId: submission.contestId, jurorId: actorId, participantId: submission.participantId } })) return 'You have a conflict of interest with this participant.';
  if (assignedMode(settings)) {
    const given = await prisma.reviewAssignment.findMany({ where: { submissionId: submission.id }, select: { jurorId: true, juror: { select: { username: true } } } });
    if (!given.some((a) => a.jurorId === actorId)) return given.length ? { text: 'This entry is given to {name}.', name: given.map((a) => a.juror.username).join(', ') } : 'This entry is not assigned to you.';
  }
  const maxReviews = require('./participationService').read(settings).rules.maxReviews;
  if (maxReviews && submission.reviews.length >= maxReviews) return 'This entry already has all the reviews it takes.';
  return null;
}

// The review lock: opening an entry in the review window holds it for 15 minutes, so two
// reviewers don't decide the same one at once. Opening another entry, or deciding, lets it go.
// Returns who holds it when someone else does ({ username, until }), else null.
const LOCK_MS = 15 * 60 * 1000;
async function takeLock(contestId, submissionId, userId) {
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
function releaseLock(submissionId, userId) {
  return prisma.submission.updateMany({ where: { id: submissionId, reviewLockBy: userId }, data: { reviewLockBy: null, reviewLockUntil: null } });
}
// Entries someone else has open right now, for the queue list: Map(submissionId -> username).
async function locksAmong(ids, userId) {
  if (!ids.length) return new Map();
  const rows = await prisma.submission.findMany({ where: { id: { in: ids }, reviewLockBy: { not: null, ...(userId && { not: userId }) }, reviewLockUntil: { gt: new Date() } }, select: { id: true, reviewLockBy: true } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.reviewLockBy))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return new Map(rows.filter((r) => r.reviewLockBy !== userId).map((r) => [r.id, users.get(r.reviewLockBy) || '']));
}

// Two saves of one review at once (a double click, two tabs): MariaDB says the row changed (1020,
// Prisma P2034), or the first save of a review lands twice (P2002). The transaction is run again, a few
// times, before giving up.
async function txRetry(fn, opts) {
  for (let i = 0; ; i += 1) {
    try { return await prisma.$transaction(fn, opts); } catch (err) {
      const clash = err && (err.code === 'P2034' || err.code === 'P2002' || /1020|Record has changed since last read|deadlock/i.test(String(err.message)));
      if (!clash || i >= 3) throw err;
      await new Promise((r) => setTimeout(r, 40 * (i + 1)));
    }
  }
}

async function saveReview({ actor, contest, settings, submission, decision, marks, score, comment, source = '', notify = 'auto', note = '', permissions = null, checks = null }) {
  // The event's checklist comes first: a failing answer rejects the entry (no stars or score needed),
  // with the question as the reason. Only when every answer passes do the stars or the score decide.
  // The checklist belongs to Yes / No marking (a photo event's screening round).
  const list = checks && !['stars', 'number'].includes(settings.reviewMethod) ? require('./participationService').read(settings).checklist : [];
  const failed = list.filter((c, i) => checks[i] === c.reject);
  let given;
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
    const earlier = submission.reviews.find((r) => r.jurorId === actor.id);
    if (earlier && earlier.decision !== decision) {
      await tx.submissionHistory.create({ data: { submissionId: submission.id, actorId: actor.id, action: 'review_changed', previousValue: earlier.decision, newValue: decision, note: data.comment.slice(0, 500) || null } });
    }
    await tx.review.upsert({
      where: { submissionId_jurorId: { submissionId: submission.id, jurorId: actor.id } },
      update: data,
      create: { ...data, contestId: contest.id, submissionId: submission.id, jurorId: actor.id },
    });
    const reviews = await tx.review.findMany({ where: { submissionId: submission.id }, orderBy: { createdAt: 'asc' } });
    const { status, score } = decide(reviews, settings);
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
    if (status !== submission.status || score !== submission.score) {
      await tx.submission.update({
        where: { id: submission.id },
        data: {
          status,
          score,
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
async function progress(contestId, { wiki } = {}) {
  const where = { contestId, ...(wiki && { wiki }) };
  const [byStatus, byJuror] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.review.groupBy({ by: ['jurorId'], where: { contestId, ...(wiki && { submission: { wiki } }) }, _count: { _all: true } }),
  ]);
  const count = (statuses) => byStatus.filter((r) => statuses.includes(r.status)).reduce((n, r) => n + r._count._all, 0);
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

/**
 * Ranking of participants. With a jury: approved entries and their scores
 * (1 point each when there are no marks). Proofread-a-thons: points per page
 * level. Otherwise: entries that passed the checks.
 */
async function leaderboard({ contest, settings, wiki }) {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const typeConfig = readTypeConfig(contest.type, settings.typeConfig);
  // What the results count: words, articles, or points (the reviewers' scores or marks).
  let byWords = settings.rankBy ? ['words', 'both'].includes(settings.rankBy) : !!settings.wordCountEnabled;
  let entries;
  let pointsOf;
  if (contest.type === 'proofread') {
    entries = await prisma.submission.findMany({ where: { ...where, status: { in: ['validated', 'approved'] } }, select: { participantId: true, metadata: true, wordCount: true } });
    pointsOf = (e) => {
      const level = JSON.parse(e.metadata || '{}').proofread?.level;
      return level >= 4 ? typeConfig.pointsValidated : level === 3 ? typeConfig.pointsProofread : 0;
    };
  }
  const rows = new Map();
  if (entries) {
    for (const e of entries) {
      const row = rows.get(e.participantId) || { participantId: e.participantId, entries: 0, points: 0, words: 0 };
      row.entries += 1;
      row.points += pointsOf(e);
      row.words += e.wordCount || 0;
      rows.set(e.participantId, row);
    }
  } else {
    // Added up by the database, one row per person: fast with 100,000+ entries.
    // Everyone who submitted is listed; points and words come from the accepted entries.
    // Reviewed events count only what reviewers accepted. An event can be reviewed with the
    // setting off (Fountain imports start that way), so any review at all counts as reviewed.
    const jury = settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: contest.id }, take: 1 })) > 0;
    const byPoints = jury && (settings.rankBy ? settings.rankBy === 'points' : markScheme(settings).length > 0);
    const [all, counted] = await Promise.all([
      prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { notIn: ['withdrawn'] } }, _count: { _all: true } }),
      prisma.submission.groupBy({
        by: ['participantId'],
        where: { ...where, status: jury ? 'approved' : { in: ['validated', 'approved'] }, ...(settings.roundsOn && { round: settings.currentRound }) },
        _count: { _all: true },
        _sum: { score: true, wordCount: true },
      }),
    ]);
    for (const g of all) rows.set(g.participantId, { participantId: g.participantId, submitted: g._count._all, entries: 0, points: 0, words: 0 });
    for (const g of counted) {
      const row = rows.get(g.participantId) || { participantId: g.participantId, submitted: g._count._all };
      rows.set(g.participantId, { ...row, entries: g._count._all, points: byPoints ? g._sum.score || 0 : g._count._all, words: g._sum.wordCount || 0 });
    }
  }
  // Organizers and reviewers aren't ranked unless the event lets them take part.
  const barred = [...(settings.allowJuryParticipation ? [] : ['jury']), ...(settings.allowOrganizerParticipation ? [] : ['organizer'])];
  if (barred.length && rows.size) {
    const staff = await prisma.contestMembership.findMany({ where: { contestId: contest.id, role: { in: barred }, status: 'active', userId: { in: [...rows.keys()] } }, select: { userId: true } });
    for (const s of staff) rows.delete(s.userId);
  }
  // Ranking by words only means something when the entries have word counts.
  if (byWords && ![...rows.values()].some((r) => r.words > 0)) byWords = false;
  const users = await prisma.user.findMany({ where: { id: { in: [...rows.keys()] } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const sorted = [...rows.values()]
    .map((r) => ({ ...r, points: Math.round(r.points * 100) / 100, username: name[r.participantId] }))
    .sort((a, b) => (byWords ? b.words - a.words : 0) || b.points - a.points || b.entries - a.entries || (b.submitted || 0) - (a.submitted || 0) || a.username.localeCompare(b.username));
  // Equal on everything (score, accepted, then submitted entries) shares a rank; so before anything is
  // accepted the ranking follows the entries submitted, not one shared 1st place.
  const key = (r) => [byWords ? r.words : r.points, r.entries, r.submitted || 0].join('|');
  let rank = 0;
  const ranked = sorted.map((r, i) => {
    if (i === 0 || key(r) !== key(sorted[i - 1])) rank = i + 1;
    return { ...r, rank };
  });
  ranked.byWords = byWords;
  return ranked;
}

// Words and revisions stop changing once results are locked (published) or the event is archived.
// With results always open there is no publishing, so only archiving freezes them.
function resultsFinal(contest, settings) {
  if (contest.status === 'archived') return true;
  if (settings && resultsMode(settings) === 'always') return false;
  return !!contest.resultsPublishedAt;
}

// Are the results open to everyone? By the event's "results" rule:
//   always       — from the start, as reviews come in (no publish step)
//   afterReview  — by themselves once reviewing is over (event completed or archived), or when published
//   manual       — only when the organizers publish them
function resultsMode(settings) {
  if (hiddenMode(settings)) return 'manual';
  return require('./participationService').read(settings).rules.results || 'always';
}
// Hidden until results: everything about how entries fare stays with the organizers until the results are published.
function hiddenMode(settings) {
  return require('./participationService').read(settings).rules.hidden === 'on';
}
// The events hidden until results right now (for pages that span events: one's own entries, figures).
async function hiddenEventIds() {
  const rows = await prisma.contest.findMany({ where: { resultsPublishedAt: null, deletedAt: null, settings: { participation: { contains: '"hidden":"on"' } } }, select: { id: true } });
  return rows.map((r) => r.id);
}
// Is it hidden from this person now? (Organizers always see.)
function hiddenFor(req, contest = req.contest, settings = req.settings) {
  if (!contest || !hiddenMode(settings) || contest.resultsPublishedAt) return false;
  return !(req.permissions && req.permissions.has('manageEvent'));
}
// Blind judging: reviewers do not see who made the entries (by default in photo events) until the
// results are published. Organizers still see everything.
function blindOn(contest, settings) {
  const r = require('./participationService').read(settings || {}).rules.blind || 'auto';
  return r === 'on' || (r === 'auto' && ['photo', 'photowalk'].includes(contest && contest.type));
}
function blindFor(req, contest = req.contest, settings = req.settings) {
  if (!contest || contest.resultsPublishedAt || !blindOn(contest, settings)) return false;
  return !(req.permissions && req.permissions.has('manageEvent'));
}
function resultsOpen(contest, settings) {
  const mode = resultsMode(settings);
  if (mode === 'always') return true;
  if (contest.resultsPublishedAt) return true;
  return mode === 'afterReview' && ['completed', 'archived'].includes(contest.status);
}

// A finished, archived or cancelled event cannot change any more, except by a superuser.
function archivedFor(contest, permissions) {
  return ['completed', 'archived', 'cancelled'].includes(contest.status) && !(permissions && permissions.has('deleteAnything'));
}

async function setResultsPublished({ actor, contest, published }) {
  await prisma.contest.update({ where: { id: contest.id }, data: { resultsPublishedAt: published ? new Date() : null } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: published ? 'results.published' : 'results.unpublished', entityType: 'Contest', entityId: contest.id, details: { title: contest.title } });
}

// ── Assignments ────────────────────────────────────────────────────────────

// Jury members who may review entries from this wiki: event-wide jury and that wiki's jury.
// Who may review a wiki's entries, by the event's choice of reviewers: its jury, the wiki's
// local admins (signed in to Zury, rights checked in the last week), and/or its participants.
async function jurorsFor(contestId, wiki, settings = null) {
  let who = ['jury'];
  try {
    if (settings && settings.reviewers) who = JSON.parse(settings.reviewers);
  } catch {
    /* the jury */
  }
  const notBlocked = { eventBlocks: { none: { contestId, liftedAt: null } } };
  const ids = [];
  const roles = [...(who.includes('jury') ? ['jury'] : []), ...(who.includes('participants') ? ['participant'] : [])];
  if (roles.length) {
    const rows = await prisma.contestMembership.findMany({
      where: { contestId, role: { in: roles }, status: 'active', OR: [{ role: 'participant' }, { wiki: { in: ['', wiki] } }], user: notBlocked },
      select: { userId: true },
    });
    ids.push(...rows.map((r) => r.userId));
  }
  if (who.includes('localAdmins')) {
    const { RIGHTS_MAX_AGE_MS } = require('./permissionService');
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
async function distribute({ actor, contest, settings, wiki, ids = null, exclude = [], weigh = 'assigned' }) {
  const required = Math.max(1, settings.requiredReviews || 1);
  const cap = settings.reviewAssignment === 'fixed' && settings.assignPerJuror > 0 ? settings.assignPerJuror : Infinity;
  const entries = await prisma.submission.findMany({
    where: { contestId: contest.id, status: { in: REVIEWABLE }, ...(wiki && { wiki }), ...(ids && { id: { in: ids } }) },
    orderBy: { id: 'asc' },
    select: { id: true, wiki: true, participantId: true, assignments: { select: { jurorId: true } }, reviews: { select: { jurorId: true } } },
  });
  let loads = new Map();
  if (weigh === 'done') {
    const seen = new Set();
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
    loads = new Map((await prisma.reviewAssignment.groupBy({ by: ['jurorId'], where: { contestId: contest.id }, _count: { _all: true } })).map((r) => [r.jurorId, r._count._all]));
  }
  const jurorCache = new Map();
  const data = [];
  let unfilled = 0;
  const conflicts = new Set((await prisma.reviewConflict.findMany({ where: { contestId: contest.id }, select: { jurorId: true, participantId: true } })).map((c) => c.jurorId + ':' + c.participantId));
  const banned = new Set((await prisma.eventBlock.findMany({ where: { contestId: contest.id, liftedAt: null }, select: { userId: true } })).map((b) => b.userId));
  // Hardest to place first: entries with the fewest possible reviewers get theirs before the pool runs low.
  for (const e of entries) if (!jurorCache.has(e.wiki)) jurorCache.set(e.wiki, await jurorsFor(contest.id, e.wiki, settings));
  const roundJury = settings.roundJurors ? new Set(settings.roundJurors) : null;
  if (roundJury) for (const [k, v] of jurorCache) jurorCache.set(k, v.filter((id) => roundJury.has(id)));
  const options = (e) => jurorCache.get(e.wiki).filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId)).length;
  entries.sort((x, y) => options(x) - options(y) || x.id - y.id);
  for (const e of entries) {
    if (banned.has(e.participantId)) continue;
    if (!jurorCache.has(e.wiki)) jurorCache.set(e.wiki, (await jurorsFor(contest.id, e.wiki, settings)).filter((id) => !roundJury || roundJury.has(id)));
    const taken = new Set([...e.assignments.map((a) => a.jurorId), ...e.reviews.map((r) => r.jurorId)]);
    let missing = required - taken.size;
    const pool = jurorCache.get(e.wiki).filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId) && !taken.has(id) && !exclude.includes(id) && (loads.get(id) || 0) < cap);
    while (missing > 0 && pool.length) {
      pool.sort((a, b) => (loads.get(a) || 0) - (loads.get(b) || 0) || a - b);
      const jurorId = pool.shift();
      data.push({ contestId: contest.id, submissionId: e.id, jurorId, assignedById: actor ? actor.id : null });
      loads.set(jurorId, (loads.get(jurorId) || 0) + 1);
      missing -= 1;
    }
    if (missing > 0) unfilled += 1;
  }
  if (data.length) await prisma.reviewAssignment.createMany({ data });
  // Each juror hears once how many entries came their way.
  const perJuror = new Map();
  for (const d of data) perJuror.set(d.jurorId, (perJuror.get(d.jurorId) || 0) + 1);
  for (const [jurorId, n] of perJuror) {
    if (!actor || jurorId !== actor.id) await notifications.notify(jurorId, { kind: 'review.assigned', message: 'You have {n} new entries to review in {event}.', params: { n, event: contest.title }, link: `${pathOf(contest)}/review`, contestId: contest.id });
  }
  if (data.length || !ids) await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'assignments.distributed', entityType: 'Contest', entityId: contest.id, details: { created: data.length, unfilled, wiki: wiki || undefined, automatic: !actor || undefined } });
  return { created: data.length, unfilled };
}

// New entries go to reviewers right away when the event shares them out automatically.
async function autoAssign({ contest, settings, ids }) {
  if (!ids.length || !settings.juryReviewEnabled || !['equal', 'fixed'].includes(settings.reviewAssignment)) return null;
  return distribute({ actor: null, contest, settings, wiki: null, ids });
}

// Reviewers who haven't reviewed here for `days` days (or never, having had entries that long)
// give back the entries they haven't reviewed; those go to the active reviewers, in the usual
// way (least busy first, never someone's own entry). Returns { reviewers, moved, unfilled }.
async function reassignInactive({ actor, contest, settings, wiki = null, days = 7 }) {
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
  const { created, unfilled } = await distribute({ actor, contest, settings, wiki, ids, exclude: [...inactive] });
  await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'assignments.reassigned', entityType: 'Contest', entityId: contest.id, details: { days, reviewers: [...inactive], taken: taken.length, created, unfilled } });
  return { reviewers: inactive.size, moved: taken.length, unfilled };
}

async function assign({ actor, contest, settings = null, submissionId, jurorId }) {
  const entry = await prisma.submission.findFirst({ where: { id: submissionId, contestId: contest.id } });
  if (!entry) throw new ReviewError('That entry no longer exists.');
  if (await prisma.reviewConflict.count({ where: { contestId: contest.id, jurorId, participantId: entry.participantId } })) throw new ReviewError('This reviewer has a conflict of interest with the participant.');
  if (entry.participantId === jurorId) throw new ReviewError("Reviewers can't review their own entries.");
  if (!(await jurorsFor(contest.id, entry.wiki, settings)).includes(jurorId)) throw new ReviewError('This person is not on the reviewers for this wiki.');
  await prisma.reviewAssignment.upsert({
    where: { submissionId_jurorId: { submissionId, jurorId } },
    update: {},
    create: { contestId: contest.id, submissionId, jurorId, assignedById: actor.id },
  });
  if (jurorId !== actor.id) await notifications.notify(jurorId, { kind: 'review.assigned', message: 'You have a new entry to review in {event}.', params: { event: contest.title }, link: `${pathOf(contest)}/review`, contestId: contest.id });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignment.added', entityType: 'Submission', entityId: submissionId, details: { title: entry.title, jurorId } });
}

// Who reviews which entry, set from the assignments page: 'open' (anyone of them) turns assignment
// off and takes back every assignment not yet reviewed; 'assigned' or 'equal' turn it on, so a
// reviewer sees and reviews only what is theirs. Returns { mode, cancelled }.
async function setAssignment({ actor, contest, mode }) {
  if (!['open', 'assigned', 'equal', 'fixed'].includes(mode)) throw new ReviewError('Unknown way of assigning.');
  let cancelled = 0;
  if (mode === 'open') {
    const open = await prisma.reviewAssignment.findMany({
      where: { contestId: contest.id, submission: { status: { in: REVIEWABLE } } },
      select: { id: true, jurorId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
    });
    const ids = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId)).map((a) => a.id);
    if (ids.length) cancelled = (await prisma.reviewAssignment.deleteMany({ where: { id: { in: ids } } })).count;
  }
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { reviewAssignment: mode } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.mode', entityType: 'Contest', entityId: contest.id, details: { mode, cancelled } });
  return { mode, cancelled };
}

// Rebalance: every unreviewed assignment of a waiting entry is taken back and the whole pool is
// shared out again (fewest options first, conflicts and bans respected). Reviews already given stay.
// mode 'share' (proportional): whoever has reviewed more so far gets fewer, so in the end each has
// done about the same; 'equal': the waiting entries split evenly, whatever was done before.
// Returns { before, created, moved, unfilled }.
async function rebalance({ actor, contest, settings, wiki = null, mode = 'share' }) {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } },
    select: { id: true, jurorId: true, submissionId: true, submission: { select: { reviews: { select: { jurorId: true } } } } },
  });
  const pending = open.filter((a) => !a.submission.reviews.some((r) => r.jurorId === a.jurorId));
  const before = new Set(pending.map((a) => a.submissionId + ':' + a.jurorId));
  if (pending.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: pending.map((a) => a.id) } } });
  const r = await distribute({ actor, contest, settings, wiki, weigh: mode === 'equal' ? 'none' : 'done' });
  const after = await prisma.reviewAssignment.findMany({ where: { contestId: contest.id, submission: { status: { in: REVIEWABLE }, ...(wiki && { wiki }) } }, select: { submissionId: true, jurorId: true } });
  const moved = after.filter((a) => !before.has(a.submissionId + ':' + a.jurorId)).length;
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.rebalanced', entityType: 'Contest', entityId: contest.id, details: { mode, taken: pending.length, created: r.created, moved, unfilled: r.unfilled } });
  return { before: pending.length, created: r.created, moved, unfilled: r.unfilled };
}

// Conflicts of interest: a reviewer who must not review one participant's entries.
async function conflicts(contestId) {
  const rows = await prisma.reviewConflict.findMany({ where: { contestId }, orderBy: { createdAt: 'desc' } });
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.jurorId, r.participantId]))] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return rows.map((r) => ({ id: r.id, juror: users.get(r.jurorId) || '?', participant: users.get(r.participantId) || '?' }));
}
async function addConflict({ actor, contest, jurorName, participantName }) {
  const find = (n) => prisma.user.findFirst({ where: { username: String(n || '').trim().replace(/_/g, ' ') }, select: { id: true, username: true } });
  const [j, p] = await Promise.all([find(jurorName), find(participantName)]);
  if (!j || !p) throw new ReviewError('Both people must have signed in to Zury once.');
  if (j.id === p.id) throw new ReviewError('Choose two different people.');
  await prisma.reviewConflict.upsert({ where: { contestId_jurorId_participantId: { contestId: contest.id, jurorId: j.id, participantId: p.id } }, update: {}, create: { contestId: contest.id, jurorId: j.id, participantId: p.id, createdById: actor.id } });
  // An open assignment between them goes back to the pool.
  const gone = await prisma.reviewAssignment.deleteMany({ where: { contestId: contest.id, jurorId: j.id, submission: { participantId: p.id, reviews: { none: { jurorId: j.id } } } } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.added', entityType: 'User', entityId: j.id, details: { juror: j.username, participant: p.username, unassigned: gone.count } });
  return gone.count;
}
async function removeConflict({ actor, contest, id }) {
  const r = await prisma.reviewConflict.findFirst({ where: { id, contestId: contest.id } });
  if (!r) return;
  await prisma.reviewConflict.delete({ where: { id: r.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'conflict.removed', entityType: 'User', entityId: r.jurorId, details: { participantId: r.participantId } });
}

// Unreviewed assignments only: a review already given stays.
async function unassign({ actor, contest, assignmentId }) {
  const a = await prisma.reviewAssignment.findFirst({ where: { id: assignmentId, contestId: contest.id }, include: { submission: { select: { title: true } } } });
  if (!a) throw new ReviewError('That assignment no longer exists.');
  await prisma.reviewAssignment.delete({ where: { id: a.id } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignment.removed', entityType: 'Submission', entityId: a.submissionId, details: { title: a.submission.title, jurorId: a.jurorId } });
}

// Takes back everything a jury member hasn't reviewed yet (e.g. when they step down).
async function releaseJuror({ actor, contest, jurorId, wiki }) {
  const open = await prisma.reviewAssignment.findMany({
    where: { contestId: contest.id, jurorId, submission: { reviews: { none: { jurorId } }, ...(wiki && { wiki }) } },
    select: { id: true },
  });
  if (open.length) await prisma.reviewAssignment.deleteMany({ where: { id: { in: open.map((a) => a.id) } } });
  await audit.record({ actorId: actor.id, contestId: contest.id, action: 'assignments.released', entityType: 'User', entityId: jurorId, details: { count: open.length } });
  return open.length;
}

/**
 * For the assignments page: each jury member's load, and the entries still
 * waiting with who has them. wiki limits both to one wiki.
 */
async function assignmentOverview({ contestId, settings, wiki }) {
  const required = Math.max(1, settings.requiredReviews || 1);
  // The reviewers, by the event's choice (jury, local admins, participants), with the wikis they review.
  const wikiList = wiki ? [wiki] : (await prisma.contestWiki.findMany({ where: { contestId, status: { not: 'pending' } }, select: { wiki: true } })).map((w) => w.wiki);
  const pool = new Map();
  for (const w of wikiList) for (const id of await jurorsFor(contestId, w, settings)) pool.set(id, [...(pool.get(id) || []), w]);
  const people = await prisma.user.findMany({ where: { id: { in: [...pool.keys()] } }, select: { id: true, username: true } });
  const lastReview = new Map((await prisma.review.groupBy({ by: ['jurorId'], where: { contestId }, _max: { updatedAt: true } })).map((r) => [r.jurorId, r._max.updatedAt]));
  const jurors = new Map(people.map((u) => [u.id, { id: u.id, username: u.username, wikis: pool.get(u.id).length === wikiList.length && wikiList.length > 1 ? [''] : pool.get(u.id), assigned: 0, reviewed: 0, lastAt: lastReview.get(u.id) || null }]));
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
      id: true, title: true, wiki: true, participant: { select: { username: true } },
      assignments: { select: { id: true, jurorId: true, juror: { select: { username: true } } } },
      reviews: { select: { jurorId: true } },
    },
  });
  // Every waiting entry with fewer reviewers than it needs (the list above shows the first 300).
  const { Prisma } = require('@prisma/client');
  const [{ n }] = await prisma.$queryRaw`
    SELECT COUNT(*) AS n FROM Submission s
    WHERE s.contestId = ${contestId} AND s.status IN (${Prisma.join(REVIEWABLE)}) ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty}
      AND (SELECT COUNT(*) FROM ReviewAssignment a WHERE a.submissionId = s.id) < ${required}`;
  const unassigned = Number(n);
  return {
    required,
    jurors: [...jurors.values()].map((j) => ({ ...j, remaining: j.assigned - j.reviewed })).sort((a, b) => a.username.localeCompare(b.username)),
    entries: entries.map((e) => ({
      ...e,
      assignees: e.assignments.map((a) => ({ id: a.id, jurorId: a.jurorId, username: a.juror.username, done: e.reviews.some((r) => r.jurorId === a.jurorId) })),
    })),
    unassigned,
  };
}

// ── Appeals ────────────────────────────────────────────────────────────────

const APPEALABLE = ['rejected', 'disqualified'];

function canAppeal({ submission, contest, settings, user, now = new Date() }) {
  if (!user || submission.participantId !== user.id) return false;
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  // Hidden until results: nothing to appeal against before the results are out.
  if (hiddenMode(settings) && !contest.resultsPublishedAt) return false;
  if (!settings.appealsEnabled || !APPEALABLE.includes(submission.status)) return false;
  const appealRule = require('./participationService').read(settings).rules.appeals;
  if (appealRule === 'off' || (appealRule === 'rejected' && submission.status !== 'rejected')) return false;
  return !contest.appealDeadline || now <= contest.appealDeadline;
}

async function createAppeal({ user, contest, settings, submission, reason }) {
  if (!canAppeal({ submission, contest, settings, user })) throw new ReviewError('This entry cannot be appealed.');
  reason = String(reason || '').trim();
  if (reason.length < 10 || reason.length > 2000) throw new ReviewError('Explain the appeal in 10 to 2000 characters.');
  const maxAppeals = require('./participationService').read(settings).rules.maxAppeals || 1;
  if ((await prisma.appeal.count({ where: { submissionId: submission.id } })) >= maxAppeals) throw new ReviewError('This entry cannot be appealed again.');
  // While the event runs, the page as it is now replaces the entry's revision; after the end the end-time revision stays.
  if (require('./articleWatchService').running(contest) && !resultsFinal(contest, settings)) await require('./submissionService').repin(submission).catch(() => null);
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

// upheld: the entry goes back to the jury; dismissed: the earlier decision stands.
// Who may settle an appeal: the entry's own reviewers and organizers (manageAppeals), any way.
async function appealRights({ actor, permissions, appeal }) {
  const reviewed = await prisma.review.count({ where: { submissionId: appeal.submissionId, jurorId: actor.id } });
  const superuser = !!(permissions && permissions.has('deleteAnything'));
  const manager = !!(permissions && permissions.has('manageAppeals'));
  const may = !!reviewed || manager || superuser;
  return { accept: may, uphold: may, dismiss: may };
}

// accept: the entry is accepted; uphold: back to the reviewers; dismiss: the decision stands.
async function resolveAppeal({ actor, contest, appealId, action, response, permissions = null, settings = null }) {
  if (!['uphold', 'dismiss', 'accept'].includes(action)) throw new ReviewError('Unknown action.');
  if (archivedFor(contest, permissions)) throw new ReviewError('This event is over: it can no longer change.');
  const found = await prisma.appeal.findFirst({ where: { id: appealId, contestId: contest.id } });
  if (found && permissions) {
    const rights = await appealRights({ actor, permissions, appeal: found });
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

// The reviewer (or an organizer) accepts the entry: its reviews become "accept" and it is decided as accepted.
async function acceptOnAppeal({ actor, contest, appealId, response, settings }) {
  settings = settings || await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  return prisma.$transaction(async (tx) => {
    const appeal = await tx.appeal.findFirst({ where: { id: appealId, contestId: contest.id, status: 'open' }, include: { submission: true } });
    if (!appeal || appeal.submission.status !== 'appealed') throw new ReviewError('That appeal is already closed.');
    const sid = appeal.submissionId;
    const settled = await tx.appeal.updateMany({ where: { id: appeal.id, status: 'open' }, data: { status: 'upheld', response: String(response || '').trim().slice(0, 2000), resolvedById: actor.id, resolvedAt: new Date() } });
    if (settled.count !== 1) throw new ReviewError('That appeal is already closed.');
    // A reject turned accept gets an accept's points: 1 in Yes/No, at least the pass mark for a score.
    const method = settings.reviewMethod;
    const acceptPoints = (old) => (method === 'yesno' ? 1 : ['stars', 'number'].includes(method) ? Math.max(Number(old) || 0, Number(settings.passScore) || 0) : Number(old) || 0);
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

function appeals(contestId) {
  return prisma.appeal.findMany({
    where: { contestId },
    orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
    include: { submission: { select: { id: true, title: true, url: true, wiki: true, status: true, wordCount: true, reviews: { select: { jurorId: true, decision: true, comment: true, juror: { select: { username: true } } }, orderBy: { createdAt: 'asc' } } } }, user: { select: { username: true } }, resolvedBy: { select: { username: true } } },
  });
}

async function handOver({ actor, contest, settings, submissionId, toId }) {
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
async function handOverChoices({ contest, settings, entry, me }) {
  const ids = (await jurorsFor(contest.id, entry.wiki, settings)).filter((id) => id !== me && id !== entry.participantId);
  if (!ids.length) return [];
  return prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true }, orderBy: { username: 'asc' } });
}

module.exports = {
  HOLD_DAYS, holdOf, holdRules, releaseStaleHolds,
  blindOn,
  blindFor, disagreement, pointsGap, setAssignment, rebalance, conflicts, addConflict, removeConflict, takeLock, releaseLock, locksAmong, resultsMode, resultsOpen, hiddenMode, hiddenFor, hiddenEventIds,
  handOver, handOverChoices,
  reassignInactive,
  autoAssign,
  verdict, decide, DECISION_RULES, juryActivity, queuePage, QUEUE_SORTS,
  REVIEWABLE,
  assignedMode,
  reviewBlock,
  jurorsFor,
  distribute,
  assign,
  unassign,
  releaseJuror,
  assignmentOverview,
  ReviewError,
  markScheme,
  scoreMarks,
  queue,
  entryForReview,
  saveReview,
  progress,
  leaderboard,
  setResultsPublished,
  resultsFinal,
  archivedFor,
  appealRights,
  canAppeal,
  createAppeal,
  resolveAppeal,
  appeals,
};
