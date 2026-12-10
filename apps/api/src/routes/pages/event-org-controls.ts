// The Manage window's and the header's actions on an event (status, results, delete, assignment on or
// off, Feather and Fountain) and its downloads (calendar.ics, the Data export menu). They answer { ok, success|danger } and the
// page reloads in place (components/event/orgPost.ts).
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { chat, eventTypes, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import { i18n } from '@zury/shared';
import { byId } from '../../event';
import { HttpError } from '../../auth';
import { env } from '../../config';
import { languageFor, dictionary } from '../shell';
import { orgEvent, eventWide } from './event-org-config';
import * as events from '../../lib/event-org/events';
import * as controls from '../../lib/event-org/controls';
import * as resultsCopy from '../../lib/event-public/resultsCopy';
import * as fountain from '../../lib/event-org/fountain';
import * as feather from '../../lib/event-org/feather';
import { EventWikiError } from '../../lib/event-org/wikis';

type Req = FastifyRequest<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const tr = (req: FastifyRequest) => { const code = languageFor(req); return i18n.translator(code, dictionary(code)); };
const siteOf = (req: FastifyRequest) => {
  if (env.siteUrl) return env.siteUrl.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
  return `${proto}://${host}`;
};

export default async function orgControlsRoutes(app: FastifyInstance) {
  // Publish, back to draft, pause, resume, archive, cancel, reopen.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/status', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent');
    const b = req.body || {};
    try {
      await events.changeStatus({ actorId: req.user!.id, contest: c.contest, settings: c.settings, action: String(b.action || ''), status: b.status });
    } catch (err) {
      if (!(err instanceof events.EventError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
    if (b.action === 'archive') {
      // Results become final: published if they weren't, and the event's chats go.
      if (!c.contest.resultsPublishedAt) {
        const out = await controls.setResultsPublished({ actorId: req.user!.id, contest: c.contest, published: true }).then(() => true, () => false);
        // What is published now is kept as it is (lib/event-public/resultsCopy.ts).
        if (out) await resultsCopy.save({ subject: req.subject, contestId: c.contest.id, actorId: req.user!.id }).catch(() => null);
      }
      await chat.pruneArchived().catch(() => null);
    }
    return { ok: true, success: say('Event status updated.') };
  });

  // Results out or hidden again.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/results/publish', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'publishResults');
    const published = String((req.body || {}).published) === '1';
    await controls.setResultsPublished({ actorId: req.user!.id, contest: c.contest, published });
    // Published (again): what the results page shows now is kept as the copy the public sees. Hiding keeps the copies.
    if (published) {
      const kept = await resultsCopy.save({ subject: req.subject, contestId: c.contest.id, actorId: req.user!.id }).then(() => true, (err) => { req.log.error({ err }, 'results copy not saved'); return false; });
      if (!kept) return { ok: true, success: say('Results published.'), warning: say('No copy of the results could be kept: the public sees them live.') };
    }
    return { ok: true, success: say(published ? 'Results published.' : 'Results hidden again.') };
  });

  // Reviews after the results are out: reopened for the jury, or locked again.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/reviews/lock', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent', 'publishResults');
    if (!c.contest.resultsPublishedAt) return { ok: false, warning: say('Reviews lock only once the results are published.') };
    const open = String((req.body || {}).open) === '1';
    await controls.setReviewsOpen({ actorId: req.user!.id, contest: c.contest, open });
    return { ok: true, success: say(open ? 'Reviews reopened.' : 'Reviews locked.') };
  });

  // Deleting the event: its address typed to confirm.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/delete', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'deleteAnything');
    try {
      await events.softDelete({ actorId: req.user!.id, contest: c.contest, confirmation: String((req.body || {}).confirmation || '').trim() });
    } catch (err) {
      if (!(err instanceof events.EventError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
    return { ok: true, success: say('“{title}” was deleted.', { title: c.contest.title }), redirect: '/dashboard' };
  });

  // Assignment on or off, from the header's menu or the assignments page.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/assignments/mode', async (req, reply) => {
    const c = await orgEvent(req as Req, reply, 'assignJury', 'manageAssignments');
    if (eventTypes.EVENT_TYPES[c.contest.type]?.entries === false) throw new HttpError(404, 'Not Found');
    if (c.wikiScope) return { ok: false, danger: say('Only the whole event’s organizers can change this.') };
    try {
      const r = await controls.setAssignment({ actorId: req.user!.id, contest: c.contest, mode: String((req.body || {}).mode || '') });
      const t = tr(req);
      const text = r.mode === 'open'
        ? t('Assignment is off: any reviewer can review any entry.') + (r.cancelled ? ' ' + t('{n} assignments were cancelled.', { n: r.cancelled }) : '')
        : t('Assignment is on: each reviewer now sees only their own entries.');
      return { ok: true, success: say(text) };
    } catch (err) {
      if (!(err instanceof controls.ControlError)) throw err;
      return { ok: false, danger: say(err.message) };
    }
  });

  // Feather and Fountain, per wiki of the event.
  for (const kind of ['fountain', 'feather']) for (const what of ['sync', 'import', 'auto', 'unlink']) app.post<{ Params: { id: string; wikiId: string }; Querystring: Loose; Body: Loose }>(`/events/:id/${kind}/:wikiId/${what}`, { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    if (!/^\d{1,9}$/.test(req.params.wikiId)) throw new HttpError(404, 'Not Found');
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent');
    const k = kind as 'fountain' | 'feather';
    const wikiId = Number(req.params.wikiId);
    const name = k === 'feather' ? 'Feather' : 'Fountain';
    if (what === 'auto') {
      const on = (req.body || {}).auto === 'on';
      await controls.setAuto({ contest: c.contest, wikiId, kind: k, on });
      return { ok: true, success: say(on ? `${name} will be followed every hour.` : `${name} is updated only when you ask.`) };
    }
    if (what === 'unlink') {
      await controls.unlink({ actorId: req.user!.id, contest: c.contest, wikiId, kind: k });
      return { ok: true, success: say(`No longer following ${name}. Imported entries stay.`) };
    }
    // Update now, or (a wiki that only tracked) start copying its entries: the articles, decisions and
    // reviews come in now. A big editathon takes a while; /api/fountain-progress tells how far it is.
    const actorId = req.user!.id;
    const contestId = c.contest.id as number;
    try {
      let r: { added: number; updated: number } | null;
      if (what === 'import') r = k === 'fountain' ? await fountain.importTracked({ actorId, contestId, wikiId }) : await feather.importTracked({ actorId, contestId, wikiId });
      else {
        const row = await prisma.contestWiki.findFirst({ where: { id: wikiId, contestId, ...(k === 'fountain' ? { fountainCode: { not: '' } } : { featherCode: { not: '' } }) } });
        if (!row) return { ok: false, danger: say(k === 'fountain' ? 'This wiki does not follow a Fountain editathon.' : 'This wiki does not follow a Feather contest.') };
        r = k === 'fountain' ? await fountain.sync(row, { actorId }) : await feather.sync(row, { actorId });
      }
      return { ok: true, success: r ? say(`${name}: {added} new, {updated} updated.`, { added: r.added, updated: r.updated }) : say(`Following on ${name} for its numbers only; nothing is copied.`) };
    } catch (err) {
      if (err instanceof fountain.FountainError || err instanceof feather.FeatherError || err instanceof EventWikiError || err instanceof wikiApi.WikiApiError) return { ok: false, danger: say(err.message) };
      throw err;
    }
  });

  // The event's dates for one's calendar app (a file to open or save).
  app.get<{ Params: { id: string } }>('/events/:id/calendar.ics', async (req, reply) => {
    const c = await byId(req.subject, Number(req.params.id), null);
    if (!c) return reply.code(404).type('text/plain').send('Not found');
    const name = (String(c.contest.path || c.contest.slug || 'event').replace(/^\//, '').replace(/\//g, '-') || 'event').replace(/[^\w.-]/g, '_');
    reply.headers({ 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.ics"`, 'X-Robots-Tag': 'noindex', 'Cache-Control': 'no-store' });
    return reply.send(controls.eventFile(c.contest, { site: siteOf(req), t: tr(req) as (s: string) => string }));
  });

  // The Data export menu on the settings page: entries, results, people, reviews or the summary report.
  app.get<{ Params: { id: string; file: string }; Querystring: Loose }>('/events/:id/export/:file', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const m = /^([a-z]+)\.([a-z]+)$/.exec(req.params.file);
    if (!m || !controls.DATASETS[m[1]] || !controls.FORMATS[m[2]]) throw new HttpError(404, 'Not Found');
    const [, dataset, format] = m;
    const c = await orgEvent(req as unknown as Req, reply as FastifyReply, 'manageEvent', 'exportData');
    const wiki = c.wikiScope ? (c.wikiScope as Loose).wiki : null;
    const title = `${c.contest.title} — ${controls.DATASETS[dataset]}`;
    const settings = c.eventSettings;
    const file = dataset === 'summary'
      ? await controls.summary(c.contest, settings, format, { wiki, t: tr(req) as (s: string) => string })
      : controls.render(await controls.table(c.contest, settings, dataset, { wiki }), format, title);
    const name = controls.fileName(`${c.contest.slug}${c.wikiScope ? '-' + (c.wikiScope as Loose).code : ''}-${dataset}.${file.ext}`);
    reply.headers({ 'Content-Type': file.type, 'Content-Disposition': `attachment; filename="${name}"`, 'Cache-Control': 'no-store' });
    return reply.send(file.body);
  });

}
