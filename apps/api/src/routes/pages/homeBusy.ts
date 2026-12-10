// "Busy now": a reviewer away for a while, optionally until a day. Kept on their profile, so it holds in every
// event: while busy they get no new entries when entries are shared out (what they have stays). Only they change it.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { assignment } from '@zury/core';
import { requireAuth } from '../../auth';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const say = (text: string) => ({ text });

async function profileOf(userId: number): Promise<Loose> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { profile: true } });
  try { return JSON.parse((u && u.profile) || '{}') || {}; } catch { return {}; }
}

export default async function homeBusyRoutes(app: FastifyInstance) {
  app.get('/user/busy', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { busy: assignment.busyOf(await profileOf(req.user!.id)) };
  });

  app.post<{ Body: Loose }>('/user/busy', { preHandler: requireAuth }, async (req) => {
    const body = req.body || {};
    const on = body.on === true || body.on === 'on' || body.on === '1';
    const until = typeof body.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.until) ? body.until : null;
    if (on && until && until < new Date().toISOString().slice(0, 10)) return { ok: false, danger: say('Choose a day from today on.') };
    const p = await profileOf(req.user!.id);
    if (on) p.busy = { until, since: new Date().toISOString() };
    else delete p.busy;
    await prisma.user.update({ where: { id: req.user!.id }, data: { profile: JSON.stringify(p) } });
    return { ok: true, busy: assignment.busyOf(p), success: say(on ? 'You are busy now: no new entries come to you.' : 'You are back: new entries can come to you again.') };
  });
}
