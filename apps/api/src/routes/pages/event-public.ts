// An event's public pages (agent 3): the front page (About, or the overview) and its announcement form.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { notification } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import * as features from '../../features';
import { helpersFor } from '../review';
import { eventFor, wikiNames, extrasOf, type PReq } from '../../lib/event-public/common';
import { frontModel } from '../../lib/event-public/front';

export default async function eventPublicRoutes(app: FastifyInstance) {
  app.get('/events/:id/front', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    return frontModel(c, { user: (req.user as Record<string, unknown> | null) || null, features: await features.all(), h: helpersFor(req), wikiLocal: await wikiNames(req) });
  });

  // Organizers post a short announcement on the About page; participants get a bell notification.
  app.post('/events/:id/announce', async (req, reply) => {
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!c.permissions.has('editEvent')) throw forbidden();
    const user = req.user as { id: number; username: string };
    const text = String(((req.body || {}) as Record<string, unknown>).text || '').trim().slice(0, 500);
    if (!text) return { ok: false };
    const x = extrasOf(c.settings);
    const stored = (() => { try { return JSON.parse(c.baseSettings.extras || '{}') || {}; } catch { return {}; } })();
    const item = { at: new Date().toISOString(), text, by: user.username };
    await prisma.contestSettings.update({ where: { contestId: c.contest.id }, data: { extras: JSON.stringify({ ...stored, announcements: [...x.announcements, item] }) } });
    const people = await prisma.contestMembership.findMany({ where: { contestId: c.contest.id, role: 'participant', status: 'active' }, select: { userId: true } });
    await notification.notify(people.map((p) => p.userId).filter((id) => id !== user.id), { kind: 'event.announcement', message: '{event}: {text}', params: { event: c.contest.title, text }, link: c.base || '/', contestId: c.contest.id });
    return { ok: true, success: { text: 'Announcement posted.', params: {} }, item };
  });
}
