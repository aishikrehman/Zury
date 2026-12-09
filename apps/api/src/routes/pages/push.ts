// Push notifications on this device: the server's public key, then
// the device's subscription. Loading this file also hands the bell's notify() its push sender.
import type { FastifyInstance } from 'fastify';
import { notification } from '@zury/core';
import { requireAuth } from '../../auth';
import * as push from '../../lib/push';

notification.setPushSender((ids, msg) => push.toUsers(ids, msg));

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export default async function pushRoutes(app: FastifyInstance) {
  app.get('/push/key', async () => ({ key: push.publicKey() }));
  app.post('/push/subscribe', { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const ok = await push.subscribe(req.user!.id, req.body as Loose);
    return reply.code(ok ? 200 : 400).send({ ok });
  });
  app.post('/push/unsubscribe', { preHandler: requireAuth }, async (req) => {
    await push.unsubscribe(req.user!.id, String(((req.body || {}) as Loose).endpoint || ''));
    return { ok: true };
  });
}
