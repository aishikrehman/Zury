// A reviewer's target in each running event: the entries handed to them (or, when nothing was
// handed out, every entry in the event), how many they have decided, their pace over the last
// 7 days, and whether that pace finishes the rest before the event's end.
const prisma = require('../config/prisma');

const DAY = 86400000;

async function forUser(uid, contests) {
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
  const n = (rows, id) => (rows.find((r) => r.contestId === id) || { _count: { _all: 0 } })._count._all;
  const perDay = Math.round((week / 7) * 10) / 10;
  const targets = list
    .map((contest) => (n(given, contest.id) ? { contest, given: n(given, contest.id), done: n(doneRows, contest.id) } : { contest, given: n(allRows, contest.id), done: n(mineRows, contest.id) }))
    .filter((x) => x.given)
    .map((x) => {
      const left = Math.max(0, x.given - x.done);
      const by = x.contest.reviewDeadline || x.contest.endDate;
      const end = by ? new Date(by).getTime() : null;
      const daysLeft = end && end > now ? Math.max(1, Math.ceil((end - now) / DAY)) : null;
      // Reviews a day needed to finish by the end; "behind" when the recent pace falls short.
      const need = left && daysLeft ? Math.ceil(left / daysLeft) : 0;
      return { ...x, left, days: perDay ? Math.ceil(left / perDay) : null, daysLeft, need, behind: !!(need && perDay < need) };
    });
  return { targets, week, perDay };
}

module.exports = { forUser };
