import { prisma, type Prisma } from '@zury/db';
import { permission, rounds, effective, participation, eventContext as ec } from '@zury/core';
import type { Subject, ContestScope } from '@zury/core';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export const EVENT_INCLUDE = { settings: true, wikis: { orderBy: [{ status: 'asc' as const }, { code: 'asc' as const }] }, series: true, editionOf: { include: { series: true } } };

export interface EventContext {
  contest: Loose;
  effectiveContest: Loose;
  settings: Loose;
  eventSettings: Loose;
  baseSettings: Loose;
  overridden: Loose;
  typeConfig: Loose;
  series: Loose | null;
  edition: Loose | null;
  eventWikis: Loose[];
  allWikis: Loose[];
  wikiScope: Loose | null;
  contextWiki: Loose | null;
  scope: ContestScope;
  permissions: Set<string>;
  base: string;
  eventBase: string;
  roundNow: { n: number; total: number; now: Loose; next: Loose | null } | null;
  syncFrom: 'feather' | 'fountain' | null;
  linkedFrom: 'feather' | 'fountain' | null;
  linkedSourceUrl: string | null;
  syncSourceUrl: string | null;
  hiddenNow: boolean;
}

export async function setupEvent(subject: Subject, contest: Loose, code: string | null): Promise<EventContext | null> {
  const { settings: rawSettings, wikis, series: directSeries, editionOf, ...rest } = contest;
  const series = editionOf ? editionOf.series : directSeries;
  const edition = editionOf || null;
  const baseSettings = rawSettings || { contestId: contest.id, ...ec.defaultSettings(contest.type) };
  const settings = rounds.overlay(contest, baseSettings);
  const participating = wikis.filter((w: Loose) => w.status !== 'pending');
  let wikiScope: Loose | null = null;
  if (code) {
    wikiScope = wikis.find((w: Loose) => w.code === code) || null;
    if (!wikiScope) return null;
  }
  const scope = await permission.contestScope(subject, rest, {
    settings,
    wikis: participating.map((w: Loose) => w.wiki),
    wiki: wikiScope?.wiki,
  });
  if (wikiScope?.status === 'pending' && !scope.isGlobalController) return null;
  if (!ec.isVisible(rest, scope)) return null;

  const contextWiki = wikiScope || (participating.length === 1 ? participating[0] : null);
  const eff = effective.effectiveFor(rest, settings, contextWiki);
  const eventBase = rest.path || `/contest/${rest.id}`;
  const base = wikiScope ? `${eventBase}/${wikiScope.code}` : eventBase;

  let roundNow: EventContext['roundNow'] = null;
  if (settings.roundsOn) {
    const list = rounds.all(contest, baseSettings);
    const n = settings.currentRound;
    roundNow = { n, total: list.length, now: list[n - 1], next: list[n] ? { n: n + 1, ...list[n] } : null };
  }
  const syncFrom = participating.some((w: Loose) => w.featherCode && w.featherAuto && !w.featherTrackOnly) ? 'feather'
    : participating.some((w: Loose) => w.fountainCode && w.fountainAuto && !w.fountainTrackOnly) ? 'fountain' : null;
  const linkedFrom = ec.linkedFrom(participating);
  try {
    if (participation.read(settings).rules.editors === 'staff' && (scope.eventRoles || []).includes('jury')) scope.permissions.add('editEvent');
  } catch {}
  let effSettings = eff.settings;
  const hiddenNow = ec.hiddenFor(scope.permissions, rest, effSettings);
  if (hiddenNow) {
    effSettings = eff.settings = { ...eff.settings, publicStatisticsEnabled: false, juryStatsEnabled: false };
    scope.permissions.delete('viewStatistics');
  }
  return {
    contest: rest,
    effectiveContest: eff.contest,
    settings: effSettings,
    eventSettings: settings,
    baseSettings,
    overridden: eff.overridden,
    typeConfig: eff.typeConfig,
    series,
    edition,
    eventWikis: participating,
    allWikis: wikis,
    wikiScope,
    contextWiki,
    scope,
    permissions: scope.permissions,
    base,
    eventBase,
    roundNow,
    syncFrom,
    linkedFrom,
    linkedSourceUrl: linkedFrom ? ec.sourceUrl(participating, linkedFrom) : null,
    syncSourceUrl: syncFrom ? ec.sourceUrl(participating, syncFrom) : null,
    hiddenNow,
  };
}

export async function byId(subject: Subject, id: number, code: string | null = null): Promise<EventContext | null> {
  const contest = Number.isSafeInteger(id) && id > 0 ? await prisma.contest.findFirst({ where: { id, deletedAt: null }, include: EVENT_INCLUDE }) : null;
  return contest ? setupEvent(subject, contest, code) : null;
}

export async function resolve(subject: Subject, address: string): Promise<{ context: EventContext | null; rest: string } | null> {
  const [pathPart, ...q] = address.split('?');
  const segs = pathPart.split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if (!segs.length) return null;
  let contest: Prisma.ContestGetPayload<{ include: typeof EVENT_INCLUDE }> | null;
  let used: number;
  if (segs[0] === 'contest' && /^\d{1,9}$/.test(segs[1] || '')) {
    contest = await prisma.contest.findFirst({ where: { id: Number(segs[1]), deletedAt: null, OR: [{ path: null }, { path: '' }] }, include: EVENT_INCLUDE });
    if (!contest) return null;
    used = 2;
  } else {
    if (ec.RESERVED.has(segs[0])) return null;
    const prefixes: string[] = [];
    for (let n = Math.min(3, segs.length); n >= 1; n -= 1) prefixes.push('/' + segs.slice(0, n).join('/'));
    const found = await prisma.contest.findMany({ where: { path: { in: prefixes }, deletedAt: null }, include: EVENT_INCLUDE });
    if (!found.length) return null;
    contest = found.sort((x, y) => (y.path || '').length - (x.path || '').length)[0];
    used = (contest.path || '').split('/').filter(Boolean).length;
  }
  let rest = segs.slice(used);
  let code: string | null = null;
  if (rest.length && !ec.EVENT_TABS.has(rest[0]) && contest.wikis.some((w) => w.code === rest[0]) && !(contest.editionId && rest[0] === contest.slug)) {
    code = rest[0];
    rest = rest.slice(1);
  }
  const query = q.length ? '?' + q.join('?') : '';
  return { context: await setupEvent(subject, contest, code), rest: '/' + rest.join('/') + query };
}

export function publicView(c: EventContext) {
  const canEdit = c.permissions.has('editEvent') || c.permissions.has('manageEvent');
  return {
    contest: c.effectiveContest,
    eventContest: c.contest,
    settings: canEdit ? c.settings : undefined,
    typeConfig: c.typeConfig,
    overridden: canEdit ? c.overridden : undefined,
    series: c.series,
    edition: c.edition,
    eventWikis: c.eventWikis,
    allWikis: canEdit ? c.allWikis : undefined,
    wikiScope: c.wikiScope,
    base: c.base,
    eventBase: c.eventBase,
    roundNow: c.roundNow,
    syncFrom: c.syncFrom,
    linkedFrom: c.linkedFrom,
    linkedSourceUrl: c.linkedSourceUrl,
    syncSourceUrl: c.syncSourceUrl,
    hiddenNow: c.hiddenNow,
    permissions: [...c.permissions].sort(),
    roles: { event: c.scope.eventRoles, global: c.scope.globalRoles, byWiki: c.scope.wikiRoles, platform: c.scope.platformRoles, globalController: c.scope.isGlobalController, localAdminHere: c.scope.isLocalAdminHere },
  };
}
