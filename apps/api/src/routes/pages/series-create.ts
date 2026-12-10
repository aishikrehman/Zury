// Creating events:
// /create/event's form model and its post, and /create/import's choices.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { eventTypes } from '@zury/core';
import type { Loose } from '@zury/core';
import { requireAuth, forbidden } from '../../auth';
import * as C from '../../lib/series/create';
import * as D from '../../lib/series/draft';
import * as F from '../../lib/event-org/form';
import { orgEvent } from './event-org-config';
import * as I from '../../lib/series/imports';
import * as S from '../../lib/series/structure';
import * as approvals from '../../lib/event-org/approvals';
import { mayPlace } from '../../lib/event-org/events';

const SLUG = /^[a-z0-9-]{1,80}$/;
const say = (text: string) => ({ text });
const IMPORT_TYPES: Record<string, string> = { writing: 'Writing contest', editathon: 'Edit-a-thon' };

export default async function seriesCreateRoutes(app: FastifyInstance) {
  // /create/event?type=&project=&series=&edition=: the type cards (no type) or the form for one type.
  app.get<{ Querystring: Loose }>('/create-event', { preHandler: requireAuth }, async (req) => {
    if (!req.permissions.has('createEvent')) throw forbidden();
    const q = req.query || {};
    const series = typeof q.series === 'string' && SLUG.test(q.series) ? q.series : '';
    // A series may hold events of any type: the type cards are shown in a series too.
    const typeFixed = false;
    const type = eventTypes.EVENT_TYPES[q.type] ? String(q.type) : '';
    const form = C.newForm(type || 'writing');
    if (!type) form.type = '';
    // Wiktionary entries are short: no word or size minimum.
    if (q.project === 'wiktionary') { form.type_minWordCount = 0; form.type_minBytes = 0; }
    if (series) form.seriesSlug = series;
    if (typeof q.edition === 'string' && /^[a-z0-9-]{1,20}$/.test(q.edition)) form.edition = q.edition;
    const kinds = Object.keys(eventTypes.EVENT_TYPES);
    return { type, kinds, page: type ? await C.pageData(req, { type, form, project: String(q.project || ''), typeFixed }) : null };
  });

  // <event>/clone: the new-event form filled from an event — its settings, rules, dates and team (not oneself), in
  // the same series or edition. The title, address and wiki are left to fill in (each event has its own).
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/clone-form', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await orgEvent(req as never, reply, 'manageEvent');
    const form = F.toForm({ ...c.contest, series: c.edition ? null : c.series, editionOf: c.edition ? { ...c.edition, series: c.series } : null }, c.baseSettings || c.eventSettings || c.settings);
    Object.assign(form, { title: '', slug: '', primaryWiki: '', additionalWikis: '', language: '' });
    const team = await prisma.contestMembership.findMany({ where: { contestId: c.contest.id, status: 'active', role: { in: ['organizer', 'jury'] }, userId: { not: req.user!.id } }, select: { role: true, user: { select: { username: true } } } });
    form.organizers = team.filter((x) => x.role === 'organizer').map((x) => x.user.username);
    form.jury = team.filter((x) => x.role === 'jury').map((x) => x.user.username);
    return { type: c.contest.type, cloneOf: { title: c.contest.title, href: c.eventBase }, page: await C.pageData(req, { type: c.contest.type, form, project: String(req.query.project || ''), typeFixed: true }) };
  });

  app.post<{ Body: Loose }>('/events/create', { preHandler: requireAuth }, async (req) => {
    if (!req.permissions.has('createEvent')) throw forbidden();
    const r = await C.create(req as FastifyRequest, req.body || {});
    if (r.ok) await D.remove(req.user!.id);
    return r;
  });

  // The unfinished event (lib/series/draft.ts): what it is, saving it, dropping it, and its form drawn again.
  app.get('/create-event/draft', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    return { draft: D.summary(await D.load(req.user!.id)) };
  });
  app.put<{ Body: Loose }>('/create-event/draft', { preHandler: requireAuth }, async (req, reply) => {
    if (!req.permissions.has('createEvent')) throw forbidden();
    const problem = await D.save(req.user!.id, req.body || {});
    if (problem) { reply.code(400); return { ok: false, error: problem }; }
    return { ok: true };
  });
  app.delete('/create-event/draft', { preHandler: requireAuth }, async (req) => {
    await D.remove(req.user!.id);
    return { ok: true };
  });
  app.get('/create-event/draft/form', { preHandler: requireAuth }, async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!req.permissions.has('createEvent')) throw forbidden();
    const d = await D.load(req.user!.id);
    if (!d) return { draft: null };
    const kinds = Object.keys(eventTypes.EVENT_TYPES);
    return { draft: D.summary(d), step: d.step, type: d.type, kinds, page: await D.formPage(req as FastifyRequest, d) };
  });

  // /create/import: where an import can go (a new event on its own, or a series or one of its editions).
  app.get('/create-import', { preHandler: requireAuth }, async (req) => {
    // Private series and editions only for those who manage every event or have a role on them.
    const open = req.permissions.has('manageAnyEvent') ? {} : { OR: [{ visibility: { not: 'private' } }, { roles: { some: { userId: req.user!.id } } }] };
    const series = await prisma.eventSeries.findMany({
      where: { deletedAt: null, status: { not: 'archived' }, ...open },
      select: { slug: true, title: true, editionRecords: { where: { deletedAt: null, status: { not: 'archived' }, ...open }, select: { slug: true, title: true }, orderBy: { slug: 'desc' } } },
      orderBy: { title: 'asc' },
      take: 200,
    });
    return { types: IMPORT_TYPES, series: series.map((s) => ({ slug: s.slug, title: s.title, editions: s.editionRecords })) };
  });
  // An event copied from Fountain or Feather (a Feather umbrella brings all its contests into an edition), on its
  // own or into a series or an edition its maker runs; tracking only (no copy) goes on the series or edition.
  app.post<{ Body: Loose }>('/events/import', { preHandler: requireAuth }, async (req) => {
    const b = req.body || {};
    const value = String(b.code || '').trim();
    const type = IMPORT_TYPES[b.type] ? String(b.type) : 'writing';
    const source = b.source === 'feather' ? 'feather' : 'fountain';
    const kind = source === 'feather' && ['single', 'umbrella'].includes(b.kind) ? String(b.kind) : '';
    const trackOnly = kind !== 'umbrella' && b.mode !== 'import';
    const m = String(b.target || '').match(/^(s|e):([a-z0-9-]+)(?:\/([a-z0-9~-]+))?$/i);
    const where: I.Placement = m ? { slug: m[2], edition: m[1] === 'e' ? m[3] : null, title: '' } : null;
    const bad = (text: string) => ({ ok: false, errors: { code: text } });
    try {
      if (!trackOnly && !req.permissions.has('importEvents')) return bad('Only organizers with the import right can import; track it instead.');
      if (where && !(await mayPlace(req as never, where))) return bad('Only those who run the series can add to it.');
      if (where) {
        const sr = await prisma.eventSeries.findFirst({ where: { slug: where.slug, deletedAt: null } });
        if (!sr) return bad('Choose a series.');
        where.title = sr.title;
      }
      if (trackOnly) {
        if (!where) return bad('Choose a series.');
        const ed = where.edition ? await prisma.edition.findFirst({ where: { slug: where.edition, series: { slug: where.slug }, deletedAt: null } }) : null;
        const sr = await prisma.eventSeries.findFirst({ where: { slug: where.slug } });
        await S.addTracker({ level: ed ? 'edition' : 'series', levelId: ed ? ed.id : sr!.id, kind: source, code: value, category: '', actorId: req.user!.id });
        return { ok: true, success: say('Tracking; nothing is copied.'), to: ed ? `/series/${where.slug}/${where.edition}/statistics` : `/${where.slug}/statistics` };
      }
      const r = await I.importLink(req, { source, input: value, type, placement: where, kind });
      return {
        ok: true, success: { text: r.text, params: r.params }, ...(r.held && { warning: say(approvals.WAITS) }),
        to: r.umbrella && where ? `/series/${where.slug}/${where.edition}` : r.path || '/events',
      };
    } catch (err) {
      if (!I.isImportError(err) && !(err instanceof S.StructureError)) throw err;
      return bad((err as Error).message);
    }
  });
}
