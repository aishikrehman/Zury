import type { FastifyInstance } from 'fastify';
import { user as userService, wikimediaApi, rights as rightsService } from '@zury/core';
import * as oauth from '../oauth';
import { localOr } from '../security';
import { ensureCsrfToken } from '../csrf';
import { onJury } from '../auth';
import { notFound, servesWeb } from '../spa';

function loginError(reply: import('fastify').FastifyReply, status: number, message: string) {
  return reply.code(status).type('text/html; charset=utf-8').send(`<!DOCTYPE html><meta charset="utf-8"><title>Login Failed</title><p>${message}</p><p><a href="/login">Log in</a></p>`);
}

export default async function authRoutes(app: FastifyInstance) {
  const limited = { config: { rateLimit: { max: 30, timeWindow: 10 * 60 * 1000 } } };

  app.get<{ Querystring: { to?: string } }>('/login', async (req, reply) => {
    if (req.user) return reply.redirect(localOr(req.query.to, '/dashboard'));
    if (typeof req.query.to === 'string' && req.query.to.length < 1000) req.session.returnTo = localOr(req.query.to, '/dashboard');
    if (!servesWeb()) return reply.redirect('/login/start');
    return notFound(req, reply);
  });

  app.get<{ Querystring: { to?: string } }>('/login/start', limited, async (req, reply) => {
    if (req.user) return reply.redirect(localOr(req.query.to, '/dashboard'));
    if (typeof req.query.to === 'string' && req.query.to.length < 1000) req.session.returnTo = localOr(req.query.to, '/dashboard');
    try {
      return reply.redirect(await oauth.start(req.session));
    } catch (err) {
      if (err instanceof oauth.WikimediaOAuthError) {
        req.log.error(err.message);
        return loginError(reply, 502, 'Could not start Wikimedia login. Please try again later.');
      }
      throw err;
    }
  });

  const callback = async (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) => {
    try {
      const done = await oauth.finish(req.session, req.query as Record<string, string | undefined>);
      if (!done) return loginError(reply, 400, 'This login link is invalid or has expired. Please log in again.');
      const globalInfo = await wikimediaApi.fetchGlobalUserInfo(done.identity.wikimediaId);
      const user = await userService.syncFromWikimedia({ ...done.identity, homeWiki: globalInfo?.home });
      if (user.status !== 'active') return loginError(reply, 403, 'This Zury account is not active.');
      if (globalInfo) await rightsService.replaceVerifiedRights(user.id, rightsService.extractTrackedRights(globalInfo), { editCount: globalInfo.editCount });

      const returnTo = localOr(req.session.returnTo, '/dashboard');
      await req.sessionControl.regenerate();
      req.session.userId = user.id;
      req.session.wikimediaToken = done.token;
      return reply.redirect(returnTo);
    } catch (err) {
      if (err instanceof oauth.WikimediaOAuthError) {
        req.log.error(err.message);
        return loginError(reply, 502, 'Wikimedia login could not be completed. Please try again.');
      }
      throw err;
    }
  };
  app.get('/auth/callback', limited, callback);
  app.get('/', limited, async (req, reply) => {
    const q = req.query as Record<string, string | undefined>;
    if ((q.oauth_verifier && q.oauth_token) || (q.code && q.state)) return callback(req, reply);
    return reply.callNotFound();
  });

  app.post('/logout', async (req, reply) => {
    await req.sessionControl.destroy();
    return reply.redirect('/');
  });

  app.get('/api/me', async (req) => {
    if (!req.user) return { user: null, permissions: [...req.permissions].sort(), csrfToken: req.session.csrfToken || '' };
    const u = req.user;
    return {
      user: { id: u.id, username: u.username, homeWiki: u.homeWiki, preferredLanguage: u.preferredLanguage, timezone: u.timezone, avatarUrl: u.avatarUrl },
      permissions: [...req.permissions].sort(),
      platformRoles: [...req.subject.platformRoles].sort(),
      adminWikis: [...req.subject.adminWikis].sort(),
      onJury: await onJury(u.id),
      csrfToken: ensureCsrfToken(req),
    };
  });
}
