import crypto from 'crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { HttpError } from './auth';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function tokensMatch(a: unknown, b: unknown): boolean {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  return bufA.length === bufB.length && crypto.timingSafeEqual(bufA, bufB);
}

export function ensureCsrfToken(req: FastifyRequest): string {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString('hex');
  return req.session.csrfToken;
}

async function csrf(app: FastifyInstance) {
  app.addHook('preHandler', async (req: FastifyRequest) => {
    if (req.session.userId) ensureCsrfToken(req);
    if (SAFE_METHODS.has(req.method)) return;
    const body = req.body as Record<string, unknown> | undefined;
    const submitted = (body && typeof body === 'object' ? body._csrf : undefined) || req.headers['x-csrf-token'];
    if (tokensMatch(submitted, req.session.csrfToken)) return;
    throw new HttpError(403, 'Invalid or missing form token. Please go back, reload the page and try again.');
  });
}

export default fp(csrf, { name: 'zury-csrf', dependencies: ['zury-sessions'] });
