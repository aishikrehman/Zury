// The tracking tool. Redirects become { go } answers
// the page follows in place; flash messages become { ok: false, danger }.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { HttpError, requireAuth } from '../../auth';
import { urls } from '@zury/core';
import { eventProject, wikiLocalFor } from '../../eventLook';
import { languageFor } from '../shell';
import {
  TRACK_KIND, trackHref, trackOf, parseCode, dashboardInfo, withNumbers, fetchEditathon, wikiOf, decision, fetchContest, fetchArticles, campaign, ReadError,
} from '../../lib/tools/tracking';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const say = (text: string) => ({ text, params: {} });
const notFound = () => new HttpError(404, 'Page Not Found');

export default async function (app: FastifyInstance) {
  // Everything followed on Fountain, Feather, the Dashboard or CampWiz: series, editions, events, and on its own.
  app.get('/tools/tracking', async () => {
    const rows = await prisma.tracker.findMany({ orderBy: { id: 'desc' } });
    const ids = (lvl: string) => [...new Set(rows.filter((r) => r.level === lvl).map((r) => r.levelId))];
    const [series, editions, events] = await Promise.all([
      prisma.eventSeries.findMany({ where: { id: { in: ids('series') }, deletedAt: null, visibility: { not: 'private' } }, select: { id: true, slug: true, title: true, status: true, _count: { select: { editions: true, editionRecords: true } } } }) as Promise<Loose[]>,
      prisma.edition.findMany({ where: { id: { in: ids('edition') }, deletedAt: null, visibility: { not: 'private' } }, select: { id: true, slug: true, title: true, status: true, series: { select: { slug: true, title: true } } } }) as Promise<Loose[]>,
      prisma.contest.findMany({ where: { id: { in: ids('event') }, deletedAt: null, visibility: 'public' }, select: { id: true, title: true, path: true, status: true, logoUrl: true } }) as Promise<Loose[]>,
    ]);
    const of = (lvl: string, id: number) => rows.filter((r) => r.level === lvl && r.levelId === id).map((r) => ({ kind: r.kind }));
    const lone = rows.filter((r) => r.level === 'none');
    const items = [
      ...lone.map((t) => ({ kind: 'none', title: t.category || t.code.replace(/^https?:\/\/[^/]+\//, ''), href: trackHref(t), trackers: [{ kind: t.kind }] })),
      ...series.map((s) => ({ kind: 'series', title: s.title, href: '/' + s.slug + '/statistics', onlyTracking: !s._count.editions && !s._count.editionRecords, trackers: of('series', s.id) })),
      ...editions.map((e) => ({ kind: 'edition', title: e.title || e.slug, sub: e.series.title, href: `/series/${e.series.slug}/${e.slug}/statistics`, trackers: of('edition', e.id) })),
      ...events.map((c) => ({ kind: 'event', title: c.title, href: (c.path || '/contest/' + c.id) + '/statistics', logo: c.logoUrl, trackers: of('event', c.id) })),
    ];
    return { items };
  });

  // The form's "Open" for an event elsewhere (source: fountain, feather or dashboard; trackingAdd), or a pasted link
  // (no source; trackingOpen): where its page is. Nothing is saved.
  app.get<{ Querystring: Loose }>('/tools/tracking/go', async (req) => {
    const link = String(req.query.link || '').trim();
    if (!req.query.source) {
      const t = trackOf(link);
      return t ? { ok: true, go: trackHref(t) } : { ok: false, danger: say('Give a Fountain, Feather or Dashboard link.') };
    }
    const source = ['fountain', 'feather', 'dashboard'].includes(req.query.source) ? String(req.query.source) : 'fountain';
    if (!link) return { ok: false, danger: say('Give the link or code.') };
    let found: { kind: string; code: string } | null = null;
    if (source === 'dashboard') found = trackOf(link);
    else { const code = parseCode(source, link); found = code ? { kind: source, code } : null; }
    if (!found || found.kind !== source) return { ok: false, danger: say('That link is not from the site chosen.') };
    return { ok: true, go: trackHref(found) };
  });

  // One tracker on its own: by number, a Fountain or Feather editathon by its code, a Dashboard course.
  app.get<{ Querystring: Loose }>('/tools/tracking/one', async (req) => {
    const q = req.query;
    const mineOf = (t: Loose) => Boolean(t.id && req.user && (t.createdById === req.user.id || req.permissions.has('manageEvent')));
    // The header's look: the project's colour and logo, and the wiki's name in the reader's language.
    const look = async (t: Loose, trackers: Loose[]) => {
      const d = (trackers[0] && trackers[0].data) || {};
      const proj = t.kind === 'campwiz' ? { color: '#339966', logo: 'https://upload.wikimedia.org/wikipedia/commons/4/4a/Commons-logo.svg' } : eventProject({ wikis: d.wiki ? [{ wiki: d.wiki }] : [], primaryWiki: d.wiki || 'bnwiki' });
      return { tracker: t, trackers, mine: mineOf(t), proj, wikiName: d.wiki ? (await wikiLocalFor(languageFor(req)))(d.wiki) : '' };
    };
    let t: Loose | null;
    if (q.school && q.course) {
      const code = String(q.school) + '/' + String(q.course);
      const data = await dashboardInfo(code);
      if (!data) throw notFound();
      t = (await prisma.tracker.findFirst({ where: { kind: 'dashboard', code, level: 'none' } })) || { id: null, kind: 'dashboard', code, category: '', level: 'none', levelId: 0, createdById: null };
      return look(t, [{ ...t, data }]);
    }
    if (q.kind) {
      const kind = TRACK_KIND[q.kind];
      if (!kind) throw notFound();
      const code = parseCode(kind, q.code);
      if (!code) throw notFound();
      if (q.kind !== kind || code !== q.code) return { go: trackHref({ kind, code }) };
      t = (await prisma.tracker.findFirst({ where: { kind, code, level: 'none' } })) || { id: null, kind, code, category: '', level: 'none', levelId: 0, createdById: null };
    } else {
      if (!/^\d{1,9}$/.test(String(q.id))) throw notFound();
      t = await prisma.tracker.findUnique({ where: { id: Number(q.id) } });
      if (!t) throw notFound();
      if (['fountain', 'feather'].includes(t.kind)) return { go: trackHref(t) };
    }
    // A Fountain or Feather page reads its own numbers in the browser; its header needs the name and dates.
    const trackers = await withNumbers([t]);
    return look(t, trackers);
  });

  // A tracked editathon's article list, only passed along (Fountain and Feather can't be read from the browser).
  app.get<{ Params: { kind: string; code: string } }>('/tools/tracking/:kind/:code/articles', { config: { rateLimit: { max: 30, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const kind = TRACK_KIND[req.params.kind];
    if (!kind) throw notFound();
    const code = parseCode(kind, req.params.code);
    if (!code) throw notFound();
    const host = (wiki: string) => urls.dbnameToHost(wiki);
    reply.header('Cache-Control', 'no-store');
    try {
      if (kind === 'fountain') {
        const e = await fetchEditathon(code);
        const wiki = wikiOf(e);
        return { wiki, host: host(wiki), pages: (e.articles || []).map((a: Loose) => ({ title: a.name, user: a.user, added: a.dateAdded, status: decision(a, e.marks || {}).status })) };
      }
      const [c, list] = await Promise.all([fetchContest(code), fetchArticles(code)]);
      const st: Record<string, string> = { accepted: 'approved', rejected: 'rejected' };
      return { wiki: c.wiki_dbname, host: host(c.wiki_dbname), pages: list.filter((a) => a.title).map((a) => ({ title: a.title, user: a.submitter_username, added: a.submitted_at, status: st[a.status] || 'pending' })) };
    } catch (err) {
      reply.code(502);
      return { error: err instanceof ReadError ? err.message : 'Could not read it.' };
    }
  });

  // A CampWiz campaign's name and dates, only passed along.
  app.get<{ Params: { id: string } }>('/tools/tracking/campwiz/:id/info', async (req, reply) => {
    const c = await campaign(String(req.params.id).slice(0, 40)).catch(() => null);
    reply.header('Cache-Control', 'private, max-age=1800');
    return c || {};
  });

  // Stop tracking (whoever added it, or someone who manages events).
  app.post<{ Params: { id: string } }>('/tools/tracking/:id/remove', async (req, reply) => {
    await requireAuth(req, reply);
    if (!/^\d{1,9}$/.test(req.params.id)) throw notFound();
    const t = await prisma.tracker.findUnique({ where: { id: Number(req.params.id) } });
    if (t && req.user && (t.createdById === req.user.id || req.permissions.has('manageEvent'))) await prisma.tracker.delete({ where: { id: t.id } });
    return { ok: true, success: say('Stopped tracking.'), go: '/tools/tracking' };
  });
}
