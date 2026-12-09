// An event's context for its pages: by id (/api/events/12?wiki=bn) or by address (/api/resolve?path=/wam/2026/bn/config).
import type { FastifyInstance } from 'fastify';
import { byId, resolve, publicView } from '../event';
import { HttpError } from '../auth';

const notFound = () => new HttpError(404, 'Event Not Found');

export default async function eventRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { wiki?: string } }>('/events/:id', async (req) => {
    const c = await byId(req.subject, Number(req.params.id), req.query.wiki || null);
    if (!c) throw notFound();
    return publicView(c);
  });

  app.get<{ Querystring: { path?: string } }>('/resolve', async (req) => {
    const found = await resolve(req.subject, String(req.query.path || ''));
    if (!found || !found.context) throw notFound();
    return { ...publicView(found.context), page: found.rest };
  });
}
