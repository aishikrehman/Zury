// An event's review statistics (agent 3): GET /review-stats and POST /assignments/rebalance, answered with JSON. Here under
// /api/events/:id/review-stats and /api/events/:id/review-stats/rebalance.
import type { FastifyInstance } from 'fastify';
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
