// An event's review statistics (agent 3): GET /review-stats and POST /assignments/rebalance, answered with JSON. Here under
// /api/events/:id/review-stats and /api/events/:id/review-stats/rebalance; GET /api/events/:id/review/others (other reviewers' decisions).
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { requireAuth, forbidden } from '../../auth';
import { helpersFor } from '../review';
import { eventFor, notFound, type PReq, type Loose } from '../../lib/event-public/common';
import { juryHubData, reviewTeam, takesEntries, rebalance } from '../../lib/event-public/juryHub';

const CLOSED = ['completed', 'archived', 'cancelled'];

export default async function eventReviewStatsRoutes(app: FastifyInstance) {
  app.get('/events/:id/review-stats', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!takesEntries(c) || !reviewTeam(c)) throw notFound('Not Found');
    const hub = await juryHubData(c, (req.user as Loose) || null).catch(() => null);
    return { jury: hub ? hub.jury : null, canRebalance: hub ? hub.canRebalance : false, canReviewHere: hub ? hub.canReviewHere : false };
  });

  // Other reviewers: their decisions, newest first (read-only), for organizers and those who assign reviewers.
  // ?reviewer=<id>: one of them (else everyone but oneself).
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

  // Every waiting entry shared out again: proportionally (whoever has reviewed more gets fewer) or equally.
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
