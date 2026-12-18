import type { FastifyInstance } from 'fastify';
import { prisma, Prisma } from '@zury/db';
import { ALL_REASONS } from '@zury/shared';
import { requireAuth, forbidden } from '../../auth';
import { helpersFor } from '../review';
import { eventFor, notFound, type PReq, type Loose } from '../../lib/event-public/common';
import { juryHubData, reviewTeam, takesEntries, rebalance } from '../../lib/event-public/juryHub';

const CLOSED = ['completed', 'archived', 'cancelled'];

async function reasonStats(contestId: number, wiki: string | null, tr: (s: string) => string) {
  const rows = await prisma.review.findMany({ where: { contestId, decision: 'reject', comment: { not: '' }, ...(wiki && { submission: { wiki } }) }, select: { comment: true }, take: 20000 });
  const keyOf = new Map<string, string>();
  for (const r of ALL_REASONS) { keyOf.set(r.toLowerCase(), r); keyOf.set(tr(r).toLowerCase(), r); }
  const n = new Map<string, number>();
  for (const r of rows) for (const raw of r.comment.split(/;\s*|\n/)) { const part = raw.trim().replace(/[.।]+$/, ''); if (!part || part.length > 80) continue; const k = keyOf.get(part.toLowerCase()) || '\u0000' + part; n.set(k, (n.get(k) || 0) + 1); }
  const list = [...n.entries()].filter(([k, c]) => !k.startsWith('\u0000') || c >= 2).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([key, count]) => ({ reason: key.startsWith('\u0000') ? key.slice(1) : tr(key), n: count }));
  return { rejected: await prisma.review.count({ where: { contestId, decision: 'reject', ...(wiki && { submission: { wiki } }) } }), list };
}

async function juryPairs(contestId: number, wiki: string | null) {
  const rows = await prisma.$queryRaw<Loose[]>`
    SELECT r1.jurorId AS a, r2.jurorId AS b, COUNT(*) AS n, SUM(r1.decision = r2.decision) AS agree
    FROM Review r1 JOIN Review r2 ON r2.submissionId = r1.submissionId AND r2.jurorId > r1.jurorId
    JOIN Submission s ON s.id = r1.submissionId
    WHERE r1.contestId = ${contestId} ${wiki ? Prisma.sql`AND s.wiki = ${wiki}` : Prisma.empty}
      AND r1.decision IN ('accept', 'reject') AND r2.decision IN ('accept', 'reject') AND s.status <> 'withdrawn'
    GROUP BY r1.jurorId, r2.jurorId
    HAVING COUNT(*) >= 3
    ORDER BY COUNT(*) DESC
    LIMIT 60`;
  const ids = [...new Set(rows.flatMap((r) => [Number(r.a), Number(r.b)]))];
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
  return rows.map((r) => { const n = Number(r.n); const agree = Number(r.agree || 0); return { a: names.get(Number(r.a)) || '?', b: names.get(Number(r.b)) || '?', n, agree, pct: n ? Math.round((agree / n) * 100) : 0 }; });
}

export default async function eventReviewStatsRoutes(app: FastifyInstance) {
  app.get('/events/:id/review-stats', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!takesEntries(c) || !reviewTeam(c)) throw notFound('Not Found');
    const hub = await juryHubData(c, (req.user as Loose) || null).catch(() => null);
    const h = helpersFor(req as never);
    const reasons = await reasonStats(c.contest.id, c.wikiScope ? c.wikiScope.wiki : null, (x) => h.t(x)).catch(() => null);
    const pairs = c.permissions.has('manageEvent') ? await juryPairs(c.contest.id, c.wikiScope ? c.wikiScope.wiki : null).catch(() => []) : [];
    return { jury: hub ? hub.jury : null, canRebalance: hub ? hub.canRebalance : false, canReviewHere: hub ? hub.canReviewHere : false, pairs, reasons, compare: c.permissions.has('manageEvent') };
  });

  app.get('/events/:id/review/others', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    if (!takesEntries(c)) throw notFound('Not Found');
    await requireAuth(req, reply);
    if (!['manageEvent', 'assignJury'].some((p) => c.permissions.has(p))) throw forbidden();
    const me = (req.user as Loose).id as number;
    const jurorId = Number.parseInt(String((req.query as Loose).reviewer), 10) || null;
    const where = { contestId: c.contest.id, ...(c.wikiScope && { submission: { wiki: c.wikiScope.wiki } }), ...(jurorId ? { jurorId } : { jurorId: { not: me } }) };
    const [reviews, people] = await Promise.all([
      prisma.review.findMany({ where, orderBy: { updatedAt: 'desc' }, take: 300, select: { id: true, decision: true, comment: true, points: true, updatedAt: true, juror: { select: { id: true, username: true } }, submission: { select: { id: true, title: true, status: true, participant: { select: { username: true } } } } } }),
      prisma.review.groupBy({ by: ['jurorId'], where: { contestId: c.contest.id }, _count: { _all: true } }),
    ]);
    const names = new Map((await prisma.user.findMany({ where: { id: { in: people.map((p) => p.jurorId) } }, select: { id: true, username: true } })).map((u) => [u.id, u.username]));
    return { reviews, reviewers: people.map((p) => ({ id: p.jurorId, username: names.get(p.jurorId) || '?', n: p._count._all })).sort((a, b) => b.n - a.n), jurorId };
  });

  app.post('/events/:id/review-stats/rebalance', async (req, reply) => {
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!takesEntries(c)) throw notFound('Not Found');
    if (CLOSED.includes((c.effectiveContest || c.contest).status) && !c.permissions.has('deleteAnything')) return { ok: false, danger: { text: 'This event is over: it can no longer change.' } };
    if (!['assignJury', 'manageAssignments'].some((p) => c.permissions.has(p))) throw forbidden();
    const body = (req.body || {}) as Loose;
    const r = await rebalance({ actor: req.user, contest: c.contest, settings: c.eventSettings, wiki: c.wikiScope?.wiki || null, mode: body.mode === 'equal' ? 'equal' : 'share' });
    const { t } = helpersFor(req);
    return { ok: true, success: t('Shared out again: {m} entries changed hands.', { m: r.moved }) + (r.unfilled ? ' ' + t('{n} still need a reviewer.', { n: r.unfilled }) : '') };
  });
}
