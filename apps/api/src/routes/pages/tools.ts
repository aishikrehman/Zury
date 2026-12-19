import type { FastifyInstance } from 'fastify';
import { prisma } from '@zury/db';
import { eventProject, CONTEST_TYPES, wikiLocalFor } from '../../eventLook';
import { languageFor } from '../shell';
import { listPublic, PUBLIC_WHERE, evSync, organizerNames, STATUS_GROUPS, GROUP_TITLES, SORTS, PROJECTS, type Filters } from '../../lib/tools/events';
import { HttpError } from '../../auth';
import * as features from '../../features';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const str = (v: unknown, n: number) => (typeof v === 'string' ? v : '').slice(0, n);

export default async function (app: FastifyInstance) {
  app.get<{ Querystring: Loose }>('/tools/suggest', { config: { rateLimit: { max: 60, timeWindow: 60 * 1000 } } }, async (req) => {
    const q = str(req.query.q, 200).trim().slice(0, 80);
    if (q.length < 2) return { events: [] };
    const rows = await prisma.contest.findMany({
      where: { visibility: 'public', status: { not: 'draft' }, deletedAt: null, path: { not: null }, OR: [{ title: { contains: q } }, { path: { contains: q.toLowerCase().replace(/\s+/g, '-') } }] },
      select: { title: true, path: true, status: true, startDate: true, resultsPublishedAt: true },
      orderBy: { startDate: 'desc' }, take: 6,
    });
    return { events: rows.map((r) => ({ title: r.title, path: r.path, status: r.status, results: !!r.resultsPublishedAt })) };
  });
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
    const entryCounts: Record<number, { entries: number; accepted: number; people: number }> = {};
    const edPeople: Record<number, number> = {};
    if (result.items.length) {
      const rows = await prisma.submission.groupBy({ by: ['contestId', 'status'], where: { contestId: { in: result.items.map((c: Loose) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } });
      for (const r of rows) { const c = entryCounts[r.contestId] || (entryCounts[r.contestId] = { entries: 0, accepted: 0, people: 0 }); c.entries += r._count._all; if (r.status === 'approved') c.accepted += r._count._all; }
      const edOf = new Map<number, number>(result.items.filter((c: Loose) => c.editionId).map((c: Loose) => [c.id, c.editionId]));
      const seen = new Map<number, Set<number>>();
      for (const r of await prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: result.items.map((c: Loose) => c.id) }, status: { not: 'withdrawn' } } })) {
        (entryCounts[r.contestId] ||= { entries: 0, accepted: 0, people: 0 }).people += 1;
        const e = edOf.get(r.contestId); if (e) { if (!seen.has(e)) seen.set(e, new Set()); seen.get(e)!.add(r.participantId); }
      }
      for (const [e, s] of seen) edPeople[e] = s.size;
    }
    const siblings: Record<number, { id: number; primaryWiki: string; path: string | null; title: string }[]> = {};
    const edIds = filters.view === 'series' ? [...new Set(result.items.map((c: Loose) => c.editionId).filter(Boolean))] as number[] : [];
    if (edIds.length) {
      for (const s of await prisma.contest.findMany({ where: { ...PUBLIC_WHERE, editionId: { in: edIds } } as never, select: { id: true, primaryWiki: true, path: true, title: true, editionId: true } })) (siblings[s.editionId!] ||= []).push({ id: s.id, primaryWiki: s.primaryWiki, path: s.path, title: s.title });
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
      filters, result, srcCounts, entryCounts, wikiNames, siblings, edPeople,
      groups: Object.keys(GROUP_TITLES),
      projects: Object.entries(PROJECTS).map(([key, p]) => [key, p.label]),
      types: Object.entries(CONTEST_TYPES),
      organizerNames: await organizerNames(),
    };
  });


  app.get('/tools/copy', async (req) => {
    if ((await features.all()).copyCheck === false) throw new HttpError(404, 'Page Not Found');
    const u = req.user ? await prisma.user.findUnique({ where: { id: req.user.id }, select: { homeWiki: true } }) : null;
    return { wiki: (u && u.homeWiki) || '' };
  });
}
