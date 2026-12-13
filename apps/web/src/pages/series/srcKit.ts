/* eslint-disable @typescript-eslint/no-explicit-any */
import { text } from '@/lib/shell';
import { escapeHtml as h } from '@/lib/html';

type Any = any;
export const t = (s: string, v?: Record<string, unknown>) => text.value.t(s, v);
export const tn = (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v);
export const fmt = (n: unknown) => text.value.formatNumber(n);
export const digits = (s: unknown) => text.value.digits(String(s ?? ''));
export const fd = (d: unknown, tz?: string | null) => text.value.formatDate(d, (tz || undefined) as string);
export const fdt = (d: unknown, tz?: string | null) => text.value.formatDateTime(d, (tz || undefined) as string);

export const CONTEST_TYPES: Record<string, string> = {
  photo: 'Photo contest', writing: 'Writing contest', data: 'Data/Lexeme event', audio: 'Audio edit-a-thon', editathon: 'Edit-a-thon',
  workshop: 'Workshop', training: 'Training', photowalk: 'Photowalk', proofread: 'Proofread-a-thon', glam: 'GLAM partnership', digitization: 'Scanning and digitization',
};
export const CONTEST_STATUSES: Record<string, { label: string; badge: string }> = {
  draft: { label: 'Draft', badge: 'secondary' }, published: { label: 'Published', badge: 'info' }, upcoming: { label: 'Upcoming', badge: 'info' },
  active: { label: 'Active', badge: 'success' }, submission_closed: { label: 'Submission closed', badge: 'warning' }, under_review: { label: 'Under review', badge: 'warning' },
  completed: { label: 'Completed', badge: 'dark' }, archived: { label: 'Archived', badge: 'light' }, paused: { label: 'Paused', badge: 'secondary' }, cancelled: { label: 'Cancelled', badge: 'danger' },
};
export const STATUS_GROUPS: Record<string, string[]> = { active: ['active', 'submission_closed', 'under_review'], upcoming: ['published', 'upcoming'], completed: ['completed', 'archived'] };
export const PROJECT_LABELS: Record<string, string> = { wikipedia: 'Wikipedia', commons: 'Commons', wikidata: 'Wikidata', wikisource: 'Wikisource', wiktionary: 'Wiktionary', wikibooks: 'Wikibooks', wikiquote: 'Wikiquote', wikivoyage: 'Wikivoyage', wikinews: 'Wikinews', wikiversity: 'Wikiversity', wikimedia: 'Wikimedia' };
export const statusOf = (s: string) => CONTEST_STATUSES[s] || { label: s, badge: 'secondary' };
export const badgeOf = (s: string) => { const b = statusOf(s).badge; return b === 'dark' || b === 'light' ? 'secondary' : b; };

export const NIB = '<svg class="z-nib" viewBox="0 0 24 24" aria-hidden="true"><path class="z-nib-cap" d="M14.2 2.6l7.2 7.2-3.1 3.1-7.2-7.2z"/><path class="z-nib-body" d="M10.4 6.4l7.2 7.2-4.4 5L2.6 21.4l2.8-10.6z"/><path class="z-nib-slit" d="M2.9 21.1l6.6-6.6"/><circle class="z-nib-hole" cx="10.6" cy="13.4" r="1.4"/></svg>';
export const srcKinds = (): [string, string, string][] => [['all', '<i class="ti ti-list"></i>', 'All'], ['umbrella', '<i class="ti ti-feather"></i>', 'Feather bundle'], ['feather', '<i class="ti ti-feather"></i>', 'Feather'], ['fountain', NIB, 'Fountain'], ['track', '<i class="ti ti-radar"></i>', 'Tracked'], ['zury', '<i class="ti ti-sparkles"></i>', 'Made in Zury']];

export function evSync(c: Any): { kind: string; site: string; on: boolean } {
  const ws = (c && c.wikis) || [];
  for (const site of ['feather', 'fountain']) {
    const w = ws.find((x: Any) => x[site + 'Code']);
    if (!w) continue;
    const kind = w[site + 'TrackOnly'] ? 'track' : site === 'feather' && c._umb ? 'umbrella' : site;
    return { kind, site, on: !!(w[site + 'Auto'] || w[site + 'TrackOnly']) };
  }
  return { kind: 'zury', site: '', on: false };
}

export function evSrcMark(c: Any, only: string | null, label: string | null = null): string {
  const ws = (c && c.wikis) || [];
  const mark: Record<string, string> = { feather: '<i class="ti ti-feather"></i>', fountain: NIB };
  const one = (key: string, name: string) => {
    const had = ws.filter((w: Any) => w[key + 'Code']);
    if (!had.length) return '';
    const on = had.some((w: Any) => w[key + 'Auto'] || w[key + 'TrackOnly']);
    if (only && only !== key) return '';
    const nm = label || t(name);
    const tip = h(nm + ' · ' + t(on ? 'Linked' : 'Unlinked'));
    return `<span class="z-evsrc${on ? '' : ' z-evsrc-off'} z-evsrc-${key}" title="${tip}" aria-label="${tip}"><span class="z-evsrc-i">${mark[key]}</span>${h(nm)}</span>`;
  };
  return one('feather', 'Feather') + one('fountain', 'Fountain');
}

export function evSrcBadge(c: Any, zury = false): string {
  const sy = evSync(c);
  if (sy.kind === 'zury') return zury ? `<span class="z-srcb is-zury"><span class="z-srcb-k"><i class="ti ti-sparkles"></i>${h(t('Made in Zury'))}</span></span>` : '';
  const only = { wikis: ((c && c.wikis) || []).filter((w: Any) => w[sy.site + 'Code']) };
  if (sy.kind !== 'track') return evSrcMark(only, sy.site, sy.kind === 'umbrella' ? t('Feather bundle') : null);
  return `<span class="z-srcb" title="${h(t('Tracked only'))}">${evSrcMark(only, sy.site)}<span class="z-srcb-k is-${sy.kind}"><i class="ti ti-radar"></i>${h(t('Tracked'))}</span></span>`;
}

export function lfEv(c: Any, wikiName: (db: string) => string): Record<string, string | number> {
  const status = Object.keys(STATUS_GROUPS).find((k) => STATUS_GROUPS[k].includes(c.status)) || c.status || '';
  const ws: string[] = (c.wikis || []).map((w: Any) => w.wiki).filter(Boolean);
  if (!ws.length && c.primaryWiki) ws.push(c.primaryWiki);
  const orgs = [...new Set(((c.groups || []) as Any[]).map((e) => e.name))];
  return {
    'data-lf-status': status, 'data-lf-type': c.type || '', 'data-lf-project': (c.proj && c.proj.key) || '', 'data-lf-wiki': '|' + ws.join('|') + '|', 'data-lf-org': '|' + orgs.join('|') + '|',
    'data-lf-text': [c.title, ...orgs, ...ws.map((w) => wikiName(w))].join(' ').toLowerCase(), 'data-lf-date': c.startDate ? new Date(c.startDate).getTime() : 0, 'data-lf-title': String(c.title || '').toLowerCase(),
  };
}

export interface LfField { key: string; icon: string; label: string; all: string; opts: [string, string][] }
export function lfEvFields(list: Any[], wikiName: (db: string) => string): LfField[] {
  const count = (f: (c: Any) => unknown) => { const m = new Map<string, number>(); for (const c of list) for (const v of ([] as unknown[]).concat(f(c))) if (v) m.set(String(v), (m.get(String(v)) || 0) + 1); return m; };
  const wikisOf = (c: Any) => { const ws = (c.wikis || []).map((w: Any) => w.wiki).filter(Boolean); return ws.length ? ws : [c.primaryWiki]; };
  const stat = count((c) => Object.keys(STATUS_GROUPS).find((k) => STATUS_GROUPS[k].includes(c.status)) || c.status);
  const SL: Record<string, string> = { active: 'Active', upcoming: 'Upcoming', completed: 'Completed', draft: 'Draft' };
  const f: LfField[] = [
    { key: 'status', icon: 'circle-dot', label: 'Status', all: 'All', opts: [...stat.keys()].map((k) => [k, t(SL[k] || k)]) },
    { key: 'project', icon: 'apps', label: 'Project', all: 'All projects', opts: [...count((c) => c.proj && c.proj.key).keys()].map((k) => [k, t(PROJECT_LABELS[k] || k)]) },
    { key: 'type', icon: 'filter', label: 'Type', all: 'All types', opts: [...count((c) => c.type).keys()].map((k) => [k, t(CONTEST_TYPES[k] || k)]) },
    { key: 'wiki', icon: 'world', label: 'Wiki', all: 'All wikis', opts: [...count(wikisOf).keys()].map((k): [string, string] => [k, wikiName(k)]).sort((a, b) => a[1].localeCompare(b[1])) },
    { key: 'org', icon: 'users-group', label: 'Organizers', all: 'All organizers', opts: [...count((c) => [...new Set(((c.groups || []) as Any[]).map((e) => e.name))]).keys()].sort().map((k) => [k, k]) },
  ];
  return f.filter((x) => x.opts.length > 1);
}

export function asTable(): boolean {
  const m = document.cookie.match(/(?:^|;\s*)zury_view=(\w+)/) || document.cookie.match(/(?:^|;\s*)zury_ed_view=(\w+)/);
  return !!m && m[1] === 'table';
}
export function setView(v: 'cards' | 'table') { document.cookie = `zury_view=${v}; path=/; max-age=31536000; samesite=lax`; }

export const orgHref = (name: string) => '/organizers/' + encodeURIComponent(String(name).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 120));
export const userPath = (name: string) => '/users/' + encodeURIComponent(name).replace(/%20/g, '_');
export const nameInPath = (name: string) => String(name || '').trim().replace(/ /g, '_').replace(/[%?#/&+\\]/g, (c) => encodeURIComponent(c));

// The tabs of a series' and an edition's page, in the same row and style as an event's.
type LevelTab = { key: string; icon: string; label: string; href: string; team?: string; divider?: boolean };
const settingsTab = (base: string): LevelTab => ({ key: 'settings', icon: 'settings', label: 'Settings', href: `${base}/settings`, team: 'team', divider: true });
export const seriesTabs = (slug: string, canRun: boolean): LevelTab[] => [
  { key: 'editions', icon: 'calendar', label: 'Editions', href: `/${slug}` },
  { key: 'statistics', icon: 'chart-bar', label: 'Statistics', href: `/${slug}/statistics` },
  ...(canRun ? [settingsTab(`/${slug}`)] : []),
];
export const editionTabs = (base: string, canRun: boolean): LevelTab[] => [
  { key: 'events', icon: 'calendar-event', label: 'Events', href: base },
  { key: 'statistics', icon: 'chart-bar', label: 'Statistics', href: `${base}/statistics` },
  ...(canRun ? [settingsTab(base)] : []),
];
