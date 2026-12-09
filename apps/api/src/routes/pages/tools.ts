// Tools and the public list of events. The calendar feed (/calendar/:token.ics) is homeSettings.ts's.
import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { eventProject, CONTEST_TYPES, wikiLocalFor } from '../../eventLook';
import { languageFor } from '../shell';
import { listPublic, evSync, organizerNames, STATUS_GROUPS, GROUP_TITLES, SORTS, PROJECTS, type Filters } from '../../lib/tools/events';
import { trackOf, trackHref, parseCode } from '../../lib/tools/tracking';
import { HttpError } from '../../auth';
import * as features from '../../features';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const str = (v: unknown, n: number) => (typeof v === 'string' ? v : '').slice(0, n);

export default async function (app: FastifyInstance) {
  // ---- The list of events. group: active, upcoming or completed (else all).
  app.get<{ Querystring: Loose }>('/tools/events', async (req) => {
    const q = req.query;
    const group = STATUS_GROUPS[q.group] ? String(q.group) : undefined;
    const filters: Filters = {
      group,
      type: CONTEST_TYPES[q.type] ? String(q.type) : '',
      wiki: str(q.wiki, 64),
      q: str(q.q, 1000).trim().slice(0, 100),
      sort: SORTS[q.sort] ? String(q.sort) : 'newest',
      project: PROJECTS[q.project] ? String(q.project) : '',
      organizer: str(q.organizer, 1000).trim().slice(0, 200),
      view: ['all', 'list'].includes(q.view) ? String(q.view) : 'series',
      src: ['umbrella', 'feather', 'fountain', 'track', 'zury'].includes(q.src) ? String(q.src) : '',
    };
    const page = Math.min(1e6, Math.max(1, Number.parseInt(String(q.page), 10) || 1));
    const all = await listPublic(filters, 1, 3000);
    const umb = (c: Loose) => (c.editionOf && c.editionOf.featherCode) || '';
    let result: Loose;
    let srcCounts: Record<string, number> | null = null;
    if (filters.view === 'series') {
      // Cards: a page holds 12 cards, one edition's (or series') events are one card, never split across pages.
      const rank = (c: Loose) => (STATUS_GROUPS.active.includes(c.status) || c.status === 'paused' ? 0 : STATUS_GROUPS.upcoming.includes(c.status) || c.status === 'draft' ? 1 : 2);
      const keyOf = (c: Loose) => {
        const sr = (c.editionOf && c.editionOf.series) || c.series;
        return !sr ? `one:${c.id}` : c.editionId ? `${rank(c)}:e${c.editionId}` : `${rank(c)}:s${sr.slug}`;
      };
      const units = new Map<string, { rank: number; items: Loose[] }>();
      for (const c of all.items) { const k = keyOf(c); if (!units.has(k)) units.set(k, { rank: rank(c), items: [] }); units.get(k)!.items.push(c); }
      const ordered = [...units.values()].sort((a, b) => a.rank - b.rank);
      const per = 12;
      const pages = Math.max(1, Math.ceil(ordered.length / per));
      const p = Math.min(page, pages);
      result = { ...all, items: ordered.slice((p - 1) * per, p * per).flatMap((u) => u.items), page: p, perPage: per, pages, total: all.total };
    } else {
      const kind = (c: Loose) => evSync({ ...c, _umb: umb(c) }).kind;
      srcCounts = { all: all.items.length };
      for (const c of all.items) { const k = kind(c); srcCounts[k] = (srcCounts[k] || 0) + 1; }
      const items = filters.src ? all.items.filter((c) => kind(c) === filters.src) : all.items;
      const per = filters.view === 'list' ? 30 : 12;
      const pages = Math.max(1, Math.ceil(items.length / per));
      const p = Math.min(page, pages);
      result = { ...all, items: items.slice((p - 1) * per, p * per), page: p, perPage: per, pages, total: items.length };
    }
    // Entries and accepted per event, for the cards' numbers and the series cards' totals.
    const entryCounts: Record<number, { entries: number; accepted: number }> = {};
    if (result.items.length) {
      const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: result.items.map((c: Loose) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = entryCounts[r.contestId] || (entryCounts[r.contestId] = { entries: 0, accepted: 0 }); c.entries += r._count._all; if (r.status === 'approved') c.accepted += r._count._all; }
    }
    const wikiLocal = await wikiLocalFor(languageFor(req));
    const wikiNames: Record<string, string> = {};
    const name = (w: unknown) => { if (typeof w === 'string' && w && !(w in wikiNames)) wikiNames[w] = wikiLocal(w); };
    all.wikis.forEach(name);
    result.items = result.items.map((c: Loose) => {
      c.wikis.forEach((w: Loose) => name(w.wiki));
      name(c.primaryWiki);
      const x = { ...c, _umb: umb(c) };
      return { ...x, proj: eventProject(c), sync: evSync(x) };
    });
    return {
      heading: (group && GROUP_TITLES[group]) || 'All events',
      filters, result, srcCounts, entryCounts, wikiNames,
      groups: Object.keys(GROUP_TITLES),
      projects: Object.entries(PROJECTS).map(([key, p]) => [key, p.label]),
      types: Object.entries(CONTEST_TYPES),
      organizerNames: await organizerNames(),
    };
  });

  // ---- The word count's old address: it is part of the tracking tool now. Answers where to go.
  const words = async (req: { query: unknown; body?: unknown }) => {
    const v: Loose = { ...(req.query as Loose), ...((req.body as Loose) || {}) };
    const ev = ['fountain', 'feather', 'dashboard'].includes(v.source) && v.link ? (v.source === 'dashboard' ? trackOf(v.link) : { kind: v.source, code: parseCode(v.source, v.link) }) : null;
    if (ev && ev.code) return { go: trackHref(ev) };
    const keep = ['source', 'wiki', 'category', 'user', 'from', 'to', 'views'].filter((k) => v[k]).map((k) => [k, String(v[k])]);
    return { go: '/tools/tracking' + (keep.length ? '?' + new URLSearchParams(keep).toString() : '') };
  };
  app.get<{ Querystring: Loose }>('/tools/words', async (req) => words(req));
  app.post<{ Querystring: Loose; Body: Loose }>('/tools/words', async (req) => words(req));

  // ---- The copy check's page: only its form (the check runs in the browser). Its wiki starts as one's home wiki.
  app.get('/tools/copy', async (req) => {
    if ((await features.all()).copyCheck === false) throw new HttpError(404, 'Page Not Found');
    const u = req.user ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { homeWiki: true } }) : null;
    return { wiki: (u && u.homeWiki) || 'bnwiki' };
  });
}
