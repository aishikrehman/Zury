// The public list of events (/events, /events/active|upcoming|completed), paged by series cards and by source,
// with the organizers' names the filter needs.
import { prisma } from '@zury/db';
import { organizers } from '@zury/core';
import { PROJECTS, CONTEST_TYPES } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const STATUS_GROUPS: Record<string, string[]> = {
  active: ['active', 'submission_closed', 'under_review'],
  upcoming: ['published', 'upcoming'],
  completed: ['completed', 'archived'],
};
export const GROUP_TITLES: Record<string, string> = { active: 'Active events', upcoming: 'Upcoming events', completed: 'Completed events' };

const PUBLIC_WHERE = { visibility: 'public', status: { not: 'draft' }, deletedAt: null };
export const SORTS: Record<string, Loose[]> = {
  newest: [{ startDate: 'desc' }, { id: 'desc' }],
  soonest: [{ startDate: 'asc' }, { id: 'asc' }],
  title: [{ title: 'asc' }],
};

const SERIES_SELECT = { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } };
export const CARD_SELECT = {
  id: true, slug: true, title: true, type: true, status: true, visibility: true, primaryWiki: true, language: true, timezone: true,
  startDate: true, endDate: true, submissionDeadline: true, reviewDeadline: true, appealDeadline: true, path: true, logoUrl: true,
  description: true, organizingCommunity: true, seriesId: true, editionId: true,
  series: SERIES_SELECT,
  editionOf: { select: { featherCode: true, title: true, slug: true, logoUrl: true, bannerUrl: true, description: true, organizingCommunity: true, series: SERIES_SELECT } },
  wikis: { where: { status: { not: 'pending' } }, select: { wiki: true, code: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true, featherCode: true, featherAuto: true, featherTrackOnly: true }, orderBy: { code: 'asc' } },
  _count: { select: { memberships: { where: { role: 'participant', status: 'active' } } } },
} as const;

const SPECIAL = ['commonswiki', 'wikidatawiki', 'metawiki', 'specieswiki', 'mediawikiwiki', 'incubatorwiki', 'wikifunctionswiki', 'sourceswiki', 'outreachwiki', 'foundationwiki'];
function projectWhere(project: string): Loose {
  if (project === 'commons') return { wikis: { some: { wiki: 'commonswiki' } } };
  if (project === 'wikidata') return { wikis: { some: { wiki: 'wikidatawiki' } } };
  if (project === 'wikipedia') return { wikis: { some: { wiki: { endsWith: 'wiki', notIn: SPECIAL } } } };
  if (project === 'wikimedia') return { wikis: { some: { wiki: { in: SPECIAL.filter((w) => !['commonswiki', 'wikidatawiki'].includes(w)) } } } };
  return { wikis: { some: { wiki: { endsWith: project } } } };
}

export interface Filters { group?: string; type: string; wiki: string; q: string; sort: string; project: string; organizer: string; view: string; src: string }

export async function listPublic(f: Filters, page = 1, perPage = 12) {
  const where: Loose = { ...PUBLIC_WHERE };
  if (f.group && STATUS_GROUPS[f.group]) where.status = { in: STATUS_GROUPS[f.group] };
  if (CONTEST_TYPES[f.type]) where.type = f.type;
  if (f.wiki) where.wikis = { some: { wiki: f.wiki, status: { not: 'pending' } } };
  else if (f.project) Object.assign(where, projectWhere(f.project));
  if (f.q) where.OR = [{ title: { contains: f.q } }, { organizingCommunity: { contains: f.q } }];
  // Named by the event (any role), by its exact name: "WMB" doesn't also bring "WMBD Youth".
  if (f.organizer) {
    const want = f.organizer.trim().toLowerCase();
    const near = await prisma.contest.findMany({ where: { ...where, organizingCommunity: { contains: f.organizer } }, select: { id: true, organizingCommunity: true }, take: 5000 });
    where.id = { in: near.filter((c) => organizers.namesOf(c.organizingCommunity).some((n) => n.toLowerCase() === want)).map((c) => c.id) };
  }
  const [items, total, wikis] = await Promise.all([
    prisma.contest.findMany({ where, orderBy: (SORTS[f.sort] || SORTS.newest) as never, select: CARD_SELECT as never, skip: (page - 1) * perPage, take: perPage }),
    prisma.contest.count({ where }),
    prisma.contestWiki.findMany({ where: { status: { not: 'pending' }, contest: PUBLIC_WHERE }, distinct: ['wiki'], select: { wiki: true }, orderBy: { wiki: 'asc' } }),
  ]);
  return { items: items as Loose[], total, page, perPage, pages: Math.max(1, Math.ceil(total / perPage)), wikis: wikis.map((w) => w.wiki) };
}

// How an event is tied to Feather or Fountain: brought by an umbrella, synced, only tracked, or made in Zury.
export function evSync(c: Loose): { kind: string; site: string; on: boolean } {
  const ws: Loose[] = c.wikis || [];
  for (const site of ['feather', 'fountain']) {
    const w = ws.find((x) => x[site + 'Code']);
    if (!w) continue;
    const kind = w[site + 'TrackOnly'] ? 'track' : site === 'feather' && c._umb ? 'umbrella' : site;
    return { kind, site, on: !!(w[site + 'Auto'] || w[site + 'TrackOnly']) };
  }
  return { kind: 'zury', site: '', on: false };
}

// The organizers' names for the filter, in order (most events first, then by name).
const PUBLIC_ORG = { deletedAt: null, visibility: 'public', approval: 'approved', status: { not: 'draft' } };
const NAMED = [{ organizingCommunity: { not: '' } }, { editionOf: { organizingCommunity: { not: '' } } }, { editionOf: { series: { organizingCommunity: { not: '' } } } }, { series: { organizingCommunity: { not: '' } } }];
const levelText = (r: Loose) => [r.organizingCommunity, r.editionOf && r.editionOf.organizingCommunity, r.editionOf && r.editionOf.series && r.editionOf.series.organizingCommunity, r.series && r.series.organizingCommunity].filter(Boolean).join('\n');
let orgMemo: { at: number; names: string[] } | null = null;
export async function organizerNames(): Promise<string[]> {
  if (orgMemo && orgMemo.at > Date.now() - 60000) return orgMemo.names;
  const lw = { deletedAt: null, approval: 'approved', visibility: { not: 'private' }, status: { not: 'draft' }, organizingCommunity: { not: '' } };
  const [rows, profiles, srs, eds] = await Promise.all([
    prisma.contest.findMany({ where: { ...PUBLIC_ORG, OR: NAMED } as never, select: { id: true, organizingCommunity: true, editionOf: { select: { organizingCommunity: true, series: { select: { organizingCommunity: true } } } }, series: { select: { organizingCommunity: true } } } }),
    prisma.organizer.findMany(),
    prisma.eventSeries.findMany({ where: lw as never, select: { organizingCommunity: true } }),
    prisma.edition.findMany({ where: { ...lw, series: { deletedAt: null, approval: 'approved', visibility: { not: 'private' } } } as never, select: { organizingCommunity: true } }),
  ]);
  const alias = new Map<string, string>();
  for (const p of profiles as Loose[]) for (const l of organizers.slugsOf(p)) if (l !== p.slug) alias.set(l, p.slug);
  const by = new Map<string, { name: string; ids: Set<number> }>();
  const of = (slug: string, name: string) => { if (!by.has(slug)) by.set(slug, { name, ids: new Set() }); return by.get(slug)!; };
  for (const l of [...srs, ...eds] as Loose[]) for (const name of organizers.namesOf(l.organizingCommunity)) { const k = organizers.slugOf(name); if (k) of(alias.get(k) || k, name); }
  for (const r of rows as Loose[]) {
    for (const name of organizers.namesOf(levelText(r))) {
      let slug = organizers.slugOf(name);
      if (!slug) continue;
      slug = alias.get(slug) || slug;
      of(slug, name).ids.add(r.id);
    }
  }
  for (const p of profiles as Loose[]) { const x = of(p.slug, p.name); x.name = p.name || x.name; }
  const names = [...by.values()].sort((a, b) => b.ids.size - a.ids.size || a.name.localeCompare(b.name)).map((x) => x.name);
  orgMemo = { at: Date.now(), names };
  return names;
}

export { PROJECTS };
