// An event's end report (agent 3): GET /report and POST /report/wiki, answered with JSON. Here under /api/events/:id/report and /api/events/:id/report/wiki.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { audit } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import { env } from '../../config';
import { userApi } from '../../oauth';
import { helpersFor } from '../review';
import { eventFor, notFound, wikiNames, type PReq, type Loose } from '../../lib/event-public/common';
import { canSeeReport, gather, wikitext } from '../../lib/event-public/report';

const siteOf = (req: FastifyRequest) => {
  if (env.siteUrl) return env.siteUrl.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
  return `${proto}://${host}`;
};
const say = (text: string, params: Loose = {}) => ({ text, params });

export default async function eventReportRoutes(app: FastifyInstance) {
  app.get('/events/:id/report', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await eventFor(req as PReq);
    if (!canSeeReport(c)) throw notFound('Not Found');
    const r = await gather(c);
    const wl = await wikiNames(req);
    const { t } = helpersFor(req);
    return {
      r: { ...r, wikis: r.wikis.map((w) => ({ ...w, name: wl(w.wiki) })), pictures: r.pictures.map((p) => ({ ...p, wikiName: wl(p.wiki) })) },
      primaryWikiName: r.c.primaryWiki ? wl(r.c.primaryWiki) : '',
      wiki: wikitext(r, { t, site: siteOf(req), base: c.base }),
      canPost: c.permissions.has('manageEvent'),
      hasToken: !!req.session.wikimediaToken,
    };
  });

  // An organizer puts the report on a wiki page they choose (with their own login).
  app.post('/events/:id/report/wiki', async (req, reply) => {
    const c = await eventFor(req as PReq);
    await requireAuth(req, reply);
    if (!canSeeReport(c)) throw notFound('Not Found');
    if (!c.permissions.has('manageEvent')) throw forbidden();
    const body = (req.body || {}) as Loose;
    const title = String(body.page || '').trim().slice(0, 250);
    if (!title || /[#<>[\]{}|]/.test(title)) return { ok: false, danger: say('Write a page title.') };
    const token = req.session.wikimediaToken;
    if (!token) return { ok: false, danger: say('Log in with your Wikimedia account to send messages.') };
    const wiki = c.wikiScope ? c.wikiScope.wiki : c.contest.primaryWiki;
    const { t } = helpersFor(req);
    const text = wikitext(await gather(c), { t, site: siteOf(req), base: c.base });
    try {
      const tok: Loose = await userApi(wiki, token as never, { action: 'query', meta: 'tokens', type: 'csrf' });
      const csrf = tok && tok.query && tok.query.tokens && tok.query.tokens.csrftoken;
      const out: Loose = await userApi(wiki, token as never, { action: 'edit', title, text, summary: `${c.contest.title}: ${t('Report')} (Zury)`, token: csrf }, { post: true });
      if (!out || !out.edit || out.edit.result !== 'Success') return { ok: false, danger: say((out && out.error && out.error.info) || 'Edit failed') };
    } catch (err) {
      return { ok: false, danger: say((err as Error).message || 'Edit failed') };
    }
    await audit.record({ actorId: (req.user as Loose).id, contestId: c.contest.id, action: 'report.posted', entityType: 'Contest', entityId: c.contest.id, details: { wiki, title } });
    return { ok: true, success: say('Report posted on the wiki.'), posted: `${wiki}:${title}` };
  });
}
