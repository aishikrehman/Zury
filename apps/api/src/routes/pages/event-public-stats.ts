import type { FastifyInstance } from 'fastify';
import { eventFor, notFound, type PReq } from '../../lib/event-public/common';
import { statisticsModel, impactFor, canSeeStats } from '../../lib/event-public/statistics';
import { reachFor } from '../../lib/event-public/reach';
import { statsPrivacy } from '../../lib/event-public/stats';

export default async function eventStatsRoutes(app: FastifyInstance) {
  app.get('/events/:id/statistics', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return statisticsModel(await eventFor(req as PReq));
  });
  app.get('/events/:id/statistics/impact', async (req, reply) => {
    const c = await eventFor(req as PReq);
    if (!canSeeStats(c)) throw notFound('Not Found');
    reply.header('Cache-Control', 'private, max-age=600');
    return impactFor([c.contest.id], c.contest.startDate);
  });
  app.get('/events/:id/statistics/reach', async (req, reply) => {
    const c = await eventFor(req as PReq);
    if (!['photo', 'photowalk'].includes(c.contest.type)) throw notFound('Not Found');
    if (!c.settings.publicStatisticsEnabled && !c.permissions.has('viewStatistics')) throw notFound('Not Found');
    reply.header('Cache-Control', 'private, max-age=600');
    const data = await reachFor(c.contest);
    return statsPrivacy(c).hideNames && Array.isArray(data.people) ? { ...data, people: data.people.map((p: Record<string, unknown>) => ({ ...p, name: '' })) } : data;
  });
}
