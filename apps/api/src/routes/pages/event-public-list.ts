import type { FastifyInstance } from 'fastify';
import { requireAuth, forbidden } from '../../auth';
import { helpersFor } from '../review';
import { eventFor, type PReq, type Loose } from '../../lib/event-public/common';
import { listModel, canEditList, save } from '../../lib/event-public/worklist';

export default async function eventListRoutes(app: FastifyInstance) {
  app.get('/events/:id/list', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    const m = await listModel(c, (req.user as Loose) || null);
    return m || { redirect: c.base };
  });

  app.post('/events/:id/list', async (req, reply) => {
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!(c.wikiScope || c.eventWikis.length > 1 ? c.scope.global : c.permissions).has('manageEvent')) throw forbidden();
    if (!canEditList(c)) return { ok: false };
    const r = await save({ actor: req.user as Loose, contest: c.contest, text: ((req.body || {}) as Loose).text });
    const { t } = helpersFor(req);
    return r.error ? { ok: true, warning: t(r.error) } : { ok: true, success: t('{n} items on the list.', { n: r.items }) };
  });
}
