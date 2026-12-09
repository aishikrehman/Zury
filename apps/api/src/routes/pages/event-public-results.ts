// An event's results page (agent 3): GET /results.
import type { FastifyInstance } from 'fastify';
import { eventFor, type PReq } from '../../lib/event-public/common';
import { resultsModel } from '../../lib/event-public/results';

export default async function eventResultsRoutes(app: FastifyInstance) {
  app.get('/events/:id/results', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return resultsModel(await eventFor(req as PReq));
  });
}
