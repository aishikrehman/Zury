// Moving an event into another one (/wam/2026/bn/move): what would move, then the move itself.
// The page asks GET /org/move?target= and posts /move with the confirmation.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import type { Loose } from '@zury/core';
import { orgEvent, eventWide, moveTargets } from './event-org-config';
import * as merge from '../../lib/event-org/merge';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const pathOf = (x: Loose) => x.path || `/contest/${x.id}`;

// The event chosen, if this person may move this one into it.
async function targetFor(req: Req, c: Awaited<ReturnType<typeof orgEvent>>, id: unknown): Promise<Loose> {
  const target = await prisma.contest.findFirst({ where: { id: Number(id) || 0, deletedAt: null }, include: { series: true, wikis: true } });
  if (!target || !(await moveTargets(req, c)).some((t) => t.id === target.id)) throw new merge.MergeError('Choose an event you run.');
  return target;
}

export default async function orgMoveRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/move', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'deleteAnything');
    try {
      const target = await targetFor(req as Req, c, req.query.target);
      const plan = await merge.preview({ source: c.contest, target });
      const site = await prisma.wikiSite.findUnique({ where: { dbname: plan.wiki }, select: { name: true, localName: true } });
      return {
        ok: true,
        target: { id: target.id, title: target.title },
        targetPath: pathOf(target),
        plan: { wiki: plan.wiki, existing: !!plan.existing, counts: plan.counts },
        wikiName: { name: site?.name || plan.wiki, localName: site?.localName && !(site.name || '').includes(site.localName) ? site.localName : '' },
        slug: c.contest.slug,
      };
    } catch (err) {
      if (!(err instanceof merge.MergeError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/move', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'deleteAnything');
    const b = req.body || {};
    try {
      const target = await targetFor(req as Req, c, b.target);
      if (String(b.confirmation || '').trim() !== c.contest.slug) throw new merge.MergeError('Type the address exactly to confirm.');
      const r = await merge.mergeInto({ actorId: req.user!.id, source: c.contest, target });
      return {
        ok: true,
        success: say('Moved into “{event}”: {entries} entries, {people} people, {sessions} sessions. The old address now leads here.', { event: target.title, entries: r.submissions, people: r.people, sessions: r.sessions }),
        redirect: `${pathOf(target)}/${r.code}`,
      };
    } catch (err) {
      if (!(err instanceof merge.MergeError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });
}
