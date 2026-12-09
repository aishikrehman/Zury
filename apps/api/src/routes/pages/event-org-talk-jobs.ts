// The talk-page template queue of an event with entries: GET /api/events/:id/org/talk-jobs (?dry=1 adds the dry
// run), POST /api/events/:id/talk-jobs/queue, /run (the counts after a few posts) and /retry.
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { eventTypes, urls } from '@zury/core';
import type { Loose } from '@zury/core';
import { HttpError } from '../../auth';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { env } from '../../config';
import { orgEvent, eventWide } from './event-org-config';
import * as T from '../../lib/event-org/talkJobs';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });

async function entriesEvent(req: Req, reply: FastifyReply) {
  const c = await orgEvent(req, reply, 'manageEvent');
  // The queue covers every wiki's entries: organizers of the whole event only.
  eventWide(c, 'manageEvent');
  if (eventTypes.EVENT_TYPES[c.contest.type]?.entries === false) throw new HttpError(404, 'Not Found');
  return c;
}

export default async function orgTalkJobsRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/talk-jobs', async (req, reply) => {
    const c = await entriesEvent(req as Req, reply);
    const dry = req.query.dry ? await T.plan(c.contest, c.settings) : null;
    const [counts, failedJobs, local] = await Promise.all([T.counts(c.contest.id), T.failed(c.contest.id), wikiLocalFor(languageFor(req))]);
    return {
      texts: T.textsOf(c.contest, c.settings),
      counts,
      failedJobs: failedJobs.map((j) => ({ id: j.id, page: j.page, error: j.error })),
      dry: dry && { rows: dry.rows.slice(0, 1000).map((r) => ({ ...r, host: urls.dbnameToHost(r.wiki), wikiText: local(r.wiki) })), todo: dry.rows.filter((r) => r.has === false && (!r.job || r.job.status !== 'done')).length },
    };
  });

  app.post<{ Params: { id: string }; Body: Loose }>('/events/:id/talk-jobs/queue', async (req, reply) => {
    const c = await entriesEvent(req as Req, reply);
    const n = await T.queue({ actor: req.user as Loose, contest: c.contest, settings: c.settings });
    return { ok: true, success: say('{n} pages queued.', { n }) };
  });

  // A few posts with the organizer's login; the page asks again until nothing waits.
  app.post<{ Params: { id: string }; Body: Loose }>('/events/:id/talk-jobs/run', async (req, reply) => {
    const c = await entriesEvent(req as Req, reply);
    return { ok: true, ...(await T.run({ contest: c.contest, settings: c.settings, token: req.session.wikimediaToken, url: `${env.siteUrl ? env.siteUrl.replace(/\/$/, '') : `${req.protocol}://${req.host}`}${c.base}` })) };
  });

  app.post<{ Params: { id: string }; Body: Loose }>('/events/:id/talk-jobs/retry', async (req, reply) => {
    const c = await entriesEvent(req as Req, reply);
    await T.retry(c.contest.id);
    return { ok: true };
  });
}
