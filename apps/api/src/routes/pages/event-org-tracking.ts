import { Readable } from 'node:stream';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { urls } from '@zury/core';
import type { Loose } from '@zury/core';
import { byId } from '../../event';
import { HttpError } from '../../auth';
import { languageFor } from '../shell';
import { wikiLocalFor } from '../../eventLook';
import { orgEvent } from './event-org-config';
import { prisma } from '@zury/db';
import * as T from '../../lib/event-org/tracking';
import { csvCell } from '../../lib/event-org/rounds';

type Req = FastifyRequest<{ Params: { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const str = (v: unknown) => (typeof v === 'string' ? v : '');

async function seen(req: FastifyRequest<{ Params: { id: string }; Querystring: Loose }>) {
  const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' && req.query.scope ? req.query.scope : null);
  if (!c) throw new HttpError(404, 'Event Not Found');
  req.permissions = c.permissions;
  if (!c.settings.publicStatisticsEnabled && !c.permissions.has('viewStatistics')) throw new HttpError(403, "This event's statistics aren't public.");
  return c;
}

export default async function orgTrackingRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/tracking', async (req) => {
    const c = await seen(req);
    const read = T.upToNow({ contest: c.contest, settings: c.eventSettings, eventWikis: c.eventWikis }).catch(() => null);
    await Promise.race([read, new Promise((ok) => setTimeout(ok, 8000))]);
    const fresh = await prisma.contestSettings.findUnique({ where: { contestId: c.contest.id }, select: { trackedAt: true } }).catch(() => null);
    const [summary, local] = await Promise.all([T.summary(c.contest.id, { wiki: c.wikiScope ? c.wikiScope.wiki : null }), wikiLocalFor(languageFor(req))]);
    const manyWikis = !c.wikiScope && c.eventWikis.length > 1;
    return {
      summary: {
        ...summary,
        byWiki: summary.byWiki.map((w) => ({ ...w, wikiText: local(w.wiki) })),
        recent: summary.recent.map((r) => ({ id: r.id, pageTitle: r.pageTitle, isNew: r.isNew, username: r.username, wiki: r.wiki, wikiText: manyWikis ? local(r.wiki) : '', source: r.source, revId: r.revId, sizeDiff: r.sizeDiff, timestamp: r.timestamp })),
      },
      tracking: T.enabledFor(c.settings),
      trackedAt: fresh?.trackedAt || c.eventSettings.trackedAt || null,
      sources: T.SOURCES,
      manyWikis,
      canRefresh: c.permissions.has('manageEvent'),
      canDownload: c.permissions.has('manageEvent'),
      tz: c.effectiveContest.timezone,
    };
  });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/org/tracking/people', async (req) => {
    const c = await seen(req);
    const asked = str(req.query.wiki);
    const wiki = c.wikiScope ? c.wikiScope.wiki : asked && c.eventWikis.some((w: Loose) => w.wiki === asked) ? asked : null;
    return T.ranking(c.contest.id, { wiki, sort: str(req.query.sort), dir: str(req.query.dir), page: Number(req.query.page) || 1, q: str(req.query.q) });
  });

  app.post<{ Params: { id: string }; Body: Loose }>('/events/:id/tracking/refresh', { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await orgEvent(req as Req, reply as FastifyReply, 'manageEvent');
    const { added, errors } = await T.refresh({ contest: c.contest, settings: c.eventSettings, eventWikis: c.eventWikis });
    const found = say(added === 1 ? '{n} new contribution found.' : '{n} new contributions found.', { n: added });
    return errors.length
      ? { ok: true, warning: say(`${found.text} Some wikis could not be read: {errors}`, { n: added, errors: errors.join('; ') }) }
      : { ok: true, success: found };
  });

  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/tracking/contributions.csv', async (req, reply) => {
    const c = await orgEvent(req as Req, reply as FastifyReply, 'manageEvent');
    const head = ['time_utc', 'wiki', 'page', 'namespace', 'user', 'source', 'revision', 'diff', 'bytes', 'new_page', 'summary', 'counted', 'not_counted_why'];
    const hosts = new Map<string, string>();
    const host = (w: string) => { if (!hosts.has(w)) hosts.set(w, urls.dbnameToHost(w) || ''); return hosts.get(w) as string; };
    const rows = T.allContributions(c.contest.id, { wiki: c.wikiScope ? c.wikiScope.wiki : null });
    async function* lines() {
      yield '﻿' + head.join(',') + '\r\n';
      let chunk = '';
      for await (const r of rows) {
        const h = host(r.wiki);
        chunk += [r.timestamp, r.wiki, r.pageTitle, r.ns, r.username, r.source, r.revId ?? '', r.revId && h ? `https://${h}/w/index.php?diff=${r.revId}` : '', r.revId ? r.sizeDiff : '', r.isNew ? 'yes' : 'no', r.comment, r.excluded ? 'no' : 'yes', r.excludedWhy]
          .map(csvCell).join(',') + '\r\n';
        if (chunk.length > 64 * 1024) { yield chunk; chunk = ''; }
      }
      if (chunk) yield chunk;
    }
    const part = c.wikiScope ? `-${c.wikiScope.wiki}` : '';
    reply.headers({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="event-${c.contest.id}${part}-contributions.csv"`, 'Cache-Control': 'no-store' });
    return reply.send(Readable.from(lines()));
  });
}
