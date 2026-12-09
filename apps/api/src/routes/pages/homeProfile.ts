// A person's profile page.
// No public profiles: the page is for its owner (and platform administrators); anyone else is sent on to the
// person's Wikimedia account (a real page for every name), as { go }.
import type { FastifyInstance } from 'fastify';
import { i18n } from '@zury/shared';
import { HttpError } from '../../auth';
import { wikiLocalFor } from '../../eventLook';
import { dictionary, languageFor, viewerZone } from '../shell';
import { findUser, centralAuth, profile } from '../../lib/home/profile';

export default async function homeProfileRoutes(app: FastifyInstance) {
  app.get<{ Params: { username: string } }>('/home/profile/:username', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const u = await findUser(String(req.params.username || ''));
    if (!u) throw new HttpError(404, 'User Not Found');
    const own = req.user?.id === u.id;
    if (!own && !req.permissions.has('managePlatformRoles')) return { go: centralAuth(u.username) };
    const code = languageFor(req);
    const h = i18n.helpers(code, dictionary(code), viewerZone(req));
    return profile(u, own, h, await wikiLocalFor(code));
  });
}
