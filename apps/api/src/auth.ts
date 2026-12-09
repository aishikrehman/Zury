// Who is asking: the signed-in person (from the session), their Zury and Wikimedia roles, and the
// permissions those give. Rights older than a day
// are looked up again on Meta; a failed lookup keeps the last verified ones until they expire.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { prisma } from '@zury/db';
import { permission, rights } from '@zury/core';
import type { Subject } from '@zury/core';

declare module 'fastify' {
  interface FastifyRequest {
    subject: Subject;
    /** The current scope's permissions: global, or the event's once one is loaded. */
    permissions: Set<string>;
    user: Subject['user'];
  }
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}
export const forbidden = () => new HttpError(403, "You don't have permission to do that.");

async function users(app: FastifyInstance) {
  app.decorateRequest('subject', null as unknown as Subject);
  app.decorateRequest('permissions', null as unknown as Set<string>);
  app.decorateRequest('user', null);

  app.addHook('preHandler', async (req: FastifyRequest) => {
    req.subject = permission.EMPTY_SUBJECT;
    req.user = null;
    req.permissions = permission.globalPermissions(req.subject);
    const userId = req.session.userId;
    if (!userId) return;
    let subject = await permission.loadSubject(userId);
    if (!subject || subject.user!.status !== 'active') {
      delete req.session.userId;
      return;
    }
    if (rights.needsRefresh(subject.user!)) {
      if (await rights.refreshFromWikimedia(subject.user!)) subject = await permission.loadSubject(userId);
    }
    req.subject = subject!;
    req.user = subject!.user;
    req.permissions = permission.globalPermissions(subject!);
  });
}

export default fp(users, { name: 'zury-users', dependencies: ['zury-sessions'] });

/** Signed in, or 401 (pages send the visitor to /login with where to come back to). */
export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  if (req.user) return;
  if (req.method === 'GET' && !req.url.startsWith('/api/')) {
    req.session.returnTo = req.url;
    return reply.redirect('/login');
  }
  throw new HttpError(401, 'Log in first.');
}

/** Any of these permissions in the current scope. */
export const requirePermission = (...anyOf: string[]) => async (req: FastifyRequest, reply: FastifyReply) => {
  if (!req.user) return requireAuth(req, reply);
  if (!anyOf.some((p) => req.permissions.has(p))) throw forbidden();
};

/** Review in the menu only for people on a jury somewhere. */
export async function onJury(userId: number): Promise<boolean> {
  return (await prisma.contestMembership.count({ where: { userId, role: 'jury', status: 'active', contest: { deletedAt: null } }, take: 1 })) > 0;
}
