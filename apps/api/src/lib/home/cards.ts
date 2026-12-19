import { prisma } from '@zury/db';
import { i18n } from '@zury/shared';
import { CONTEST_STATUSES, CONTEST_TYPES, eventProject, wikiLocalFor } from '../../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const PUBLIC_WHERE = { visibility: 'public', status: { not: 'draft' }, deletedAt: null };
export const STATUS_GROUPS: Record<string, string[]> = {
  active: ['active', 'submission_closed', 'under_review'],
  upcoming: ['published', 'upcoming'],
  completed: ['completed', 'archived'],
};

export const CARD_SELECT = {
  id: true, slug: true, title: true, type: true, status: true, visibility: true, primaryWiki: true, language: true, timezone: true,
  startDate: true, endDate: true, submissionDeadline: true, reviewDeadline: true, appealDeadline: true, path: true, logoUrl: true,
  description: true, organizingCommunity: true, seriesId: true, editionId: true,
  series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } },
  editionOf: { select: { featherCode: true, title: true, slug: true, logoUrl: true, bannerUrl: true, description: true, organizingCommunity: true, series: { select: { slug: true, title: true, logoUrl: true, bannerUrl: true, shortDescription: true, organizingCommunity: true } } } },
  wikis: { where: { status: { not: 'pending' } }, select: { wiki: true, code: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true, featherCode: true, featherAuto: true, featherTrackOnly: true }, orderBy: { code: 'asc' } },
  _count: { select: { memberships: { where: { role: 'participant', status: 'active' } } } },
} as const;

export function listByGroup(group: string, take = 6) {
  return prisma.contest.findMany({
    where: { ...PUBLIC_WHERE, status: { in: STATUS_GROUPS[group] } },
    orderBy: group === 'completed' ? { endDate: 'desc' } : { startDate: 'asc' },
    select: CARD_SELECT,
    take,
  }) as Promise<Loose[]>;
}

export const eventPath = (c: Loose) => c.path || `/contest/${c.id}`;

const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const NIB = '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>';

export function evSync(c: Loose): { kind: string; site: string; on: boolean } {
  const ws: Loose[] = (c && c.wikis) || [];
  for (const site of ['feather', 'fountain']) {
    const w = ws.find((x) => x[site + 'Code']);
    if (!w) continue;
    const kind = w[site + 'TrackOnly'] ? 'track' : site === 'feather' && c._umb ? 'umbrella' : site;
    return { kind, site, on: !!(w[site + 'Auto'] || w[site + 'TrackOnly']) };
  }
  return { kind: 'zury', site: '', on: false };
}

export function evSrcMark(t: (s: string) => string, c: Loose, only: string | null, label: string | null = null): string {
  const ws: Loose[] = (c && c.wikis) || [];
  const mark: Record<string, string> = { feather: '<i class="ti ti-feather"></i>', fountain: NIB };
  const one = (key: string, name: string) => {
    const had = ws.filter((w) => w[key + 'Code']);
    if (!had.length) return '';
    const on = had.some((w) => w[key + 'Auto'] || w[key + 'TrackOnly']);
    if (only && only !== key) return '';
    name = label || t(name);
    const tip = esc(name + ' · ' + t(on ? 'Linked' : 'Unlinked'));
    return `<span class="z-evsrc${on ? '' : ' z-evsrc-off'} z-evsrc-${key}" title="${tip}" aria-label="${tip}"><span class="z-evsrc-i">${mark[key]}</span>${esc(name)}</span>`;
  };
  return one('feather', 'Feather') + one('fountain', 'Fountain');
}

export function evSrcBadge(t: (s: string) => string, c: Loose, zury = false): string {
  const sy = evSync(c);
  if (sy.kind === 'zury') return zury ? `<span class="z-srcb is-zury"><span class="z-srcb-k"><i class="ti ti-sparkles"></i>${esc(t('Made in Zury'))}</span></span>` : '';
  const only = { wikis: ((c && c.wikis) || []).filter((w: Loose) => w[sy.site + 'Code']) };
  if (sy.kind !== 'track') return evSrcMark(t, only, sy.site, sy.kind === 'umbrella' ? t('Feather bundle') : null);
  return `<span class="z-srcb" title="${esc(t('Tracked only'))}">${evSrcMark(t, only, sy.site)}<span class="z-srcb-k is-${sy.kind}"><i class="ti ti-radar"></i>${esc(t('Tracked'))}</span></span>`;
}

export interface CardOptions { photo?: string | null; roles?: string[]; sub?: string | null; stats?: { e: number; a: number; p?: number } | null; communityCount?: number; langs?: string[]; localLink?: { href: string; name: string } | null }

export type Card = ReturnType<typeof cardOf>;

const edShort = (ed: { title?: string | null; slug: string }, ser: { title?: string | null }) => { const t = String(ed.title || ''); const s = String(ser.title || ''); const rest = s && t.toLowerCase().startsWith(s.toLowerCase()) ? t.slice(s.length).replace(/^[\s:–—-]+/, '') : ''; return rest || ed.slug || t; };
export function cardOf(c: Loose, h: i18n.Helpers, wikiLocal: (db: string | null | undefined) => string, o: CardOptions = {}) {
  const st = CONTEST_STATUSES[c.status] || { label: c.status, badge: 'secondary' };
  const proj = eventProject(c);
  const stColor = st.badge === 'dark' ? 'secondary' : st.badge;
  const parentSeries = (c.editionOf && c.editionOf.series) || c.series || null;
  const logo = c.logoUrl || (c.editionOf && c.editionOf.logoUrl) || (parentSeries && parentSeries.logoUrl) || null;
  const nWikis = c.wikis && c.wikis.length ? c.wikis.length : 1;
  const communities = o.communityCount || nWikis;
  const single = !o.communityCount && nWikis === 1;
  const wikiList: string[] = !single ? [...new Set((o.langs || (c.wikis || []).map((w: Loose) => (w && w.wiki) || w)).filter(Boolean) as string[])] : [c.primaryWiki].filter(Boolean);
  const code = (w: string) => String(w).replace(/(wiki|wiktionary|wikibooks|wikiquote|wikisource|wikinews|wikivoyage|wikiversity)$/, '').replace(/_/g, '-').slice(0, 5) || 'w';
  const day = 86400000;
  const now = Date.now();
  const toStart = c.startDate ? Math.ceil((new Date(c.startDate).getTime() - now) / day) : null;
  const toEnd = c.endDate ? Math.ceil((new Date(c.endDate).getTime() - now) / day) : null;
  const href = eventPath(c);
  const closed = ['completed', 'archived', 'cancelled'].includes(c.status);
  const ended = !!(c.endDate && new Date(c.endDate).getTime() < now);
  const over = closed || ended;
  const short = (d: unknown) => new Date(d as string).toLocaleDateString(h.lang.locale || 'en', { day: 'numeric', month: 'short', timeZone: c.timezone || 'UTC' });
  const span = c.startDate && c.endDate ? new Date(c.endDate).getTime() - new Date(c.startDate).getTime() : 0;
  const isGroup = !!o.communityCount;
  const cuts: [string, string, string][] = isGroup
    ? [[href + '?view=table', 'table', 'Table'], [href.split('/').filter(Boolean).length > 1 ? '/series' + href + '/statistics' : href + '/statistics', 'chart-bar', 'Statistics']]
    : [[href, 'info-circle', 'Details'], over ? [href + '/results', 'trophy', 'Results'] : [href + '/submissions', 'files', 'Entries'], [href + '/statistics', 'chart-bar', 'Statistics']];
  const pct = span > 0 ? Math.max(0, Math.min(100, Math.round(((now - new Date(c.startDate).getTime()) / span) * 100))) : 0;
  const crumbs: { label: string; href: string }[] = [];
  if (parentSeries && parentSeries.slug) crumbs.push({ label: parentSeries.title || parentSeries.slug, href: `/${parentSeries.slug}` });
  if (c.editionOf && c.editionOf.slug && parentSeries && parentSeries.slug && c.editionOf.title !== c.title) crumbs.push({ label: edShort(c.editionOf, parentSeries), href: `/${parentSeries.slug}/${c.editionOf.slug}` });
  return {
    id: c.id as number,
    title: c.title as string,
    crumbs,
    notYet: ['draft', 'published', 'upcoming'].includes(c.status) || (toStart != null && toStart > 0),
    status: c.status as string,
    stLabel: st.label,
    stColor,
    typeLabel: CONTEST_TYPES[c.type] || c.type,
    projColor: proj.color,
    projLabel: proj.label,
    projLogo: proj.logo,
    logo,
    kind: o.sub || (nWikis > 1 ? '' : wikiLocal(c.primaryWiki)),
    multiKind: !o.sub && nWikis > 1,
    srcBadge: evSrcBadge(h.t, c),
    private: c.visibility === 'private',
    over,
    closed,
    ended,
    endShort: c.endDate ? short(c.endDate) : '',
    range: c.startDate && c.endDate ? `${short(c.startDate)} – ${short(c.endDate)}` : c.endDate ? short(c.endDate) : '',
    ago: ended ? Math.max(1, Math.floor((now - new Date(c.endDate).getTime()) / day)) : null,
    whenShort: c.startDate ? short(toStart != null && toStart > 0 ? c.startDate : c.endDate) : '',
    toStart,
    toEnd,
    pct,
    n: o.stats || null,
    communities,
    single,
    wikiList: wikiList.slice(0, 4).map((w) => ({ code: code(w), name: wikiLocal(w) })),
    href,
    cuts: (isGroup ? cuts : cuts.slice(1)),
    localLink: o.localLink || null,
    roles: o.roles || [],
    photo: o.photo || null,
  };
}

export async function cardsFor(rows: Loose[], h: i18n.Helpers, options: (c: Loose) => CardOptions = () => ({})) {
  const wikiLocal = await wikiLocalFor(h.lang.code);
  return rows.map((c) => cardOf(c, h, wikiLocal, options(c)));
}
