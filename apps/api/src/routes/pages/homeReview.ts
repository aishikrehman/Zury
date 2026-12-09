// My review queue across events.
import type { FastifyInstance } from 'fastify';
import { requireAuth } from '../../auth';
import { wikiLocalFor } from '../../eventLook';
import { languageFor } from '../shell';
import { myQueue } from '../../lib/home/reviewQueue';

export default async function homeReviewRoutes(app: FastifyInstance) {
  app.get('/home/review', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const startToday = new Date();
    startToday.setHours(0, 0, 0, 0);
    const data = await myQueue(req.user!.id, startToday);
    // Wiki names in the page's language, ready.
    const wikiLocal = await wikiLocalFor(languageFor(req));
    const events = data.events.map((e) => ({ ...e, wikiNames: e.wikis ? e.wikis.map(wikiLocal) : null }));
    return { ...data, events };
  });
}
