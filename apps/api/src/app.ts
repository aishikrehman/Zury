// The Fastify app: sessions, who is asking, form tokens, security headers, rate limits, and the routes.
import Fastify, { type FastifyError } from 'fastify';
import cookie from '@fastify/cookie';
import formbody from '@fastify/formbody';
import rateLimit from '@fastify/rate-limit';
import { env } from './config';
import sessions from './session';
import users, { HttpError } from './auth';
import csrf from './csrf';
import security from './security';
import authRoutes from './routes/auth';
import eventRoutes from './routes/events';
import reviewRoutes from './routes/review';
import appealRoutes from './routes/appeals';
import submissionRoutes from './routes/submissions';
import shellRoutes from './routes/shell';
import headRoutes from './routes/head';
import chatRoutes from './routes/chat';
import entriesRoutes from './routes/entries';
import compress from '@fastify/compress';
import spa, { rewriteUrl, notFound } from './spa';
import fs from 'fs';
import path from 'path';

export async function buildApp({ logger = true, prune = true }: { logger?: boolean; prune?: boolean } = {}) {
  // Behind Toolforge's proxy the visitor's address comes in X-Forwarded-For (rate limits, secure cookies).
  const app = Fastify({ logger, trustProxy: env.production ? ['loopback', 'linklocal', 'uniquelocal'] : false, rewriteUrl: (req) => rewriteUrl(req.url || '/', String(req.headers.accept || '')) });

  // Every answer over 1 KB goes out compressed: pages, scripts, styles and the API's JSON (a list of entries is a tenth the size).
  await app.register(compress, { global: true, threshold: 1024 });
  await app.register(cookie);
  await app.register(formbody);
  // Rate limits only where a route asks for one, and 120 a minute on the API.
  await app.register(rateLimit, { global: false });
  await app.register(security);
  await app.register(sessions, { prune });
  await app.register(users);
  await app.register(csrf);

  app.setErrorHandler((err: FastifyError | HttpError, req, reply) => {
    const e = err as FastifyError & { code?: string };
    // A record gone meanwhile is "not found"; a clash with an existing one, a conflict.
    const status = (err as HttpError).status || e.statusCode || (e.code === 'P2025' ? 404 : e.code === 'P2002' ? 409 : 500);
    if (status >= 500) req.log.error(err);
    const message = status >= 500 ? 'An unexpected error occurred.' : e.code === 'P2025' ? 'Not Found' : e.code === 'P2002' ? 'This already exists.' : err.message;
    return reply.code(status).send({ error: message });
  });
  // An unknown address: a page of the browser app when the API serves it (spa.ts), else 404.
  app.setNotFoundHandler(notFound);

  app.get('/healthz', async () => ({ ok: true }));
  await app.register(authRoutes);
  await app.register(async (api) => {
    // A page asks several things at once (its frame, the event, its header, its data): room for that, per minute.
    api.addHook('onRequest', api.rateLimit({ max: Number(process.env.ZURY_API_RATE) || (env.production ? 600 : 6000), timeWindow: 60 * 1000 }));
    await api.register(eventRoutes);
    await api.register(reviewRoutes);
    await api.register(appealRoutes);
    await api.register(submissionRoutes);
    await api.register(shellRoutes);
    await api.register(headRoutes);
    await api.register(chatRoutes);
    await api.register(entriesRoutes);
    // Each page's own routes: every file in routes/pages registers itself (one file per area of the site).
    const pagesDir = path.join(__dirname, 'routes', 'pages');
    for (const f of fs.readdirSync(pagesDir).filter((n) => /\.(ts|js)$/.test(n) && !n.endsWith('.d.ts')).sort()) {
      // One file that fails to load must not take the whole site down: its routes are missing, the rest work.
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const mod = require(path.join(pagesDir, f));
        await api.register(mod.default?.default ?? mod.default ?? mod);
      } catch (err) { app.log.error(`routes/pages/${f}: ${(err as Error).message}`); }
    }
  }, { prefix: '/api' });
  await app.register(spa);
  return app;
}
