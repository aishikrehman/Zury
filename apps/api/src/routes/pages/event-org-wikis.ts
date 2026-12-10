// The settings page's actions on an event's wikis and place.
// Each answers { ok, success|warning|danger } for the page's corner note; a move or copy answers with the
// event's new settings address to go to.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { permission, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';
import { HttpError } from '../../auth';
import { orgEvent, eventWide } from './event-org-config';
import * as events from '../../lib/event-org/events';
import * as wikis from '../../lib/event-org/wikis';
import * as structure from '../../lib/event-org/structure';
import * as fountain from '../../lib/event-org/fountain';
import * as feather from '../../lib/event-org/feather';
import * as approvals from '../../lib/event-org/approvals';
import { canApproveWiki } from '../../lib/admin/service';

type Req = FastifyRequest<{ Params: Loose & { id: string }; Querystring: Loose; Body: Loose }>;
const say = (text: string, params: Loose = {}) => ({ text, params });
const whoOf = (req: FastifyRequest): events.Who => ({ user: req.user as Loose | null, permissions: permission.globalPermissions(req.subject) });
const known = (err: unknown) => err instanceof wikis.EventWikiError || err instanceof structure.StructureError || err instanceof fountain.FountainError || err instanceof feather.FeatherError || err instanceof wikiApi.WikiApiError || err instanceof events.EventError;
const WIKI_ACTIONS = ['approve', 'pause', 'resume', 'remove'];

export default async function orgWikisRoutes(app: FastifyInstance) {
  // Anyone signed in may ask to bring their wiki into the event; its organizers approve.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/wikis/request', { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    const wiki = String((req.body || {}).wiki || '').trim();
    try {
      await wikis.checkWiki(wiki);
      await wikis.addWiki({ actorId: req.user!.id, contest: c.contest, wiki, status: 'pending', requestedById: req.user!.id });
    } catch (err) {
      if (!known(err)) throw err;
      return { ok: false, danger: say((err as Error).message) };
    }
    return { ok: true, success: say('Request to add {wiki} sent to the event organizers.', { wiki }) };
  });

  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/wikis', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent');
    const wiki = String((req.body || {}).wiki || '').trim();
    try {
      await wikis.checkWiki(wiki);
      const row = await wikis.addWiki({ actorId: req.user!.id, contest: c.contest, wiki });
      return { ok: true, success: say('{wiki} added as /{code}.', { wiki, code: row.code }) };
    } catch (err) {
      if (!known(err)) throw err;
      return { ok: false, danger: say((err as Error).message) };
    }
  });

  // Several wikis at once (wikis=a,b or wikis=a&wikis=b). With ?dry=1 nothing is kept: the codes each would get.
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/wikis/bulk', { config: { rateLimit: { max: 20, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent');
    const list = wikis.wikiList((req.body || {}).wikis);
    if (!list.length) return { ok: false, danger: say('Choose an existing wiki.') };
    const dry = req.query.dry === '1' || req.query.dry === 'true';
    const results = await wikis.addWikis({ actorId: req.user!.id, contest: c.contest, wikis: list, dry });
    const added = results.filter((r) => r.ok).length;
    if (dry) return { ok: true, dry: true, results };
    const failed = results.length - added;
    return {
      ok: added > 0,
      results,
      ...(added && { success: say(added === 1 ? '1 wiki added.' : '{n} wikis added.', { n: added }) }),
      ...(failed && { danger: say('Not added: {list}', { list: results.filter((r) => !r.ok).map((r) => r.wiki).join(', ') }) }),
    };
  });

  // What removing a wiki would touch (entries by status, participants, its organizers and reviewers); changes nothing.
  app.get<{ Params: { id: string; wikiId: string }; Querystring: Loose }>('/events/:id/wikis/:wikiId/impact', async (req, reply) => {
    const { wikiId } = req.params;
    if (!/^\d{1,9}$/.test(wikiId)) throw new HttpError(404, 'Not Found');
    const c = await orgEvent(req as unknown as Req, reply);
    eventWide(c, 'deleteAnything');
    try {
      return { ok: true, ...(await wikis.removalImpact({ contest: c.contest, wikiId: Number(wikiId) })) };
    } catch (err) {
      if (!known(err)) throw err;
      return { ok: false, danger: say((err as Error).message) };
    }
  });

  // Approve a request, pause, resume (organizers), remove (those who may delete).
  app.post<{ Params: { id: string; wikiId: string; action: string }; Querystring: Loose; Body: Loose }>('/events/:id/wikis/:wikiId/:action', async (req, reply) => {
    const { wikiId, action } = req.params;
    if (!/^\d{1,9}$/.test(wikiId) || !WIKI_ACTIONS.includes(action)) throw new HttpError(404, 'Not Found');
    const c = await orgEvent(req as unknown as Req, reply);
    eventWide(c, action === 'remove' ? 'deleteAnything' : 'manageEvent');
    try {
      await wikis.changeWiki({ actorId: req.user!.id, contest: c.contest, wikiId: Number(wikiId), action });
    } catch (err) {
      if (!known(err)) throw err;
      return { ok: false, danger: say((err as Error).message) };
    }
    return { ok: true, success: say('Wiki updated.') };
  });

  // Move the event to another series or edition (or out of one), or copy it there as a draft.
  app.post<{ Params: { id: string; action: string }; Querystring: Loose; Body: Loose }>('/events/:id/structure/:action', async (req, reply) => {
    const { action } = req.params;
    if (!['move', 'copy'].includes(action)) throw new HttpError(404, 'Not Found');
    const c = await orgEvent(req as unknown as Req, reply, 'manageEvent');
    eventWide(c, 'manageEvent');
    const b = req.body || {};
    const who = whoOf(req);
    try {
      const raw = String(b.target || 'none');
      const target = structure.targetOf(raw);
      if (!target) throw new structure.StructureError('Choose a series or edition you run.');
      if (raw !== 'none' && raw !== '' && !(await events.placesFor(who)).some((p) => p.value === raw)) throw new structure.StructureError('Choose a series or edition you run.');
      const slug = String(b.slug || '').trim().toLowerCase();
      if (action === 'move') {
        const ct = c.contest;
        const edition = ct.editionId ? await prisma.edition.findUnique({ where: { id: ct.editionId } }) : null;
        const parentRun = edition ? await events.canRunEdition(who, edition) : ct.seriesId ? await events.canRunSeries(who, ct.seriesId) : true;
        if (!parentRun) throw new structure.StructureError('Only those who run its series or edition can take the event out of it.');
        const moved = await structure.moveEvent({ actorId: req.user!.id, contest: ct, target, slug });
        return { ok: true, success: say('Moved. The event is now at {path}; the old address no longer works.', { path: moved.path }), redirect: `${moved.path}/config` };
      }
      const copy = await structure.copyEvent({ actorId: req.user!.id, contest: c.contest, target, slug });
      const held = await approvals.hold(copy.id, (w) => canApproveWiki(req, w));
      return { ok: true, success: say('Copied as a draft at {path}. Check its dates and settings, then publish it.', { path: copy.path }), ...(held && { warning: say(approvals.WAITS) }), redirect: `${copy.path}/config` };
    } catch (err) {
      if (!known(err)) throw err;
      return { ok: false, danger: say((err as Error).message) };
    }
  });

  // A wiki of the event follows a Fountain editathon or a Feather contest: tracked only (numbers, nothing
  // copied), or imported (mode=import: its entries and reviews come in now and every hour).
  for (const kind of ['fountain', 'feather'] as const) {
    app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>(`/events/:id/${kind}`, { config: { rateLimit: { max: 10, timeWindow: 60 * 1000 } } }, async (req, reply) => {
      const c = await orgEvent(req as Req, reply);
      eventWide(c, 'manageEvent');
      const b = req.body || {};
      const name = kind === 'feather' ? 'Feather' : 'Fountain';
      const args = { actorId: req.user!.id, contestId: c.contest.id as number, input: b.code, trackOnly: b.mode !== 'import' };
      try {
        const { result: r } = kind === 'fountain' ? await fountain.link(args) : await feather.link(args);
        return { ok: true, success: r ? say(`${name}: {added} new, {updated} updated.`, { added: r.added, updated: r.updated }) : say(`Following on ${name} for its numbers only; nothing is copied.`) };
      } catch (err) {
        if (!known(err)) throw err;
        return { ok: false, danger: say((err as Error).message) };
      }
    });
  }

  // Every wiki of the event stops following Fountain at once (entries stay).
  app.post<{ Params: { id: string }; Querystring: Loose; Body: Loose }>('/events/:id/fountain/unlink-all', async (req, reply) => {
    const c = await orgEvent(req as Req, reply);
    eventWide(c, 'manageEvent');
    await fountain.unlinkAll({ actorId: req.user!.id, contestId: c.contest.id });
    return { ok: true, success: say('No longer following Fountain. Imported entries stay.') };
  });
}

