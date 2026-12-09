// Appeals and the Patrol room's actions the review window uses: settle an appeal (accept, uphold,
// dismiss) and send an entry back to the reviewers, answering with JSON instead of a flash and a redirect.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { review as svc, eventContext } from '@zury/core';
import type { Loose } from '@zury/core';
import { forbidden } from '../auth';
import { load, canJudge, say, sid, notFound, type Req } from './review';
import type { EventContext } from '../event';

const RESOLVED = { uphold: 'Appeal upheld; the entry goes back to the reviewers.', dismiss: 'Appeal dismissed.', accept: 'Appeal accepted; the entry is accepted.' } as const;
// The Patrol room's people: appeal reviewers and managers, organizers, and the event's jury.
const patrolStaff = (c: EventContext) => c.permissions.has('reviewAppeal') || c.permissions.has('manageAppeals') || c.permissions.has('manageEvent') || (c.scope.eventRoles || []).includes('jury');

export default async function appealRoutes(app: FastifyInstance) {
  for (const action of ['accept', 'uphold', 'dismiss'] as const) {
    app.post<{ Params: { id: string; aid: string }; Querystring: Loose; Body: Loose }>(`/events/:id/appeals/:aid/${action}`, async (req, reply) => {
      const c = await load(req as unknown as Req, reply, { entries: false, closed: true });
      if (!/^\d{1,9}$/.test(req.params.aid)) throw notFound('Not Found');
      try {
        await svc.resolveAppeal({ actor: req.user, contest: c.effectiveContest, appealId: Number(req.params.aid), action, response: (req.body || {}).response, permissions: c.permissions, settings: c.eventSettings });
      } catch (err) {
        if (!(err instanceof svc.ReviewError)) throw err;
        return { ok: false, danger: say(err.message) };
      }
      return { ok: true, success: say(RESOLVED[action]) };
    });
  }

  // Back to the reviewers: the entry's reviews are cleared and it waits for review again.
  app.post<{ Params: { id: string; sid: string }; Querystring: Loose; Body: Loose }>('/events/:id/patrol/:sid/reopen', async (req, reply) => {
    const c = await load(req as Req, reply, { closed: true });
    if (!patrolStaff(c)) throw forbidden();
    if (eventContext.archivedFor(c.effectiveContest, c.permissions)) return { ok: false, danger: say('This event is over: it can no longer change.') };
    const s1 = await prisma.submission.findFirst({ where: { id: sid(req as Req), contestId: c.contest.id } });
    if (!s1) throw notFound();
    if (!['manageEvent', 'manageAppeals', 'reviewAppeal'].some((p) => c.permissions.has(p)) && !canJudge(c, s1)) throw notFound();
    if (!(c.permissions.has('manageEvent') || c.permissions.has('manageAppeals'))) throw forbidden();
    await svc.reopenEntry({ actor: req.user, contestId: c.contest.id, submission: s1 });
    return { ok: true, success: say('Sent back to the reviewers.'), query: `entry=${s1.id}` };
  });
}
