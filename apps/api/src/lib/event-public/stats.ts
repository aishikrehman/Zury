import { prisma, Prisma } from '@zury/db';
import { eventContext, eventTypes, participation } from '@zury/core';
import type { EventContext } from '../../event';
import type { Loose } from './common';

const DAY_MS = 24 * 60 * 60 * 1000;
const DECIDED = ['approved', 'rejected', 'disqualified'];
const INACTIVE = ['withdrawn'];

const formatters = new Map<string, Intl.DateTimeFormat>();
const dayKey = (d: Date, timeZone = 'UTC') => {
  let f = formatters.get(timeZone);
  if (!f) { try { f = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }); } catch { f = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }); } formatters.set(timeZone, f); }
  return f.format(d);
};
const QUARTER = 15 * 60 * 1000;

export function dailySeries(dates: (Date | string)[], from: Date, to: Date, timeZone = 'UTC') {
  const counts = new Map<string, number>();
  const keyOf = new Map<number, string>();
  for (const d of dates) {
    const q = Math.floor(new Date(d).getTime() / QUARTER);
    let key = keyOf.get(q);
    if (!key) keyOf.set(q, (key = dayKey(new Date(q * QUARTER), timeZone)));
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const labels: string[] = [];
  const values: number[] = [];
  const days = Math.min(400, Math.max(1, Math.ceil((to.getTime() - from.getTime()) / DAY_MS) + 1));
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

const toMap = (rows: Loose[], key: string): Record<string, number> => Object.fromEntries(rows.map((r) => [r[key], r._count._all]));

export async function survival(contestIds: number[], wiki: string | null = null) {
  const ids = [...new Set(contestIds)].map(Number).filter(Number.isInteger);
  if (!ids.length) return { accepted: 0, checked: 0, deleted: 0, redirect: 0, stand: 0 };
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT COUNT(*) AS accepted,
           COALESCE(SUM(metadata LIKE '%"watch"%checkedAt%'), 0) AS checked,
           COALESCE(SUM(metadata LIKE '%"state":"deleted"%'), 0) AS deleted,
           COALESCE(SUM(metadata LIKE '%"state":"redirect"%'), 0) AS redirect
    FROM Submission WHERE contestId IN (${Prisma.join(ids)}) AND status = 'approved' AND entryType = 'article' ${wiki ? Prisma.sql`AND wiki = ${wiki}` : Prisma.empty}`;
  const r = rows[0] || {};
  const n = (v: unknown) => Number(v || 0);
  const out = { accepted: n(r.accepted), checked: n(r.checked), deleted: n(r.deleted), redirect: n(r.redirect), stand: 0 };
  out.stand = Math.max(0, out.checked - out.deleted - out.redirect);
  return out;
}

export function statsPrivacy(c: EventContext): { hideNames: boolean; hideJurors: boolean } {
  const can = (p: string) => c.permissions.has(p);
  const open = eventContext.resultsOpen(c.contest, c.settings);
  const hideNames = !open && ((!!c.settings.anonymousParticipants && !can('manageEvent') && !can('manageParticipants')) || eventContext.blindFor(c.permissions, c.contest, c.settings));
  const rules = (participation.read(c.settings) as Loose).rules || {};
  const hideJurors = !(rules.stats === 'anyone' || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some(can));
  return { hideNames, hideJurors };
}

export function wordBands(rows: { n: number; k: 'accepted' | 'pending' | 'rejected' }[], minWords = 0) {
  const sorted = rows.map((r) => r.n).sort((a, b) => a - b);
  const top = sorted[sorted.length - 1] || 0;
  const reach = Math.max(sorted.length >= 20 ? sorted[Math.floor((sorted.length - 1) * 0.95)] : top, minWords, 1);
  const raw = reach / 12;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const width = Math.max(1, Math.round([1, 2, 2.5, 5, 10].map((f) => f * mag).find((w) => w >= raw && Number.isInteger(w)) || 10 * mag));
  const count = Math.min(40, Math.floor(reach / width) + 1);
  const open = top >= count * width;
  const bands = Array.from({ length: count }, (_, i) => ({ from: i * width, to: i === count - 1 && open ? null : (i + 1) * width, accepted: 0, pending: 0, rejected: 0 }));
  for (const r of rows) bands[Math.min(count - 1, Math.floor(r.n / width))][r.k] += 1;
  return bands;
}

export async function eventStats(contest: Loose, { wiki, now = new Date(), hideNames = false, hideJurors = false }: { wiki?: string | null; now?: Date; hideNames?: boolean; hideJurors?: boolean } = {}) {
  const where = { contestId: contest.id, ...(wiki && { wiki }) };
  const [byStatus, byType, byWiki, top, memberships, dates, words, approvedWords] = await Promise.all([
    prisma.submission.groupBy({ by: ['status'], where, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['entryType'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['wiki'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true }, orderBy: { _count: { participantId: 'desc' } }, take: 10 }),
    prisma.contestMembership.groupBy({ by: ['role'], where: { contestId: contest.id, status: 'active' }, _count: { _all: true } }),
    prisma.submission.findMany({ where, select: { submittedAt: true, wordCount: true, status: true }, orderBy: { submittedAt: 'asc' } }),
    prisma.submission.aggregate({ where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true } }),
    prisma.submission.aggregate({ where: { ...where, status: 'approved' }, _sum: { wordCount: true } }),
  ]);
  const status = toMap(byStatus, 'status');
  const total = Object.values(status).reduce((a, b) => a + b, 0);
  const active = total - (status.withdrawn || 0);
  const decided = DECIDED.reduce((n, s) => n + (status[s] || 0), 0);
  const topIds = top.map((t) => t.participantId);
  const users = await prisma.user.findMany({ where: { id: { in: topIds } }, select: { id: true, username: true } });
  const name = Object.fromEntries(users.map((u) => [u.id, u.username]));
  const [approvedBy, rejectedBy, withAccepted, reviewsGiven, reviewersActive] = await Promise.all([
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: 'approved', participantId: { in: topIds } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { in: ['rejected', 'disqualified'] }, participantId: { in: topIds } }, _count: { _all: true } }),
    prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: 'approved' } }),
    prisma.review.count({ where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) } }),
    prisma.review.groupBy({ by: ['jurorId'], where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) } }),
  ]);
  const approvedMap = toMap(approvedBy, 'participantId');
  const rejectedMap = toMap(rejectedBy, 'participantId');

  const tz = contest.timezone || 'UTC';
  const start = contest.startDate ? new Date(contest.startDate) : null;
  const end = contest.endDate ? new Date(contest.endDate) : null;
  const from = start && start < now ? start : dates[0]?.submittedAt || new Date(now.getTime() - 13 * DAY_MS);
  const until = end && end < now ? end : now;
  const series = dailySeries(dates.map((d) => d.submittedAt), from, until > from ? until : now, tz);
  const wordsOn = new Map<string, number>();
  const acceptedOn = new Map<string, number>();
  for (const d of dates) {
    if (INACTIVE.includes(d.status) || !d.wordCount) continue;
    const key = dayKey(new Date(d.submittedAt), tz);
    wordsOn.set(key, (wordsOn.get(key) || 0) + d.wordCount);
    if (d.status === 'approved') acceptedOn.set(key, (acceptedOn.get(key) || 0) + d.wordCount);
  }
  const lengthRows: { n: number; k: 'accepted' | 'pending' | 'rejected' }[] = [];
  const heat: number[][] = Array.from({ length: 7 }, () => Array(24).fill(0));
  let partsOf: Intl.DateTimeFormat;
  try { partsOf = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); } catch { partsOf = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }); }
  const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  let measured = 0;
  for (const d of dates) {
    if (INACTIVE.includes(d.status)) continue;
    const p = partsOf.formatToParts(new Date(d.submittedAt));
    const wd = WD.indexOf(p.find((x) => x.type === 'weekday')?.value || '');
    const hr = Number(p.find((x) => x.type === 'hour')?.value) % 24;
    if (wd >= 0 && Number.isInteger(hr)) heat[wd][hr] += 1;
    if (!d.wordCount) continue;
    measured += 1;
    lengthRows.push({ n: d.wordCount, k: d.status === 'approved' ? 'accepted' : DECIDED.includes(d.status) || d.status === 'invalid' ? 'rejected' : 'pending' });
  }
  const wordSeries = { labels: series.labels, values: series.labels.map((l) => wordsOn.get(l) || 0), accepted: series.labels.map((l) => acceptedOn.get(l) || 0) };

  let wordStats: Loose | null = null;
  const rankRow = await prisma.contestSettings.findUnique({ where: { contestId: contest.id }, select: { rankBy: true, wordCountEnabled: true, typeConfig: true } });
  let minWords = 0;
  try { minWords = Number(eventTypes.readTypeConfig(contest.type, rankRow?.typeConfig).minWordCount) || 0; } catch { minWords = 0; }
  const lengths = measured ? wordBands(lengthRows, minWords) : null;
  if (rankRow && (rankRow.wordCountEnabled || ['words', 'both'].includes(String(rankRow.rankBy)))) {
    const [byStatusW, byPerson, biggest] = await Promise.all([
      prisma.submission.groupBy({ by: ['status'], where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true }, _count: { _all: true } }),
      prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: { notIn: INACTIVE } }, _sum: { wordCount: true }, _count: { _all: true }, orderBy: { _sum: { wordCount: 'desc' } }, take: 10 }),
      prisma.submission.findMany({ where: { ...where, status: { notIn: INACTIVE }, wordCount: { gt: 0 } }, select: { id: true, title: true, wiki: true, wordCount: true, status: true, participant: { select: { username: true } } }, orderBy: { wordCount: 'desc' }, take: 10 }),
    ]);
    const ws: Record<string, { words: number; count: number }> = Object.fromEntries(byStatusW.map((r) => [r.status, { words: r._sum.wordCount || 0, count: r._count._all }]));
    const pick = (keys: string[]) => keys.reduce((a, k) => ({ words: a.words + (ws[k]?.words || 0), count: a.count + (ws[k]?.count || 0) }), { words: 0, count: 0 });
    const accepted = pick(['approved']);
    const rejected = pick(['rejected', 'disqualified', 'invalid']);
    const all = pick(Object.keys(ws));
    const people = await prisma.user.findMany({ where: { id: { in: byPerson.map((p) => p.participantId) } }, select: { id: true, username: true } });
    const pn = Object.fromEntries(people.map((u) => [u.id, u.username]));
    const acc = await prisma.submission.groupBy({ by: ['participantId'], where: { ...where, status: 'approved', participantId: { in: byPerson.map((p) => p.participantId) } }, _sum: { wordCount: true } });
    const accMap = Object.fromEntries(acc.map((r) => [r.participantId, r._sum.wordCount || 0]));
    wordStats = {
      all, accepted, rejected, pending: { words: all.words - accepted.words - rejected.words, count: all.count - accepted.count - rejected.count },
      average: all.count ? Math.round(all.words / all.count) : 0,
      averageAccepted: accepted.count ? Math.round(accepted.words / accepted.count) : 0,
      people: byPerson.map((p) => ({ username: hideNames ? '' : pn[p.participantId], words: p._sum.wordCount || 0, accepted: accMap[p.participantId] || 0, count: p._count._all })),
      biggest: biggest.map((b) => ({ id: b.id, title: b.title, wiki: b.wiki, words: b.wordCount, status: b.status, username: hideNames ? '' : b.participant?.username })),
    };
  }

  const reviewRows = await prisma.review.findMany({ where: { contestId: contest.id, ...(wiki && { submission: { wiki } }) }, select: { jurorId: true, decision: true, createdAt: true, updatedAt: true } });
  const byJuror = new Map<number, { reviews: number; accepted: number; rejected: number; last: Date | null; days: Set<string> }>();
  for (const r of reviewRows) {
    const j = byJuror.get(r.jurorId) || { reviews: 0, accepted: 0, rejected: 0, last: null, days: new Set<string>() };
    j.reviews += 1;
    if (r.decision === 'accept') j.accepted += 1; else if (r.decision === 'reject') j.rejected += 1;
    const at = r.updatedAt || r.createdAt;
    if (!j.last || at > j.last) j.last = at;
    j.days.add(dayKey(new Date(r.createdAt), tz));
    byJuror.set(r.jurorId, j);
  }
  const jurorNames = byJuror.size ? Object.fromEntries((await prisma.user.findMany({ where: { id: { in: [...byJuror.keys()] } }, select: { id: true, username: true } })).map((u) => [u.id, u.username])) : {};
  const reviewers = hideJurors ? [] : [...byJuror.entries()].map(([id, j]) => ({ username: jurorNames[id] || '?', reviews: j.reviews, accepted: j.accepted, rejected: j.rejected, last: j.last, activeDays: j.days.size })).sort((x, y) => y.reviews - x.reviews);
  const reviewSeries = dailySeries(reviewRows.map((r) => r.createdAt), from, until > from ? until : now, tz);
  let run = 0; let runAcc = 0; let runN = 0;
  const wordGrowth = { labels: wordSeries.labels, values: wordSeries.values.map((v) => (run += v)), accepted: wordSeries.accepted.map((v) => (runAcc += v)), entries: series.values.map((v) => (runN += v)) };

  const kindRows = await prisma.submission.groupBy({ by: ['kind', 'status'], where: { ...where, status: { notIn: INACTIVE } }, _count: { _all: true }, _sum: { wordCount: true } });
  const kinds: Record<string, { count: number; accepted: number; words: number }> = { new: { count: 0, accepted: 0, words: 0 }, improved: { count: 0, accepted: 0, words: 0 } };
  for (const r of kindRows) {
    const k = kinds[r.kind] || kinds.new;
    k.count += r._count._all;
    k.words += r._sum.wordCount || 0;
    if (r.status === 'approved') k.accepted += r._count._all;
  }

  return {
    kinds,
    survival: await survival([contest.id], wiki || null),
    wordStats,
    total, active, status, decided,
    reviewProgress: active ? Math.round((decided / active) * 100) : 0,
    validRate: active ? Math.round(((active - (status.invalid || 0)) / active) * 100) : 0,
    byType: toMap(byType, 'entryType'),
    byWiki: toMap(byWiki, 'wiki'),
    roles: toMap(memberships, 'role'),
    topParticipants: top.map((t) => ({ username: hideNames ? '' : name[t.participantId], count: t._count._all, approved: approvedMap[t.participantId] || 0, rejected: rejectedMap[t.participantId] || 0 })),
    peopleAccepted: withAccepted.length,
    reviewsGiven,
    reviewersActive: reviewersActive.length,
    lengths, lengthMin: minWords, lengthBelow: minWords ? lengthRows.filter((r) => r.n < minWords).length : 0, heat,
    series, wordSeries, reviewers, reviewSeries, wordGrowth,
    last7: series.values.slice(-7),
    words: words._sum.wordCount || 0,
    approvedWords: approvedWords._sum.wordCount || 0,
  };
}
