// An event's contributions found on the wikis: GET /api/events/:id/org/tracking (anyone, when the statistics are
// public), POST /api/events/:id/tracking/refresh (organizers: check now).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Loose } from '@zury/core';
import { byId } from '../../event';
import { HttpError } from '../../auth';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent } from './event-org-config';
import * as T from '../../lib/event-org/tracking';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });

export default async function orgTrackingRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/tracking', async (req) => {
    const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null);
    if (!c) throw new HttpError(404, 'Event Not Found');
    req.permissions = c.permissions;
    if (!c.settings.publicStatisticsEnabled && !c.permissions.has('viewStatistics')) throw new HttpError(403, "This event's statistics aren't public.");
    const [summary, local] = await Promise.all([T.summary(c.contest.id, { wiki: c.wikiScope ? c.wikiScope.wiki : null }), wikiLocalFor(languageFor(req))]);
    const manyWikis = !c.wikiScope && c.eventWikis.length > 1;
    return {
      summary: {
        ...summary,
        byWiki: summary.byWiki.map((w) => ({ ...w, wikiText: local(w.wiki) })),
        recent: summary.recent.map((r) => ({ id: r.id, pageTitle: r.pageTitle, isNew: r.isNew, username: r.username, wiki: r.wiki, wikiText: manyWikis ? local(r.wiki) : '', source: r.source, revId: r.revId, sizeDiff: r.sizeDiff, timestamp: r.timestamp })),
      },
      tracking: T.enabledFor(c.settings),
      trackedAt: c.eventSettings.trackedAt || null,
      sources: T.SOURCES,
      manyWikis,
      canRefresh: c.permissions.has('manageEvent'),
      tz: c.effectiveContest.timezone,
    };
  });

  app.post<{ Params: { id: string }; Body: Loose }>('/events/:id/tracking/refresh', { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await orgEvent(req as Req, reply as FastifyReply, 'manageEvent');
    const { added, errors } = await T.refresh({ contest: c.contest, settings: c.eventSettings, eventWikis: c.eventWikis });
    const found = say(added === 1 ? '{n} new contribution found.' : '{n} new contributions found.', { n: added });
    return errors.length
      ? { ok: true, warning: say(`${found.text} Some wikis could not be read: {errors}`, { n: added, errors: errors.join('; ') }) }
      : { ok: true, success: found };
  });
}
