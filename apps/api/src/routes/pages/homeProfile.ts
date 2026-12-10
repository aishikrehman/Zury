// A person's profile page.
// Signed-in people only: anyone signed in sees anyone's page (public events only); signed out, the login first.
import type { FastifyInstance } from 'fastify';
import { i18n } from '@zury/shared';
import { HttpError } from '../../auth';
import { wikiLocalFor } from '../../eventLook';
import { dictionary, languageFor, viewerZone } from '../shell';
import { findUser, profile } from '../../lib/home/profile';

export default async function homeProfileRoutes(app: FastifyInstance) {
  app.get<{ Params: { username: string } }>('/home/profile/:username', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!req.user) throw new HttpError(401, 'Login required');
    const u = await findUser(String(req.params.username || ''));
    if (!u) throw new HttpError(404, 'User Not Found');
    const own = req.user?.id === u.id;
    const code = languageFor(req);
    const h = i18n.helpers(code, dictionary(code), viewerZone(req));
    return profile(u, own, h, await wikiLocalFor(code));
  });
}
