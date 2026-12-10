// An event's results page (agent 3): GET /results; once published, the public sees the saved copy (lib/event-public/resultsCopy.ts).
import type { FastifyInstance } from 'fastify';
import { eventFor, notFound, type PReq } from '../../lib/event-public/common';
import { resultsView, copyFor } from '../../lib/event-public/resultsCopy';

export default async function eventResultsRoutes(app: FastifyInstance) {
  app.get('/events/:id/results', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return resultsView(await eventFor(req as PReq));
  });

  // One saved copy of the published results (organizers and reviewers).
  app.get<{ Params: { id: string; v: string } }>('/events/:id/results/copy/:v', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!/^\d{1,6}$/.test(req.params.v)) throw notFound('Not Found');
    const got = await copyFor(await eventFor(req as unknown as PReq), Number(req.params.v));
    if (!got) throw notFound('Not Found');
    return got;
  });
}
