const prisma = require('../config/prisma');

const DAY_MS = 24 * 60 * 60 * 1000;
const DECIDED = ['approved', 'rejected', 'disqualified'];
const INACTIVE = ['withdrawn'];

// One formatter per time zone; formatting is the slow part with 100,000+ entries.
const formatters = new Map();
const dayKey = (d, timeZone = 'UTC') => {
  if (!formatters.has(timeZone)) formatters.set(timeZone, new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }));
  return formatters.get(timeZone).format(d);
};
// Every zone's offset is a multiple of 15 minutes, so entries in the same quarter hour share a day.
const QUARTER = 15 * 60 * 1000;

// Counts per calendar day (in timeZone) between from and to, including empty days.
function dailySeries(dates, from, to, timeZone = 'UTC') {
  const counts = new Map();
  const keyOf = new Map();
  for (const d of dates) {
    const q = Math.floor(new Date(d).getTime() / QUARTER);
    let key = keyOf.get(q);
    if (!key) keyOf.set(q, (key = dayKey(new Date(q * QUARTER), timeZone)));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const labels = [];
  const values = [];
  const days = Math.min(400, Math.max(1, Math.ceil((to - from) / DAY_MS) + 1));
  // Day by day up to the last moment (never a day that hasn't come yet), and that day itself.
  for (let i = 0; i < days; i++) {
    const at = from.getTime() + i * DAY_MS;
    if (at > to.getTime()) break;
    const key = dayKey(new Date(at), timeZone);
    if (labels[labels.length - 1] === key) continue;
    labels.push(key);
    values.push(counts.get(key) || 0);
  }
  const lastKey = dayKey(new Date(to), timeZone);
  if (labels[labels.length - 1] !== lastKey && labels.length < 400) { labels.push(lastKey); values.push(counts.get(lastKey) || 0); }
  return { labels, values };
}

const toMap = (rows, key) => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));

// wiki: limit submission numbers to one wiki of a multi-wiki event (people stay event-wide).
async function eventStats(contest, { wiki, now = new Date() } = {}) {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const [byStatus, byType, byWiki, top, memberships, dates, words, approvedWords] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['entryType'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['wiki'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true } }),
    prisma.submission.groupBy({
      by: ['participantId'],
      where: { ...where, status: { notIn: INACTIVE } },
      _count: { _all: true },
      orderBy: { _count: { participantId: 'desc' } },
      take: 10,
    }),
    prisma.contestMembership.groupBy({ by: ['role'], where: { contestId: contest.id, status: 'active' }, _count: { _all: true } }),
    prisma.submission.findMany({ where, select: { submittedAt: true, wordCount: true, status: true }, orderBy: { submittedAt: 'asc' } }),
    prisma.submission.aggregate({ where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true } }),
    prisma.submission.aggregate({ where: { ...where, status: 'approved' }, _sum: { wordCount: true } }),
  ]);

  const status = toMap(byStatus, 'status');
  const total = Object.values(status).reduce((a, b) => a + b, 0);
  const active = total - (status.withdrawn || 0);
  const decided = DECIDED.reduce((n, s) => n + (status[s] || 0), 0);

  const users = await prisma.user.findMany({ where: { id: { in: top.map((t) => t.participantId) } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const approvedBy = await prisma.submission.groupBy({
    by: ['participantId'],
    where: { ...where, status: 'approved', participantId: { in: top.map((t) => t.participantId) } },
    _count: { _all: true },
  });
  const approvedMap = toMap(approvedBy, 'participantId');
  // Per person: not accepted too (for the participants chart); how many have something accepted; reviews given.
  const [rejectedBy, withAccepted, reviewsGiven, reviewersActive] = await Promise.all([
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { in: ['rejected', 'disqualified'] }, participantId: { in: top.map((t) => t.participantId) } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: 'approved' } }),
    prisma.review.count({ where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) } }),
    prisma.review.groupBy({ by: ['jurorId'], where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) } }),
  ]);
  const rejectedMap = toMap(rejectedBy, 'participantId');

  const from = contest.startDate && contest.startDate < now ? contest.startDate : dates[0]?.submittedAt || new Date(now - 13 * DAY_MS);
  const until = contest.endDate && contest.endDate < now ? contest.endDate : now;
  const series = dailySeries(dates.map((d) => d.submittedAt), from, until > from ? until : now, contest.timezone);
  // Words of the day's entries (not withdrawn), and of those accepted so far.
  const wordsOn = new Map();
  const acceptedOn = new Map();
  for (const d of dates) {
    if (INACTIVE.includes(d.status) || !d.wordCount) continue;
    const key = dayKey(new Date(d.submittedAt), contest.timezone);
    wordsOn.set(key, (wordsOn.get(key) || 0) + d.wordCount);
    if (d.status === 'approved') acceptedOn.set(key, (acceptedOn.get(key) || 0) + d.wordCount);
  }
  const wordSeries = { labels: series.labels, values: series.labels.map((l) => wordsOn.get(l) || 0), accepted: series.labels.map((l) => acceptedOn.get(l) || 0) };

  // Word statistics (when results count words): words by status, per participant, per article.
  let wordStats = null;
  const rankRow = await prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { rankBy: true, wordCountEnabled: true } });
  if (rankRow && (rankRow.wordCountEnabled || ['words', 'both'].includes(rankRow.rankBy))) {
    const [byStatusW, byPerson, biggest] = await Promise.all([
      prisma.submission.groupBy({ by: ['status'], where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true }, _count: { _all: true } }),
      prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true }, _count: { _all: true }, orderBy: { _sum: { wordCount: 'desc' } }, take: 10 }),
      prisma.submission.findMany({ where: { ...where, status: { notIn: INACTIVE }, wordCount: { gt: 0 } }, select: { id: true, title: true, wiki: true, wordCount: true, status: true, participant: { select: { username: true } } }, orderBy: { wordCount: 'desc' }, take: 10 }),
    ]);
    const ws = Object.fromEntries(byStatusW.map((r) => [r.status, { words: r._sum.wordCount || 0, count: r._count._all }]));
    const pick = (keys) => keys.reduce((a, k) => ({ words: a.words + (ws[k]?.words || 0), count: a.count + (ws[k]?.count || 0) }), { words: 0, count: 0 });
    const accepted = pick(['approved']);
    const rejected = pick(['rejected', 'disqualified', 'invalid']);
    const pending = pick(['pending', 'validated', 'under_review', 'needs_review']);
    const all = pick(Object.keys(ws));
    const people = await prisma.user.findMany({ where: { id: { in: byPerson.map((p) => p.participantId) } }, select: { id: true, username: true } });
    const pn = Object.fromEntries(people.map((u) => [u.id, u.username]));
    const acc = await prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: 'approved', participantId: { in: byPerson.map((p) => p.participantId) } }, _sum: { wordCount: true } });
    const accMap = Object.fromEntries(acc.map((r) => [r.participantId, r._sum.wordCount || 0]));
    wordStats = {
      all, accepted, rejected, pending: { words: all.words - accepted.words - rejected.words, count: all.count - accepted.count - rejected.count },
      average: all.count ? Math.round(all.words / all.count) : 0,
      averageAccepted: accepted.count ? Math.round(accepted.words / accepted.count) : 0,
      people: byPerson.map((p) => ({ username: pn[p.participantId], words: p._sum.wordCount || 0, accepted: accMap[p.participantId] || 0, count: p._count._all })),
      biggest: biggest.map((b) => ({ id: b.id, title: b.title, wiki: b.wiki, words: b.wordCount, status: b.status, username: b.participant?.username })),
    };
  }

  // Reviewers: how many each decided, accepted or not, and when last; reviews per day; words adding up day by day.
  const reviewRows = await prisma.review.findMany({ where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) }, select: { jurorId: true, decision: true, createdAt: true, updatedAt: true } });
  const byJuror = new Map();
  for (const r of reviewRows) {
    const j = byJuror.get(r.jurorId) || { reviews: 0, accepted: 0, rejected: 0, last: null, days: new Set() };
    j.reviews += 1;
    if (r.decision === 'accept') j.accepted += 1; else if (r.decision === 'reject') j.rejected += 1;
    const at = r.updatedAt || r.createdAt;
    if (!j.last || at > j.last) j.last = at;
    j.days.add(dayKey(new Date(r.createdAt), contest.timezone));
    byJuror.set(r.jurorId, j);
  }
  const jurorNames = byJuror.size ? Object.fromEntries((await prisma.user.findMany({ where: { id: { in: [...byJuror.keys()] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username])) : {};
  const reviewers = [...byJuror.entries()].map(([id, j]) => ({ username: jurorNames[id] || '?', reviews: j.reviews, accepted: j.accepted, rejected: j.rejected, last: j.last, activeDays: j.days.size })).sort((x, y) => y.reviews - x.reviews);
  const reviewSeries = dailySeries(reviewRows.map((r) => r.createdAt), from, until > from ? until : now, contest.timezone);
  let run = 0;
  let runAcc = 0;
  let runN = 0;
  const wordGrowth = { labels: wordSeries.labels, values: wordSeries.values.map((v) => (run += v)), accepted: wordSeries.accepted.map((v) => (runAcc += v)), entries: series.values.map((v) => (runN += v)) };

  // New articles and improved ones (created before the event, words counted are those added).
  const kindRows = await prisma.submission.groupBy({ by: ['kind', 'status'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true }, _sum: { wordCount: true } });
  const kinds = { new: { count: 0, accepted: 0, words: 0 }, improved: { count: 0, accepted: 0, words: 0 } };
  for (const r of kindRows) {
    const k = kinds[r.kind] || kinds.new;
    k.count += r._count._all;
    k.words += r._sum.wordCount || 0;
    if (r.status === 'approved') k.accepted += r._count._all;
  }

  return {
    kinds,
    survival: await survival([contest.id], wiki),
    wordStats,
    total,
    active,
    status,
    decided,
    reviewProgress: active ? Math.round((decided / active) * 100) : 0,
    validRate: active ? Math.round(((active - (status.invalid || 0)) / active) * 100) : 0,
    byType: toMap(byType, 'entryType'),
    byWiki: toMap(byWiki, 'wiki'),
    roles: toMap(memberships, 'role'),
    topParticipants: top.map((t) => ({ username: name[t.participantId], count: t._count._all, approved: approvedMap[t.participantId] || 0, rejected: rejectedMap[t.participantId] || 0 })),
    peopleAccepted: withAccepted.length,
    reviewsGiven,
    reviewersActive: reviewersActive.length,
    series,
    wordSeries,
    reviewers,
    reviewSeries,
    wordGrowth,
    last7: series.values.slice(-7),
    words: words._sum.wordCount || 0,
    approvedWords: approvedWords._sum.wordCount || 0,
  };
}

// The few numbers above an event's entries (counts by status, participants, review progress and,
// when words count, words by status), in three queries instead of eventStats' many.
async function keyStats(contest, { wiki } = {}) {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const [byStatus, memberships, rankRow] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true }, _sum: { wordCount: true } }),
    prisma.contestMembership.groupBy({ by: ['role'], where: { contestId: contest.id, status: 'active' }, _count: { _all: true } }),
    prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { rankBy: true, wordCountEnabled: true } }),
  ]);
  const status = toMap(byStatus, 'status');
  const total = Object.values(status).reduce((a, b) => a + b, 0);
  const active = total - (status.withdrawn || 0);
  const decided = DECIDED.reduce((n, s) => n + (status[s] || 0), 0);
  let wordStats = null;
  if (rankRow && (rankRow.wordCountEnabled || ['words', 'both'].includes(rankRow.rankBy))) {
    const ws = Object.fromEntries(byStatus.filter((r) => !INACTIVE.includes(r.status)).map((r) => [r.status, r._sum.wordCount || 0]));
    const sum = (keys) => ({ words: keys.reduce((a, k) => a + (ws[k] || 0), 0) });
    const all = sum(Object.keys(ws));
    const accepted = sum(['approved']);
    const rejected = sum(['rejected', 'disqualified', 'invalid']);
    wordStats = { all, accepted, rejected, pending: { words: all.words - accepted.words - rejected.words } };
  }
  return { total, active, status, decided, reviewProgress: active ? Math.round((decided / active) * 100) : 0, roles: toMap(memberships, 'role'), wordStats };
}

async function userStats(userId, now = new Date(), days = 30) {
  const from = new Date(now - (days - 1) * DAY_MS);
  const [rows, byStatus] = await Promise.all([
    prisma.submission.findMany({ where: { participantId: userId, submittedAt: { gte: from }, contest: { deletedAt: null } }, select: { submittedAt: true } }),
    prisma.submission.groupBy({ by: ['status'], where: { participantId: userId, contest: { deletedAt: null } }, _count: { _all: true } }),
  ]);
  const status = toMap(byStatus, 'status');
  // Events hidden until results: their decided entries count as waiting.
  const hiddenIds = await require('./reviewService').hiddenEventIds();
  if (hiddenIds.length) {
    const { maskStatus } = require('./submissionService');
    const inHidden = await prisma.submission.groupBy({ by: ['status'], where: { participantId: userId, contestId: { in: hiddenIds } }, _count: { _all: true } });
    for (const g of inHidden) { const to = maskStatus(g.status); if (to === g.status) continue; status[g.status] -= g._count._all; if (!status[g.status]) delete status[g.status]; status[to] = (status[to] || 0) + g._count._all; }
  }
  return { series: dailySeries(rows.map((r) => r.submittedAt), from, now), status };
}

async function platformStats(now = new Date(), days = 30) {
  const from = new Date(now - (days - 1) * DAY_MS);
  const [subs, signups, byType, byStatus, nRejected, nDeleted, byWiki, evWiki] = await Promise.all([
    prisma.submission.findMany({ where: { submittedAt: { gte: from } }, select: { submittedAt: true } }),
    prisma.user.findMany({ where: { createdAt: { gte: from } }, select: { createdAt: true } }),
    prisma.contest.groupBy({ by: ['type'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.contest.groupBy({ by: ['status'], where: { deletedAt: null }, _count: { _all: true } }),
    prisma.contest.count({ where: { deletedAt: null, approval: 'rejected' } }),
    prisma.contest.count({ where: { deletedAt: { not: null } } }),
    prisma.submission.groupBy({ by: ['wiki'], _count: { _all: true }, orderBy: { _count: { wiki: 'desc' } }, take: 6 }),
    prisma.contest.groupBy({ by: ['primaryWiki'], where: { deletedAt: null }, _count: { _all: true } }),
  ]);
  return {
    submissions: dailySeries(subs.map((s) => s.submittedAt), from, now),
    signups: dailySeries(signups.map((s) => s.createdAt), from, now),
    eventsByType: toMap(byType, 'type'),
    // Turned down (not approved) and deleted events are counted beside the statuses.
    eventsByStatus: { ...toMap(byStatus, 'status'), ...(nRejected ? { notApproved: nRejected } : {}), ...(nDeleted ? { deleted: nDeleted } : {}) },
    submissionsByWiki: toMap(byWiki, 'wiki'),
    eventsByWiki: toMap(evWiki, 'primaryWiki'),
  };
}

// Stage 6: totals for any set of events (an edition, a series), counted without doubles:
// - an entry is one page on one wiki (wiki + pageKey): the same article entered in two events
//   counts once; withdrawn entries don't count; it counts as approved if approved anywhere;
// - a person counts once however many events, editions or wikis they took part in
//   (registered participants and anyone who submitted);
// - words are those of the distinct approved entries.
const empty = () => ({ eventCount: 0, entries: 0, approved: 0, words: 0, approvedWords: 0, participants: 0, wikis: [] });

async function topPeople(contestIds, take = 25) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return [];
  const { Prisma } = require('@prisma/client');
  const rows = await prisma.$queryRaw`
    SELECT s.participantId AS id, u.username AS username, COUNT(DISTINCT s.pageKey) AS entries,
           COUNT(DISTINCT CASE WHEN s.status = 'approved' THEN s.pageKey END) AS accepted,
           COALESCE(SUM(CASE WHEN s.status = 'approved' THEN s.wordCount ELSE 0 END), 0) AS words,
           COUNT(DISTINCT s.wiki) AS wikis
    FROM Submission s JOIN User u ON u.id = s.participantId
    WHERE s.contestId IN (${Prisma.join(ids)}) AND s.status <> 'withdrawn'
    GROUP BY s.participantId, u.username ORDER BY accepted DESC, entries DESC LIMIT ${take}`;
  return rows.map((r) => ({ username: r.username, entries: Number(r.entries), accepted: Number(r.accepted), words: Number(r.words), wikis: Number(r.wikis) }));
}

async function byWiki(contestIds) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return [];
  const { Prisma } = require('@prisma/client');
  const rows = await prisma.$queryRaw`
    SELECT wiki, COUNT(DISTINCT pageKey) AS entries, COUNT(DISTINCT CASE WHEN status = 'approved' THEN pageKey END) AS approved,
           COUNT(DISTINCT participantId) AS participants
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' GROUP BY wiki ORDER BY entries DESC`;
  return rows.map((r) => ({ wiki: r.wiki, entries: Number(r.entries), approved: Number(r.approved), participants: Number(r.participants) }));
}

async function rollup(contestIds) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return empty();
  const { Prisma } = require('@prisma/client');
  const inIds = Prisma.join(ids);
  // Counted by the database (a series can hold hundreds of thousands of entries): one row per
  // distinct page (pageKey, which names its wiki: bnwiki:123), approved if approved anywhere,
  // with its largest word count.
  const [[totals], [people], wikis] = await Promise.all([
    prisma.$queryRaw`
      SELECT COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved') AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY pageKey) AS pages`,
    prisma.$queryRaw`
      SELECT COUNT(*) AS n FROM (
        SELECT participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { wiki: true, code: true } }),
  ]);
  const num = (v) => Number(v || 0);
  return {
    eventCount: ids.length,
    entries: num(totals.entries),
    words: num(totals.words),
    approved: num(totals.approved),
    approvedWords: num(totals.approvedWords),
    participants: num(people.n),
    wikis: [...new Map(wikis.map((w) => [w.wiki, w])).values()],
    survival: await survival(ids),
  };
}

// The same numbers for each event on its own, in three queries for all of them (not four per event):
// a Map of contestId → { entries, words, approved, approvedWords, participants, wikis }.
async function rollupEach(contestIds) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  const out = new Map(ids.map((id) => [id, { entries: 0, words: 0, approved: 0, approvedWords: 0, participants: 0, wikis: [] }]));
  if (!ids.length) return out;
  const { Prisma } = require('@prisma/client');
  const inIds = Prisma.join(ids);
  const [totals, people, wikis] = await Promise.all([
    prisma.$queryRaw`
      SELECT c, COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT contestId AS c, MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved') AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY contestId, pageKey) AS pages
      GROUP BY c`,
    prisma.$queryRaw`
      SELECT c, COUNT(*) AS n FROM (
        SELECT contestId AS c, participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT contestId, userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people
      GROUP BY c`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { contestId: true, wiki: true, code: true } }),
  ]);
  const num = (v) => Number(v || 0);
  totals.forEach((r) => Object.assign(out.get(Number(r.c)) || {}, { entries: num(r.entries), words: num(r.words), approved: num(r.approved), approvedWords: num(r.approvedWords) }));
  people.forEach((r) => { const o = out.get(Number(r.c)); if (o) o.participants = num(r.n); });
  wikis.forEach((w) => { const o = out.get(w.contestId); if (o && !o.wikis.some((x) => x.wiki === w.wiki)) o.wikis.push({ wiki: w.wiki, code: w.code }); });
  return out;
}

// The same numbers for groups of events (an edition each), in three queries for all groups:
// groups is [{ key, ids }]; a Map of key → { eventCount, entries, words, approved, approvedWords,
// participants, wikis }, each group counted without doubles (as rollup does). An event in
// two groups counts in the first.
async function rollupGroups(groups) {
  const out = new Map(groups.map((g) => [g.key, { eventCount: g.ids.length, entries: 0, words: 0, approved: 0, approvedWords: 0, participants: 0, wikis: [] }]));
  const keyOf = new Map();
  groups.forEach((g, i) => g.ids.map(Number).filter(Number.isInteger).forEach((id) => { if (!keyOf.has(id)) keyOf.set(id, i); }));
  if (!keyOf.size) return out;
  const { Prisma } = require('@prisma/client');
  const ids = [...keyOf.keys()];
  const inIds = Prisma.join(ids);
  // contestId → group number, inside the query. Written in as whole numbers (both are integers
  // made here): as bound values the number comes back from a derived table as an empty buffer.
  const grp = (col) => Prisma.raw(`CASE ${col} ${ids.map((id) => `WHEN ${Number(id)} THEN ${Number(keyOf.get(id))}`).join(' ')} END`);
  const [totals, people, wikis] = await Promise.all([
    prisma.$queryRaw`
      SELECT g, COUNT(*) AS entries, COALESCE(SUM(w), 0) AS words, COALESCE(SUM(a), 0) AS approved, COALESCE(SUM(CASE WHEN a = 1 THEN w ELSE 0 END), 0) AS approvedWords
      FROM (SELECT ${grp('contestId')} AS g, MAX(COALESCE(wordCount, 0)) AS w, MAX(status = 'approved') AS a FROM Submission
            WHERE contestId IN (${inIds}) AND status <> 'withdrawn' GROUP BY g, pageKey) AS pages
      GROUP BY g`,
    prisma.$queryRaw`
      SELECT g, COUNT(*) AS n FROM (
        SELECT ${grp('contestId')} AS g, participantId AS u FROM Submission WHERE contestId IN (${inIds}) AND status <> 'withdrawn'
        UNION SELECT ${grp('contestId')}, userId FROM ContestMembership WHERE contestId IN (${inIds}) AND role = 'participant' AND status = 'active') AS people
      GROUP BY g`,
    prisma.contestWiki.findMany({ where: { contestId: { in: ids }, status: { not: 'pending' } }, select: { contestId: true, wiki: true, code: true } }),
  ]);
  const num = (v) => Number(v || 0);
  const at = (g) => { const x = groups[Number(g)]; return x ? out.get(x.key) : null; };
  totals.forEach((r) => { const o = at(r.g); if (o) Object.assign(o, { entries: num(r.entries), words: num(r.words), approved: num(r.approved), approvedWords: num(r.approvedWords) }); });
  people.forEach((r) => { const o = at(r.g); if (o) o.participants = num(r.n); });
  wikis.forEach((w) => { const o = at(keyOf.get(w.contestId)); if (o && !o.wikis.some((x) => x.wiki === w.wiki)) o.wikis.push({ wiki: w.wiki, code: w.code }); });
  return out;
}

// Per event and wiki: distinct entries, accepted and people (for a wiki-by-edition table).
async function byWikiEach(contestIds) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return [];
  const { Prisma } = require('@prisma/client');
  const rows = await prisma.$queryRaw`
    SELECT contestId AS c, wiki, COUNT(DISTINCT pageKey) AS entries, COUNT(DISTINCT CASE WHEN status = 'approved' THEN pageKey END) AS approved,
           COUNT(DISTINCT participantId) AS participants
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status <> 'withdrawn' GROUP BY contestId, wiki`;
  return rows.map((r) => ({ contestId: Number(r.c), wiki: r.wiki, entries: Number(r.entries), approved: Number(r.approved), participants: Number(r.participants) }));
}

// Of the accepted articles, how many still stand on their wikis (as last checked by the article watch).
async function survival(contestIds, wiki = null) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return { accepted: 0, checked: 0, deleted: 0, redirect: 0, stand: 0 };
  const { Prisma } = require('@prisma/client');
  const [r] = await prisma.$queryRaw`
    SELECT COUNT(*) AS accepted,
           COALESCE(SUM(metadata LIKE '%"watch"%checkedAt%'), 0) AS checked,
           COALESCE(SUM(metadata LIKE '%"state":"deleted"%'), 0) AS deleted,
           COALESCE(SUM(metadata LIKE '%"state":"redirect"%'), 0) AS redirect
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status = 'approved' AND entryType = 'article' ${wiki ? Prisma.sql`AND wiki = ${wiki}` : Prisma.empty}`;
  const n = (v) => Number(v || 0);
  const out = { accepted: n(r.accepted), checked: n(r.checked), deleted: n(r.deleted), redirect: n(r.redirect) };
  out.stand = Math.max(0, out.checked - out.deleted - out.redirect);
  return out;
}

module.exports = {
  survival,
  topPeople,
  byWiki, byWikiEach, rollupGroups, eventStats, keyStats, userStats, platformStats, dailySeries, rollup, rollupEach };
