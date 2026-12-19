import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { prisma } from '@zury/db';
import { organizers, audit, notification, userDirectory, registry, eventContext } from '@zury/core';
import { requireAuth, forbidden, HttpError } from '../../auth';
import { languageFor, dictionary, viewerZone } from '../shell';
import { i18n } from '@zury/shared';
import { cardOf as homeCard } from '../../lib/home/cards';
import { wikiLocalFor, eventProject } from '../../eventLook';
import * as L from '../../lib/series/levels';
import { KEYS as LEVEL_KEYS, ruleView, setRule, removeRule, eventsFor as levelEvents, InheritError } from '../../lib/series/levelRules';
import * as S from '../../lib/series/structure';
import * as imports from '../../lib/series/imports';
import * as fountain from '../../lib/event-org/fountain';
import * as feather from '../../lib/event-org/feather';
import * as approvals from '../../lib/event-org/approvals';
import { trackOf } from '../../lib/tools/tracking';
import { personAcross } from '../../lib/series/person';
import * as advice from '../../lib/series/advice';
import * as eventsLib from '../../lib/event-org/events';
import { withNumbers } from '../../lib/tools/tracking';
import { impactFor } from '../../lib/event-public/statistics';
import { wikitext } from '../../lib/event-public/report';
import { editionReport } from '../../lib/series/report';
import { env } from '../../config';
import * as evControls from '../../lib/event-org/controls';
import * as resultsCopy from '../../lib/event-public/resultsCopy';
import { reviewIfUnsynced } from '../../lib/event-org/syncReview';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Req = FastifyRequest<{ Querystring: Loose; Body: Loose; Params: Loose }>;

const SLUG = /^[a-z0-9][a-z0-9-]{0,79}$/;
const notFound = () => new HttpError(404, 'Not Found');
const say = (text: string, params?: Record<string, unknown>) => ({ text, ...(params && { params }) });
const json = (s: unknown, d: unknown) => { try { return JSON.parse(String(s || '')) || d; } catch { return d; } };
const prizesOf = (s: unknown) => { const a = json(s, []); return Array.isArray(a) ? a : []; };
const prizesText = (s: unknown) => prizesOf(s).map((p: Loose) => (p.place ? `${p.place} | ${p.prize}` : p.prize)).join('\n');

function cardOf(c: Loose, extra: Loose = {}): Loose {
  const groups = organizers.withLevels(c.organizingCommunity, c.editionOf && c.editionOf.organizingCommunity, (c.editionOf && c.editionOf.series && c.editionOf.series.organizingCommunity) || (c.series && c.series.organizingCommunity));
  return { ...c, groups, proj: eventProject(c), _umb: (c.editionOf && c.editionOf.featherCode) || '', ...extra };
}

async function names(req: FastifyRequest, dbs: (string | null | undefined)[]) {
  const wl = await wikiLocalFor(languageFor(req));
  return Object.fromEntries([...new Set(dbs.filter(Boolean) as string[])].map((d) => [d, wl(d)]));
}

async function teamOf(level: { seriesId?: number; editionId?: number }) {
  const inc = { user: { select: { id: true, username: true, avatarUrl: true } } };
  let rows: Loose[] = await prisma.scopeRole.findMany({ where: level, include: inc, orderBy: [{ role: 'asc' }, { assignedAt: 'asc' }] });
  if (level.editionId) {
    const ed1 = await prisma.edition.findUnique({ where: { id: level.editionId }, select: { seriesId: true } });
    rows = [...rows, ...(await prisma.scopeRole.findMany({ where: { seriesId: ed1!.seriesId, appliesToChildren: true }, include: inc, orderBy: [{ role: 'asc' }] }))];
  }
  const seen = new Set<number>(); const team: { username: string; avatarUrl: string | null; role: string }[] = [];
  for (const r of rows) {
    if (!r.user || seen.has(r.user.id)) continue;
    seen.add(r.user.id);
    team.push({ username: r.user.username, avatarUrl: r.user.avatarUrl || null, role: r.role === 'member' ? 'Member' : ((registry.EVENT_ROLES as Loose)[r.role] || {}).label || r.role });
  }
  return team;
}

async function settingsOf(level: { seriesId?: number; editionId?: number }) {
  const U = { user: { select: { id: true, username: true, avatarUrl: true, lastLoginAt: true, homeWiki: true } } };
  const inside = await S.impact(level);
  const people = await prisma.scopeRole.findMany({ where: level, include: U, orderBy: [{ role: 'asc' }, { assignedAt: 'asc' }] });
  let inherited: Loose[] = [];
  if (level.editionId) {
    const ed1 = await prisma.edition.findUnique({ where: { id: level.editionId }, select: { seriesId: true } });
    inherited = await prisma.scopeRole.findMany({ where: { seriesId: ed1!.seriesId, appliesToChildren: true }, include: U, orderBy: [{ role: 'asc' }] });
  }
  const ids = level.editionId ? { seriesId: -1, editionIds: [level.editionId] } : { seriesId: level.seriesId!, editionIds: [] as number[] };
  const [rules, history] = await Promise.all([
    prisma.levelSetting.findMany({ where: level, orderBy: { key: 'asc' } }),
    prisma.auditLog.findMany({
      where: { action: { startsWith: 'levelSetting.' }, OR: [{ entityType: 'EventSeries', entityId: String(ids.seriesId) }, ...(ids.editionIds.length ? [{ entityType: 'Edition', entityId: { in: ids.editionIds.map(String) } }] : [])] },
      include: { actor: { select: { username: true } } }, orderBy: { id: 'desc' }, take: 20,
    }),
  ]);
  return { inside, people, inherited, ROLES: L.ROLES, rules: rules.map(ruleView), history, KEYS: LEVEL_KEYS, levelEvents: await levelEvents(level) };
}

async function seriesPage(req: Req, slug: string, tab0: 'overview' | 'editions' | 'statistics' | 'settings'): Promise<Loose | null> {
  if (L.RESERVED.has(slug)) return null;
  const found: Loose | null = await prisma.eventSeries.findUnique({ where: { slug } });
  if (!found || found.deletedAt) return null;
  if (tab0 !== 'overview' && (await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: found.id, slug: tab0 } } }))) return null;
  if (found.status === 'draft' && (await prisma.contest.count({ where: { deletedAt: null, status: { notIn: ['draft'] }, OR: [{ seriesId: found.id }, { editionOf: { seriesId: found.id } }] } }))) found.status = 'active';
  const canRun = await L.canRunSeries(req, found.id);
  if (!canRun && (found.status === 'draft' || found.visibility === 'private')) return null;
  let tab: string = tab0 === 'overview' ? 'editions' : tab0;
  if (!canRun && tab === 'settings') tab = 'editions';
  const [directRaw, summary] = await Promise.all([
    prisma.contest.findMany({ where: { seriesId: found.id, deletedAt: null, ...(canRun ? {} : { visibility: 'public', status: { not: 'draft' } }) }, orderBy: [{ sortOrder: 'asc' }, { startDate: 'desc' }], select: L.CARD_SELECT }),
    L.summary(found.id, { drafts: canRun, totals: tab !== 'settings' }),
  ]);
  const directEvents = directRaw.map((c) => cardOf(c));
  const current = L.currentOf(summary);
  const latest = [...summary].sort((a, b) => L.when(b) - L.when(a))[0] || null;
  const view: Loose = {
    kind: 'series', tab, canRun, series: { ...found, links: json(found.externalLinks, []), langs: json(found.supportedLanguages, []), prizesList: prizesOf(found.prizes), prizesText: prizesText(found.prizes), orgs: organizers.entriesOf(found.organizingCommunity) },
    summary, directEvents, current: current ? { id: current.id } : null, latest: latest ? { slug: latest.slug } : null,
    wikiNames: await names(req, [...summary.flatMap((e) => e.events.flatMap((ev: Loose) => ev.wikis.map((w: Loose) => w.wiki))), ...directEvents.flatMap((c) => [c.primaryWiki, ...c.wikis.map((w: Loose) => w.wiki)])]),
  };
  if (tab !== 'settings') Object.assign(view, { team: await teamOf({ seriesId: found.id }), levelTrackers: await prisma.tracker.findMany({ where: { level: 'series', levelId: found.id }, orderBy: { id: 'asc' } }) });
  if (tab === 'settings') Object.assign(view, await settingsOf({ seriesId: found.id }));
  if (tab !== 'statistics') return view;

  const levelIds = [...summary.flatMap((e) => e.events.map((ev: Loose) => ev.id)), ...directEvents.map((ev) => ev.id)];
  const [totals, each, wikiRows, wikiEach, insights, fountainCount] = await Promise.all([
    L.rollup(levelIds), L.rollupEach(directEvents.map((ev) => ev.id)), L.byWiki(levelIds), L.byWikiEach(levelIds), L.insights(summary),
    canRun ? prisma.contestWiki.count({ where: { contestId: { in: levelIds }, fountainCode: { not: '' } } }) : 0,
  ]);
  const rows: Loose[] = summary.map((e) => ({ label: e.slug, sub: e.title, href: `/${found.slug}/${e.slug}`, status: e.status, stats: e }));
  const lang = languageFor(req); const tt = i18n.helpers(lang, dictionary(lang), viewerZone(req)).t;
  for (const c of directEvents) rows.push({ label: c.title, sub: tt('Event of the series'), href: c.path, status: c.status, stats: each.get(c.id) });
  const edOf = new Map(summary.flatMap((e) => e.events.map((ev: Loose) => [ev.id, e.id] as [number, number])));
  const cells = new Map<string, number>();
  for (const r of wikiEach) { const ed = edOf.get(r.contestId); if (!ed) continue; const k = `${r.wiki}|${ed}`; cells.set(k, (cells.get(k) || 0) + r.entries); }
  const trackers = await withNumbers(await prisma.tracker.findMany({ where: { level: 'series', levelId: found.id }, orderBy: { id: 'asc' } }));
  Object.assign(view.wikiNames, await names(req, wikiRows.map((w) => w.wiki)));
  return { ...view, totals, rows, wikiRows, wikiMatrix: { wikis: wikiRows.map((w) => w.wiki), cells: Object.fromEntries(cells) }, insights, fountainCount, trackers };
}

async function editionPage(req: Req, sSlug: string, eSlug: string, tab0: 'overview' | 'events' | 'statistics' | 'settings' | 'report', underSeries: boolean): Promise<Loose | null> {
  if (L.RESERVED.has(sSlug)) return null;
  const sr: Loose | null = await prisma.eventSeries.findUnique({ where: { slug: sSlug } });
  if (!sr || sr.deletedAt) return null;
  const entry = await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: eSlug } } });
  if (!entry || !entry.editionId) return null;
  const edition: Loose | null = await prisma.edition.findFirst({ where: { id: entry.editionId, deletedAt: null } });
  if (!edition) return null;
  if (edition.status === 'draft' && (await prisma.contest.count({ where: { deletedAt: null, editionId: edition.id, status: { notIn: ['draft'] } } }))) edition.status = 'active';
  if (!underSeries && (await prisma.contest.findFirst({ where: { path: `/${sr.slug}/${edition.slug}`, deletedAt: null }, select: { id: true } }))) return null;
  const canRun = await L.canRunEdition(req, edition);
  const canSee = canRun || (await L.canSeeEdition(req, edition));
  let tab: string = tab0 === 'settings' ? 'settings' : 'events';
  const hasPublic = !canSee && edition.visibility !== 'private' && edition.status === 'draft'
    ? await prisma.contest.count({ where: { editionId: edition.id, deletedAt: null, visibility: 'public', status: { not: 'draft' } } }) : 0;
  if (!canSee && (edition.visibility === 'private' || (edition.status === 'draft' && !hasPublic))) return null;
  if (!canRun && tab === 'settings') tab = 'events';
  if (tab0 === 'statistics') tab = 'statistics';
  if (tab0 === 'report') tab = 'report';
  const eventsRaw = await prisma.contest.findMany({ where: { editionId: edition.id, deletedAt: null, ...(canSee ? {} : { visibility: 'public', status: { not: 'draft' } }) }, orderBy: { startDate: 'asc' }, select: L.CARD_SELECT });
  const rank = (c: Loose) => (c.status === 'active' ? 0 : ['completed', 'archived', 'cancelled'].includes(c.status) || (c.endDate && new Date(c.endDate) < new Date()) ? 2 : 1);
  eventsRaw.sort((a, b) => rank(a) - rank(b) || (a.startDate ? +new Date(a.startDate) : 0) - (b.startDate ? +new Date(b.startDate) : 0));
  const ids = eventsRaw.map((ev) => ev.id);
  if (tab === 'report') return reportOf(req, sr, edition, ids);
  const numbers = tab !== 'settings';
  const [totals, each, canRunSeriesHere, seriesType, allEds] = await Promise.all([
    numbers ? L.rollup(ids) : null, numbers ? L.rollupEach(ids) : null, canRun ? L.canRunSeries(req, sr.id) : false,
    L.seriesType(sr.id), L.summary(sr.id, { drafts: canRun, totals: false }),
  ]);
  const lang = languageFor(req);
  const h = i18n.helpers(lang, dictionary(lang), viewerZone(req));
  const wl = await wikiLocalFor(lang);
  const events = eventsRaw.map((c) => { const st = each ? each.get(c.id) : null; return cardOf(c, { _umb: edition.featherCode, stats: st, card: homeCard({ ...c, editionOf: { ...c.editionOf, featherCode: edition.featherCode } }, h, wl, { stats: st ? { e: st.entries || 0, a: st.approved || 0, p: Number(st.participants) || 0 } : null }) }); });
  const shown = { ...edition, status: L.editionStatus(edition, eventsRaw), prizesList: prizesOf(edition.prizes), prizesText: prizesText(edition.prizes), orgs: organizers.entriesOf(edition.organizingCommunity) };
  const siblings = allEds.sort((a, b) => L.when(a) - L.when(b));
  const at = siblings.findIndex((e) => e.id === edition.id);
  const nav: Loose = { prev: at > 0 ? siblings[at - 1] : null, next: at >= 0 && at < siblings.length - 1 ? siblings[at + 1] : null };
  const near = [nav.prev, nav.next].filter(Boolean);
  if (near.length) {
    const sums = await L.rollupGroups(near.map((e) => ({ key: e.id, ids: e.events.map((ev: Loose) => ev.id) })));
    near.forEach((e) => Object.assign(e, sums.get(e.id)));
  }
  const view: Loose = {
    kind: 'edition', tab, canRun, canRunSeries: canRunSeriesHere, seriesType, ownStatus: edition.status, totals, nav,
    sr: { ...sr, prizesList: prizesOf(sr.prizes), orgs: organizers.entriesOf(sr.organizingCommunity) }, edition: shown, events,
    groups: organizers.withLevels(edition.organizingCommunity, null, sr.organizingCommunity),
    importable: req.permissions.has('importEvents'),
    wikiNames: await names(req, events.flatMap((c) => [c.primaryWiki, ...c.wikis.map((w: Loose) => w.wiki)])),
  };
  if (tab !== 'settings') Object.assign(view, { team: await teamOf({ editionId: edition.id }), levelTrackers: await prisma.tracker.findMany({ where: { level: 'edition', levelId: edition.id }, orderBy: { id: 'asc' } }) });
  if (tab === 'settings') Object.assign(view, await settingsOf({ editionId: edition.id }));
  if (tab !== 'statistics') return view;

  const [wikiRows, topPeople, fountainCount] = await Promise.all([
    L.byWiki(ids), L.topPeople(ids), canRun ? prisma.contestWiki.count({ where: { contestId: { in: ids }, fountainCode: { not: '' } } }) : 0,
  ]);
  let carry: Loose | null = null;
  if (nav.prev && events.length) {
    const prevIds = nav.prev.events.map((ev: Loose) => ev.id);
    const people = (where: Loose) => prisma.submission.findMany({ where: { ...where, status: { not: 'withdrawn' } }, distinct: ['participantId'], select: { participantId: true } });
    const [nowRows, beforeRows] = await Promise.all([people({ contestId: { in: ids } }), prevIds.length ? people({ contestId: { in: prevIds } }) : []]);
    const nowSet = new Set(nowRows.map((r) => r.participantId));
    const before = beforeRows.map((r) => r.participantId);
    const backIds = before.filter((u) => nowSet.has(u));
    const named = canRun || !(await L.figureRules([...ids, ...prevIds])).unnamed.size;
    const backUsers = backIds.length && named ? await prisma.user.findMany({ where: { id: { in: backIds } }, select: { username: true, avatarUrl: true } }) : [];
    const backNames = backUsers.map((u) => u.username).sort((a, b) => a.localeCompare(b));
    carry = { before: before.length, back: backIds.length, now: nowSet.size, backNames, avatars: Object.fromEntries(backUsers.filter((u) => u.avatarUrl).map((u) => [u.username, u.avatarUrl as string])) };
  }
  const trackers = await withNumbers(await prisma.tracker.findMany({ where: { level: 'edition', levelId: edition.id }, orderBy: { id: 'asc' } }));
  const tips = canRun && advice.finished(edition, eventsRaw) ? await advice.forEdition({ ids, wikiRows, carry }) : null;
  Object.assign(view.wikiNames, await names(req, wikiRows.map((w) => w.wiki)));
  const rows = events.map((c) => ({ label: c.title, href: c.path, status: c.status, stats: c.stats }));
  return { ...view, wikiRows, topPeople, fountainCount, carry, trackers, rows, advice: tips };
}

const siteOf = (req: FastifyRequest) => {
  if (env.siteUrl) return env.siteUrl.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || '';
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0];
  return `${proto}://${host}`;
};
async function reportOf(req: Req, sr: Loose, edition: Loose, ids: number[]) {
  const [totals, wikiRows] = await Promise.all([L.rollup(ids), L.byWiki(ids)]);
  const r = await editionReport({ sr, edition, ids, totals, wikiRows });
  const lang = languageFor(req);
  const h = i18n.helpers(lang, dictionary(lang), viewerZone(req));
  const wl = await wikiLocalFor(lang);
  const base = `/series/${sr.slug}/${edition.slug}`;
  return {
    kind: 'report', base,
    r: { ...r, wikis: r.wikis.map((w) => ({ ...w, name: wl(w.wiki) })), pictures: r.pictures.map((p) => ({ ...p, wikiName: wl(p.wiki) })) },
    wiki: wikitext(r, { t: (s, v) => h.t(s, v), site: siteOf(req), base }),
  };
}

function signedIn(req: Req, path: string) {
  if (req.user) return;
  if (path.startsWith('/') && !path.startsWith('//')) req.session.returnTo = path;
  throw new HttpError(401, 'Log in first.');
}

async function eventAddress(q: Loose, slug: string, bad: boolean): Promise<Loose> {
  const excludeId = Number(q.exclude) || null;
  const parent: { seriesId: number | null; editionId: number | null } = { seriesId: null, editionId: null };
  const seriesSlug = String(q.series || '').trim().toLowerCase();
  if (seriesSlug) {
    const sr = await prisma.eventSeries.findUnique({ where: { slug: seriesSlug }, select: { id: true } });
    if (!sr) {
      const taken = L.RESERVED.has(seriesSlug) || !!(await prisma.contest.findFirst({ where: { path: `/${seriesSlug}` }, select: { id: true } }));
      return { free: !taken, path: `/${seriesSlug}/${slug}`, reason: taken ? 'series' : '' };
    }
    const ed = q.edition ? await prisma.edition.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: String(q.edition) } }, select: { id: true } }) : null;
    if (ed) parent.editionId = ed.id;
    else parent.seriesId = sr.id;
  }
  if (parent.editionId) {
    if (!q.wiki) return { free: true, path: await eventsLib.pathFor('…', parent) };
    const code = await eventsLib.defaultCode(String(q.wiki));
    const free = await eventsLib.slugFree(code, parent, { excludeId });
    return { free, path: await eventsLib.pathFor(code, parent), reason: free ? '' : 'edition' };
  }
  if (bad) return { free: false, reason: 'form' };
  const free = await eventsLib.slugFree(slug, parent, { excludeId });
  let suggestion = '';
  if (!free) for (let i = 2; i < 50 && !suggestion; i++) if (await eventsLib.slugFree(`${slug.slice(0, 76)}-${i}`, parent, { excludeId })) suggestion = `${slug.slice(0, 76)}-${i}`;
  return { free, path: await eventsLib.pathFor(slug, parent), reason: free ? '' : 'taken', suggestion };
}

async function resolveLevel(req: Req, reply: FastifyReply, path: string): Promise<Loose | null> {
  const segs = path.split('?')[0].split('/').filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  if (!segs.length) return null;
  if (segs[0] === 'series') {
    const [, s, a, b, c] = segs;
    if (!s || !SLUG.test(s)) return null;
    if (a === 'user' && b && segs.length === 4) return personPage(req, s, null, b);
    if (a === 'new-edition' && segs.length === 3) { signedIn(req, path); return { kind: 'newEdition' }; }
    if (!a || !SLUG.test(a)) return null;
    if (b === 'user' && c && segs.length === 5) return personPage(req, s, a, c);
    if (segs.length === 3) return editionPage(req, s, a, 'overview', true);
    if (segs.length === 4 && b === 'statistics') return editionPage(req, s, a, 'statistics', true);
    if (segs.length === 4 && b === 'settings') return editionPage(req, s, a, 'settings', true);
    if (segs.length === 4 && b === 'report') return editionPage(req, s, a, 'report', true);
    return null;
  }
  const [s, a] = segs;
  if (!SLUG.test(s) || segs.length > 3) return null;
  if (segs.length === 3) return segs[2] === 'statistics' || segs[2] === 'settings' ? (SLUG.test(a) ? editionPage(req, s, a, segs[2], false) : null) : null;
  if (segs.length === 1) return seriesPage(req, s, 'overview');
  if (a === 'current') {
    const found = await prisma.eventSeries.findUnique({ where: { slug: s } });
    if (!found || found.deletedAt) return null;
    const cur = L.currentOf(await L.summary(found.id, { drafts: false, totals: false }));
    return { kind: 'redirect', to: cur ? `/${found.slug}/${cur.slug}` : `/${found.slug}` };
  }
  if (a === 'statistics') return (await seriesPage(req, s, 'statistics')) || editionPage(req, s, a, 'overview', false);
  if (a === 'settings') return (await seriesPage(req, s, 'settings')) || editionPage(req, s, a, 'overview', false);
  if (!SLUG.test(a)) return null;
  return editionPage(req, s, a, 'overview', false);
}

async function personPage(req: Req, sSlug: string, eSlug: string | null, username: string): Promise<Loose | null> {
  const series = await prisma.eventSeries.findUnique({ where: { slug: sSlug } });
  if (!series || series.deletedAt) return null;
  if ((series.visibility !== 'public' || series.status === 'draft') && !(await L.canRunSeries(req, series.id))) return null;
  const edition = eSlug ? await prisma.edition.findFirst({ where: { seriesId: series.id, slug: eSlug, deletedAt: null } }) : null;
  if (eSlug && !edition) return null;
  const data = await personAcross({ series, edition, username, viewer: req.user, lang: languageFor(req) });
  if (!data) return null;
  return { kind: 'person', series: { slug: series.slug, title: series.title }, edition: edition ? { slug: edition.slug, title: edition.title } : null, ...data };
}

async function seriesFor(req: Req, reply: FastifyReply): Promise<Loose> {
  await requireAuth(req, reply);
  const found = SLUG.test(String(req.params.series || '')) ? await prisma.eventSeries.findUnique({ where: { slug: req.params.series } }) : null;
  if (!found) throw notFound();
  return found;
}
const fail = (err: unknown) => {
  if (err instanceof L.LevelError || err instanceof S.StructureError || err instanceof InheritError) return { ok: false, danger: say(err.message, err instanceof S.StructureError ? err.params : {}) };
  throw err;
};
async function levelFor(req: Req, reply: FastifyReply) {
  const sr = await seriesFor(req, reply);
  if (sr.deletedAt) throw notFound();
  const edition = req.params.edition ? await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.params.edition), deletedAt: null } }) : null;
  if (req.params.edition && !edition) throw notFound();
  if (!(edition ? await L.canRunEdition(req, edition) : await L.canRunSeries(req, sr.id))) throw forbidden();
  return { sr, edition, level: edition ? { editionId: edition.id } : { seriesId: sr.id } };
}

export default async function seriesRoutes(app: FastifyInstance) {
  app.get<{ Params: Loose }>('/series/:series/:edition/statistics/impact', async (req, reply) => {
    const ed = await prisma.edition.findFirst({ where: { slug: String(req.params.edition), deletedAt: null, visibility: { not: 'private' }, series: { slug: String(req.params.series), deletedAt: null, visibility: { not: 'private' } } }, select: { id: true, startDate: true } });
    if (!ed) throw notFound();
    const evs = await prisma.contest.findMany({ where: { editionId: ed.id, deletedAt: null, visibility: 'public', status: { not: 'draft' } }, select: { id: true, startDate: true } });
    const since = ed.startDate || evs.map((e) => e.startDate).filter(Boolean).sort((a, b) => +a! - +b!)[0] || null;
    reply.header('Cache-Control', 'private, max-age=600');
    return evs.length ? impactFor(evs.map((e) => e.id), since) : { articles: 0 };
  });

  const trackNumbers = async (req: Req, reply: FastifyReply) => {
    await requireAuth(req, reply);
    const sr = await prisma.eventSeries.findFirst({ where: { slug: String(req.params.series), deletedAt: null } });
    if (!sr) throw notFound();
    const edition = req.params.edition ? await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.params.edition), deletedAt: null } }) : null;
    if (req.params.edition && !edition) throw notFound();
    if (!(edition ? await L.canRunEdition(req, edition) : await L.canRunSeries(req, sr.id))) throw forbidden();
    const list = await withNumbers(await prisma.tracker.findMany({ where: { level: edition ? 'edition' : 'series', levelId: edition ? edition.id : sr.id }, orderBy: { id: 'asc' } }));
    const out: Loose = {};
    for (const x of list) {
      const d = x.data || {};
      out[x.id] = x.failed ? { failed: true } : x.pending ? { pending: true } : { name: d.name || null, umbrella: x.kind === 'feather' ? !!d.umbrella : x.kind === 'fountain' ? false : null, participants: d.participants, articles: d.articles, accepted: d.accepted };
    }
    reply.header('Cache-Control', 'no-store');
    return out;
  };
  app.get('/series/:series/track/numbers', (req, reply) => trackNumbers(req as Req, reply));
  app.get('/series/:series/:edition/track/numbers', (req, reply) => trackNumbers(req as Req, reply));

  app.get<{ Querystring: Loose }>('/series-resolve', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const found = await resolveLevel(req as Req, reply, String(req.query.path || ''));
    if (!found) throw notFound();
    return found;
  });

  app.get('/series-list', async (req) => {
    const all = await L.listAll();
    const manager = req.permissions.has('manageAnyEvent');
    const shown = all.filter((sr) => manager || (sr.visibility === 'public' && sr.status !== 'draft'));
    const edIds = shown.flatMap((sr) => sr.editions.filter((e) => manager || e.visibility !== 'private').map((e) => e.id));
    const events = edIds.length ? await prisma.contest.findMany({ where: { editionId: { in: edIds }, deletedAt: null, ...(manager ? {} : { visibility: 'public', status: { not: 'draft' } }) }, select: { id: true, editionId: true, status: true, startDate: true, endDate: true } }) : [];
    const subs = events.length ? await prisma.submission.groupBy({ by: ['contestId', 'participantId'], where: { contestId: { in: events.map((c) => c.id) }, status: { not: 'withdrawn' } }, _count: { _all: true } }) : [];
    const now = new Date();
    const list = shown.map((sr) => {
      const mine = new Set(sr.editions.map((e) => e.id));
      const evs = events.filter((c) => mine.has(c.editionId as number));
      const evIds = new Set(evs.map((c) => c.id));
      const rows = subs.filter((r) => evIds.has(r.contestId));
      const seen = sr.editions.filter((e) => manager || (e.status !== 'draft' && e.visibility !== 'private'));
      const years = seen.map((e) => {
        const own = evs.filter((c) => c.editionId === e.id);
        const state = e.status === 'draft' ? 'draft'
          : own.some((c) => c.status === 'active' && (!c.startDate || c.startDate <= now) && (!c.endDate || c.endDate >= now)) ? 'active'
            : own.some((c) => c.status !== 'draft' && c.startDate && c.startDate > now) ? 'upcoming' : 'completed';
        return { slug: e.slug, label: e.identifier || (e.year ? String(e.year) : e.slug), state };
      }).reverse().slice(-5);
      return {
        slug: sr.slug, title: sr.title, shortDescription: sr.shortDescription, logoUrl: sr.logoUrl, status: sr.status, visibility: sr.visibility,
        orgs: organizers.entriesOf(sr.organizingCommunity).map((e) => e.name), years, moreYears: Math.max(0, seen.length - 5), editionCount: seen.length,
        entries: rows.reduce((n, r) => n + r._count._all, 0), people: new Set(rows.map((r) => r.participantId)).size,
      };
    });
    return { list, manager };
  });

  app.get<{ Params: Loose; Querystring: Loose }>('/series/:series/new-edition', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (sr.deletedAt) throw notFound();
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    const list = await prisma.edition.findMany({ where: { seriesId: sr.id, deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { year: 'desc' }, { slug: 'desc' }], select: { id: true, slug: true, identifier: true, title: true, _count: { select: { events: { where: { deletedAt: null } } } } } });
    const from = list.find((e) => e.slug === req.query.from) || list.find((e) => e._count.events) || list[0] || null;
    const fromEvents = from ? await prisma.contest.findMany({ where: { editionId: from.id, deletedAt: null }, select: { id: true, title: true, status: true, wikis: { select: { wiki: true }, take: 3 } }, orderBy: [{ startDate: 'asc' }, { id: 'asc' }] }) : [];
    const takenYears = list.map((e) => (/^\d{4}$/.test(e.slug) ? Number(e.slug) : 0)).filter(Boolean);
    const next1 = takenYears.length ? String(Math.max(...takenYears) + 1) : '';
    const direct = await prisma.contest.findMany({ where: { seriesId: sr.id, deletedAt: null }, select: { startDate: true }, orderBy: { startDate: 'asc' } });
    const directYear = direct.length && direct[0].startDate ? String(new Date(direct[0].startDate).getUTCFullYear()) : '';
    return {
      sr: { slug: sr.slug, title: sr.title }, list, from, fromEvents, COPY_PARTS: S.COPY_PARTS,
      method: req.query.method === 'copy' && from ? 'copy' : 'blank',
      suggested: next1 || (!list.length && directYear) || String(new Date().getFullYear()), directCount: direct.length,
    };
  });

  const copyArgs = async (sr: Loose, b: Loose) => {
    const list = (v: unknown) => ([] as unknown[]).concat(v ?? []);
    const source = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(b.from || ''), deletedAt: null } });
    if (!source) throw new S.StructureError('Choose the edition to copy.');
    const parts = list(b.parts).map(String).filter((k) => S.ALL_PARTS.includes(k));
    const years = Math.max(0, Math.min(10, Number.parseInt(b.years, 10) || 0));
    const eventIds = b.eventPick ? list(b.eventIds).map(Number).filter(Number.isInteger) : null;
    return { source, args: { edition: source, slug: b.edition, title: b.title, years, parts, eventIds } };
  };
  app.post<{ Params: Loose; Body: Loose }>('/series/:series/new-edition/preview', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (sr.deletedAt) throw notFound();
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    try {
      const { args } = await copyArgs(sr, req.body || {});
      const plan = await S.copyPlan(args);
      const wl = await wikiLocalFor(languageFor(req));
      return { ok: true, plan: { ...plan, partLabels: plan.parts.map((k) => S.COPY_PARTS[k]), events: plan.events.map((e) => ({ ...e, wikis: e.wikis.map((w) => ({ wiki: w, label: wl(w) })) })) } };
    } catch (err) { return fail(err); }
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/new-edition', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (sr.deletedAt) throw notFound();
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    const b = req.body || {};
    try {
      if (b.method === 'copy') {
        const { source, args } = await copyArgs(sr, b);
        let dates: S.CopyDates | null = null;
        try { dates = b.dates ? JSON.parse(String(b.dates)) : null; } catch { throw new S.StructureError('A date is not valid.'); }
        const edition = await S.copyEdition({ ...args, actorId: req.user!.id, dates: dates && typeof dates === 'object' ? dates : null });
        if (!req.permissions.has('approveEvents')) await prisma.edition.update({ where: { id: edition.id }, data: { approval: 'pending' } });
        return { ok: true, success: say('Edition created from {from}. Check its dates and settings before publishing.', { from: source.identifier || source.slug }), to: `/series/${sr.slug}/${edition.slug}` };
      }
      const edition = await L.createEdition({ actorId: req.user!.id, series: sr, slug: b.edition, title: b.title, startDate: L.day(b.startDate), endDate: L.day(b.endDate, true) });
      if (!b.moveDirect) return { ok: true, success: say('Edition created. Add its event next.'), to: `/series/${sr.slug}/${edition.slug}` };
      const failed: string[] = [];
      for (const ev of await prisma.contest.findMany({ where: { seriesId: sr.id, deletedAt: null }, orderBy: { id: 'asc' } })) {
        try { await S.moveEvent({ actorId: req.user!.id, contest: ev, target: { editionId: edition.id } }); } catch (err) {
          if (!(err instanceof S.StructureError)) throw err;
          failed.push(`${ev.title}: ${err.message}`);
        }
      }
      return { ok: true, success: say('Edition created.'), ...(failed.length && { danger: failed.join(' · ') }), to: `/series/${sr.slug}/${edition.slug}` };
    } catch (err) { return fail(err); }
  });

  app.post<{ Body: Loose }>('/series', async (req, reply) => {
    await requireAuth(req, reply);
    if (!req.permissions.has('importEvents')) throw forbidden();
    try {
      const created = await L.createSeries({ actorId: req.user!.id, slug: req.body?.slug, title: req.body?.title, description: req.body?.description });
      return { ok: true, success: say('Series created. Create its first edition with “Part of” set to it.'), to: `/${created.slug}` };
    } catch (err) {
      if (err instanceof L.LevelError) return { ok: false, errors: { [err.field || 'title']: err.message } };
      throw err;
    }
  });

  app.get<{ Querystring: Loose }>('/address', async (req, reply) => {
    await requireAuth(req, reply);
    const slug = String(req.query.slug || '').trim().toLowerCase();
    const bad = !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug) || slug.length > (req.query.kind === 'series' ? 40 : 80);
    reply.header('Cache-Control', 'no-store');
    if (req.query.kind !== 'series') return eventAddress(req.query, slug, bad);
    const taken = !bad && (L.RESERVED.has(slug) || (await prisma.eventSeries.findUnique({ where: { slug }, select: { id: true } })) || (await prisma.contest.findFirst({ where: { path: `/${slug}` }, select: { id: true } })));
    return { free: !bad && !taken, path: `/${slug}`, reason: bad ? 'form' : taken ? 'taken' : '' };
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/update', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    const { _csrf, back, ...fields } = req.body || {}; // eslint-disable-line @typescript-eslint/no-unused-vars
    try { await L.updateSeries({ actorId: req.user!.id, series: sr, body: fields }); } catch (err) { return fail(err); }
    return { ok: true, success: say('Saved.') };
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/:edition/update', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.params.edition), deletedAt: null } });
    if (!edition) throw notFound();
    if (!(await L.canRunEdition(r, edition))) throw forbidden();
    const b = req.body || {};
    try {
      const title = String(b.title || '').trim().slice(0, 200);
      if (!title) throw new L.LevelError('Give the edition a title.');
      const startDate = L.day(b.startDate);
      const endDate = L.day(b.endDate, true);
      if (startDate && endDate && endDate < startDate) throw new L.LevelError('The end date must be after the start date.');
      const data: Loose = { title, description: String(b.description || '').trim().slice(0, 2000), startDate, endDate };
      if (b.identifier !== undefined) data.identifier = String(b.identifier).trim().slice(0, 100) || edition.slug;
      if (b.cycleType !== undefined) data.cycleType = ['annual', 'season', 'phase', 'special', 'other'].includes(b.cycleType) ? b.cycleType : null;
      if (b.year !== undefined) { const y = Number.parseInt(b.year, 10); data.year = Number.isInteger(y) && y >= 1900 && y <= 2200 ? y : null; }
      if (b.logoUrl !== undefined) { const u = String(b.logoUrl).trim().slice(0, 1000); data.logoUrl = /^https:\/\//.test(u) ? u : null; }
      if (b.bannerUrl !== undefined) { const u = String(b.bannerUrl).trim().slice(0, 1000); data.bannerUrl = /^https:\/\//.test(u) ? u : null; }
      if (b.prizes !== undefined) data.prizes = JSON.stringify(L.parsePrizes(b.prizes));
      const groups = organizers.textFromForm(b);
      if (groups !== undefined) data.organizingCommunity = groups;
      if (b.visibility !== undefined) data.visibility = ['public', 'unlisted', 'private'].includes(b.visibility) ? b.visibility : 'public';
      if (b.status !== undefined && ['draft', 'planned', 'upcoming', 'active', 'completed', 'cancelled'].includes(b.status) && edition.status !== 'archived') data.status = b.status;
      const newSlug = String(b.slug || '').trim().toLowerCase();
      let moved = '';
      if (newSlug && newSlug !== edition.slug) {
        if (!/^[a-z0-9][a-z0-9-]{0,19}$/.test(newSlug) || eventContext.SERIES_RESERVED.has(newSlug)) throw new L.LevelError('Give the edition a short address, such as 2026.');
        if (await prisma.seriesSlug.findUnique({ where: { seriesId_slug: { seriesId: sr.id, slug: newSlug } } })) throw new L.LevelError(`/${sr.slug}/${newSlug} is taken.`);
        if (data.identifier === edition.slug) data.identifier = newSlug;
        if (title.includes(edition.slug)) data.title = title.split(edition.slug).join(newSlug);
        if (/^\d{4}$/.test(newSlug) && data.identifier === newSlug) data.year = Number(newSlug);
        await prisma.$transaction(async (tx) => {
          await tx.edition.update({ where: { id: edition.id }, data: { slug: newSlug } });
          await tx.seriesSlug.updateMany({ where: { editionId: edition.id }, data: { slug: newSlug } });
          for (const ev of await tx.contest.findMany({ where: { editionId: edition.id, deletedAt: null }, select: { id: true } })) await eventsLib.syncPath(ev.id, tx);
        });
        moved = newSlug;
      }
      await prisma.edition.update({ where: { id: edition.id }, data });
      await audit.record({ actorId: req.user!.id, action: 'edition.updated', entityType: 'Edition', entityId: edition.id, details: { title, ...(moved && { from: edition.slug, to: moved }) } });
      if (moved) return { ok: true, success: say('Saved.'), to: `/series/${sr.slug}/${moved}${b.back === 'statistics' ? '/statistics' : '/settings'}` };
    } catch (err) { return fail(err); }
    return { ok: true, success: say('Saved.') };
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/order', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    const b = req.body || {};
    const kind = b.kind === 'event' ? 'event' : 'edition';
    const id = Number(b.id);
    const where = { seriesId: sr.id, deletedAt: null };
    const list = kind === 'event'
      ? await prisma.contest.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { startDate: 'desc' }], select: { id: true, featured: true } })
      : await prisma.edition.findMany({ where, orderBy: [{ sortOrder: 'asc' }, { year: 'desc' }, { slug: 'desc' }], select: { id: true, featured: true } });
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw notFound();
    await prisma.$transaction(async (tx) => {
      const m: Loose = kind === 'event' ? tx.contest : tx.edition;
      if (b.action === 'feature') {
        const on = !list[i].featured;
        await m.updateMany({ where, data: { featured: false } });
        if (on) await m.update({ where: { id }, data: { featured: true } });
      } else {
        const j = b.action === 'up' ? i - 1 : i + 1;
        if (j >= 0 && j < list.length) [list[i], list[j]] = [list[j], list[i]];
        for (let k = 0; k < list.length; k += 1) await m.update({ where: { id: list[k].id }, data: { sortOrder: k + 1 } });
      }
    });
    await audit.record({ actorId: req.user!.id, action: `series.${b.action === 'feature' ? 'featured' : 'reordered'}`, entityType: 'EventSeries', entityId: sr.id, details: { kind, id } });
    return { ok: true };
  });

  async function peopleScope(req: Req, reply: FastifyReply) {
    const sr = await seriesFor(req, reply);
    const eds = await prisma.edition.findMany({ where: { seriesId: sr.id, deletedAt: null }, select: { id: true, slug: true, seriesId: true } });
    const runsSeries = await L.canRunSeries(req, sr.id);
    const editionIds: number[] = [];
    for (const e of eds) if (runsSeries || (await L.canRunEdition(req, e))) editionIds.push(e.id);
    if (!runsSeries && !editionIds.length) throw forbidden();
    return { sr, runsSeries, editionIds };
  }
  app.post<{ Params: Loose; Body: Loose }>('/series/:series/people', async (req, reply) => {
    const { sr, runsSeries, editionIds } = await peopleScope(req as Req, reply);
    const b = req.body || {};
    const editionId = Number(b.editionId) || null;
    if (editionId ? !editionIds.includes(editionId) : !runsSeries) return { ok: false, danger: say("You can't give roles there.") };
    if (!L.ROLES.includes(b.role)) return { ok: false, danger: say('Choose a role.') };
    const user = await userDirectory.findOrImport(String(b.username || '')).catch(() => null);
    if (!user) return { ok: false, danger: say('No Wikimedia user has that name.') };
    const level = editionId ? { editionId } : { seriesId: sr.id };
    const where = { userId: user.id, role: b.role, seriesId: editionId ? null : sr.id, editionId };
    const existing = await prisma.scopeRole.findFirst({ where });
    const children = b.appliesToChildren === 'on' || b.appliesToChildren === true;
    if (existing) await prisma.scopeRole.update({ where: { id: existing.id }, data: { appliesToChildren: children } });
    else await prisma.scopeRole.create({ data: { ...where, appliesToChildren: children, assignedById: req.user!.id } });
    if (!existing && user.id !== req.user!.id) {
      const lvl: Loose | null = editionId ? await prisma.edition.findUnique({ where: { id: editionId }, include: { series: true } }) : sr;
      const link = editionId ? `/${lvl!.series.slug}/${lvl!.slug}` : `/${sr.slug}`;
      const msg: Record<string, string> = { organizer: 'You were made an organizer of {name}.', member: 'You were added to the team of {name}.' };
      await notification.notify(user.id, { kind: 'role.given', message: msg[b.role], params: { name: lvl!.title }, link });
    }
    await audit.record({ actorId: req.user!.id, action: 'scopeRole.grant', entityType: level.seriesId ? 'EventSeries' : 'Edition', entityId: level.seriesId || level.editionId, details: { user: user.username, role: b.role, appliesToChildren: children } });
    return { ok: true, success: say('Role given.') };
  });
  app.post<{ Params: Loose; Body: Loose }>('/series/:series/people/:id/remove', async (req, reply) => {
    const { sr, runsSeries, editionIds } = await peopleScope(req as Req, reply);
    const row = await prisma.scopeRole.findFirst({ where: { id: Number(req.params.id), OR: [{ seriesId: runsSeries ? sr.id : -1 }, { editionId: { in: editionIds } }] }, include: { user: true } });
    if (!row) return { ok: false, danger: say('That role is not on this series.') };
    await prisma.scopeRole.delete({ where: { id: row.id } });
    await audit.record({ actorId: req.user!.id, action: 'scopeRole.revoke', entityType: row.seriesId ? 'EventSeries' : 'Edition', entityId: row.seriesId || row.editionId, details: { user: row.user.username, role: row.role } });
    return { ok: true, success: say('Role removed.') };
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/:edition/invite', { config: { rateLimit: { max: 5, timeWindow: 60 * 1000 } } }, async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    const edition = await prisma.edition.findFirst({ where: { seriesId: sr.id, slug: String(req.params.edition), deletedAt: null } });
    if (!edition) throw notFound();
    if (!(await L.canRunEdition(r, edition))) throw forbidden();
    const all = await L.summary(sr.id, { drafts: true, totals: false });
    const chrono = [...all].sort((a, b) => L.when(a) - L.when(b));
    const i = chrono.findIndex((e) => e.id === edition.id);
    const prev = i > 0 ? chrono[i - 1] : null;
    if (!prev) return { ok: true, warning: say('There is no earlier edition.') };
    const prevIds = prev.events.map((ev: Loose) => ev.id);
    const who = req.body?.who;
    const roles = who === 'reviewers' ? ['jury'] : who === 'both' ? ['participant', 'jury'] : ['participant'];
    const fromEntries = roles.includes('participant') && prevIds.length ? (await prisma.submission.findMany({ where: { contestId: { in: prevIds }, status: { not: 'withdrawn' } }, distinct: ['participantId'], select: { participantId: true } })).map((x) => x.participantId) : [];
    const fromRoles = prevIds.length ? (await prisma.contestMembership.findMany({ where: { contestId: { in: prevIds }, role: { in: roles }, status: 'active' }, select: { userId: true } })).map((x) => x.userId) : [];
    const ids = [...new Set([...fromEntries, ...fromRoles])].filter((id) => id !== req.user!.id);
    const target = await prisma.contest.findFirst({ where: { editionId: edition.id, deletedAt: null }, orderBy: { startDate: 'asc' }, select: { id: true, path: true } });
    await notification.notify(ids, { kind: 'edition.invite', message: '{edition} has started. You took part in the last edition; join again!', params: { edition: edition.title }, link: target?.path || `/${sr.slug}/${edition.slug}`, contestId: target?.id || null });
    await audit.record({ actorId: req.user!.id, action: 'edition.invited', entityType: 'Edition', entityId: edition.id, details: { from: prev.id, people: ids.length, who: who || 'participants' } });
    return { ok: true, success: say('{n} people from {edition} were told.', { n: ids.length, edition: prev.identifier || prev.slug }) };
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/settings', async (req, reply) => {
    const { sr, runsSeries, editionIds } = await peopleScope(req as Req, reply);
    const b = req.body || {};
    const editionId = Number(b.editionId) || null;
    if (editionId ? !editionIds.includes(editionId) : !runsSeries) return { ok: false, danger: say("You can't change settings there.") };
    try {
      const { changed, events, offered } = await setRule({ actorId: req.user!.id, level: editionId ? { editionId } : { seriesId: sr.id }, key: String(b.key || ''), value: b.value, mode: String(b.mode || '') });
      if (offered) return { ok: true, success: say('Saved. {changed} of {events} events below changed; {offered} already under way were offered the update.', { changed, events, offered }) };
      return { ok: true, success: say('Saved. {changed} of {events} events below changed.', { changed, events }) };
    } catch (err) { return fail(err); }
  });
  app.post<{ Params: Loose; Body: Loose }>('/series/:series/settings/:id/remove', async (req, reply) => {
    const { sr, runsSeries, editionIds } = await peopleScope(req as Req, reply);
    try {
      await removeRule({ actorId: req.user!.id, id: Number(req.params.id), seriesId: runsSeries ? sr.id : -1, editionIds });
      return { ok: true, success: say('Removed. Events below keep their current values as their own.') };
    } catch (err) { return fail(err); }
  });

  const trackAdd = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    const level = edition ? 'edition' : 'series';
    const levelId = edition ? edition.id : sr.id;
    const list = (v: unknown) => (Array.isArray(v) ? v : [v]).map((x) => String(x ?? ''));
    const b = req.body || {};
    const kinds = list(b.kind); const cats = list(b.category);
    const items = list(b.code).flatMap((box, i) => box.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => ({ line, picked: kinds[i], boxCat: cats[i] }))).slice(0, 50);
    if (!items.length) return { ok: false, danger: say('Nothing to track: add a link.') };
    const failed: string[] = [];
    let done = 0;
    for (const { line, picked, boxCat } of items) {
      const chosen = ['fountain', 'feather', 'dashboard', 'campwiz'].includes(picked) ? picked : 'fountain';
      const [link, cat] = line.split('|').map((x) => x.trim());
      const kind = /campwiz/i.test(link) || cat ? 'campwiz' : /outreachdashboard/i.test(link) ? 'dashboard' : /feather\.toolforge/i.test(link) ? 'feather' : /fountain\.toolforge/i.test(link) ? 'fountain' : chosen;
      const code = kind === 'dashboard' && /^https?:/.test(link) ? trackOf(link)?.code || link : link;
      try { await S.addTracker({ level, levelId, kind, code, category: cat || (kind === 'campwiz' ? String(boxCat || '').trim() : ''), actorId: req.user!.id }); done += 1; } catch (e) {
        if (!(e instanceof S.StructureError)) throw e;
        failed.push(`${link}: ${e.message}`);
      }
    }
    return { ok: done > 0, ...(done && { success: say('Tracking; nothing is copied.') }), ...(failed.length && { danger: failed.join(' · ') }) };
  };
  const trackRemove = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    await prisma.tracker.deleteMany({ where: { id: Number(req.params.id), level: edition ? 'edition' : 'series', levelId: edition ? edition.id : sr.id } });
    return { ok: true, success: say('Stopped tracking.') };
  };
  app.post('/series/:series/track', (req, reply) => trackAdd(req as Req, reply));
  app.post('/series/:series/:edition/track', (req, reply) => trackAdd(req as Req, reply));
  app.post('/series/:series/track/:id/remove', (req, reply) => trackRemove(req as Req, reply));
  app.post('/series/:series/:edition/track/:id/remove', (req, reply) => trackRemove(req as Req, reply));

  const archiving = (on: boolean) => async (req: Req, reply: FastifyReply) => {
    const { level } = await levelFor(req, reply);
    try {
      if (on) await S.archive({ actorId: req.user!.id, level });
      else await S.unarchive({ actorId: req.user!.id, level });
    } catch (err) { return fail(err); }
    return { ok: true, success: say(on ? 'Archived.' : 'Taken out of the archive.') };
  };
  app.post('/series/:series/archive', (req, reply) => archiving(true)(req as Req, reply));
  app.post('/series/:series/unarchive', (req, reply) => archiving(false)(req as Req, reply));
  app.post('/series/:series/:edition/archive', (req, reply) => archiving(true)(req as Req, reply));
  app.post('/series/:series/:edition/unarchive', (req, reply) => archiving(false)(req as Req, reply));

  const deleting = async (req: Req, reply: FastifyReply) => {
    const { sr, edition, level } = await levelFor(req, reply);
    if (!req.permissions.has('deleteAnything')) throw forbidden();
    const b = (req.body || {}) as Loose;
    const all = b.all === '1';
    const slug = edition ? edition.slug : sr.slug;
    if (all && String(b.confirmation || '').trim() !== slug) return { ok: false, danger: say('Type the address exactly to confirm.') };
    try { await S.deleteLevel({ actorId: req.user!.id, level, withEvents: all }); } catch (err) { return fail(err); }
    return edition ? { ok: true, success: say('Edition deleted.'), to: `/${sr.slug}` } : { ok: true, success: say('Series deleted.'), to: '/series' };
  };
  app.post('/series/:series/delete', (req, reply) => deleting(req as Req, reply));
  app.post('/series/:series/:edition/delete', (req, reply) => deleting(req as Req, reply));

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/detach', async (req, reply) => {
    const r = req as Req;
    const sr = await seriesFor(r, reply);
    if (!(await L.canRunSeries(r, sr.id))) throw forbidden();
    const contest = await prisma.contest.findFirst({ where: { id: Number(req.body?.eventId) || -1, deletedAt: null, OR: [{ seriesId: sr.id }, { editionOf: { seriesId: sr.id } }] } });
    if (!contest) throw notFound();
    try {
      const moved = await S.moveEvent({ actorId: req.user!.id, contest, target: req.body?.to === 'series' ? { seriesId: sr.id } : {} });
      return { ok: true, success: say('The event is now at {path}.', { path: moved.path }) };
    } catch (err) { return fail(err); }
  });

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/:edition/feather/:what', async (req, reply) => {
    const { edition } = await levelFor(req as Req, reply);
    if (!edition) throw notFound();
    const what = String(req.params.what);
    if (!edition.featherCode) return { ok: true };
    const actorId = req.user!.id;
    if (what === 'sync') {
      feather.syncUmbrella(edition.id, { actorId }).catch((err) => console.warn('Feather umbrella: ' + (err as Error).message));
      return { ok: true, success: say('Looking for new contests under the umbrella; reload in a minute.') };
    }
    if (what === 'unlink') {
      await feather.unlinkUmbrella({ actorId, editionId: edition.id });
      return { ok: true, success: say('No longer following the umbrella. Its events stay, with their sync off.') };
    }
    if (what !== 'auto') throw notFound();
    const on = req.body?.on === '1';
    await feather.setUmbrellaAuto({ actorId, editionId: edition.id, on });
    return { ok: true, success: say(on ? 'Sync with Feather is on.' : 'Sync with Feather is off. Everything brought in stays.') };
  });

  const fountainSync = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    const r = await fountain.syncLevel({ actorId: req.user!.id, ...(edition ? { editionId: edition.id } : { seriesId: sr.id }) });
    return { ok: true, success: say('Updating {n} from Fountain. It takes a few minutes; reload to see the numbers.', { n: r.wikis }) };
  };
  app.post('/series/:series/fountain-sync', (req, reply) => fountainSync(req as Req, reply));
  app.post('/series/:series/:edition/fountain-sync', (req, reply) => fountainSync(req as Req, reply));

  app.post<{ Params: Loose; Body: Loose }>('/series/:series/:edition/fountain', async (req, reply) => {
    await requireAuth(req, reply);
    if (!req.permissions.has('importEvents')) throw forbidden();
    const { sr, edition } = await levelFor(req as Req, reply);
    if (!edition) throw notFound();
    const type = ['writing', 'editathon'].includes(req.body?.type) ? String(req.body.type) : 'writing';
    const lines = String(req.body?.code || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 50);
    let done = 0; let held = 0; const failed: string[] = [];
    const { t } = i18n.helpers(languageFor(req), dictionary(languageFor(req)), viewerZone(req));
    for (const line of lines) {
      const [link, cat] = line.split('|').map((x) => x.trim());
      try {
        if (!/feather/i.test(link) && (/campwiz/i.test(link) || cat)) throw new S.StructureError('CampWiz is tracked in the tracking box.');
        const r = await imports.importLink(req, { source: /feather/i.test(link) ? 'feather' : 'fountain', input: link, type, placement: { slug: sr.slug, edition: edition.slug, title: sr.title } });
        held += r.held; done += 1;
      } catch (e) {
        if (!imports.isImportError(e) && !(e instanceof S.StructureError)) throw e;
        failed.push(`${link}: ${t((e as Error).message)}`);
      }
    }
    return {
      ok: done > 0, ...(done && { success: say('{n} added.', { n: done }) }), ...(held && { warning: say(approvals.WAITS) }),
      ...(failed.length && { danger: failed.join(' · ') }),
    };
  });

  const trackImport = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    const level = edition ? 'edition' : 'series'; const levelId = edition ? edition.id : sr.id;
    const tr = await prisma.tracker.findFirst({ where: { id: Number(req.params.id), level, levelId, kind: 'fountain' } });
    if (!tr) return { ok: false, danger: say('Only a Fountain editathon can be imported.') };
    try {
      const r = await imports.importLink(req, { source: 'fountain', input: tr.code, type: 'writing', placement: { slug: sr.slug, edition: edition ? edition.slug : null, title: sr.title } });
      await prisma.tracker.deleteMany({ where: { id: tr.id, level, levelId } });
      return { ok: true, success: say('Imported from Fountain.'), ...(r.held && { warning: say(approvals.WAITS) }) };
    } catch (e) {
      if (!imports.isImportError(e)) throw e;
      return { ok: false, danger: say((e as Error).message) };
    }
  };
  app.post('/series/:series/track/:id/import', (req, reply) => trackImport(req as Req, reply));
  app.post('/series/:series/:edition/track/:id/import', (req, reply) => trackImport(req as Req, reply));
  const STATE: Record<string, string> = { active: 'running', published: 'upcoming', upcoming: 'upcoming', submission_closed: 'closing', under_review: 'closing', paused: 'closing', completed: 'finished', archived: 'archived', cancelled: 'cancelled', draft: 'draft' };
  const ENDED = ['submission_closed', 'under_review', 'completed'];
  const belowOf = (sr: Loose, edition: Loose | null) => ({ deletedAt: null, ...(edition ? { editionId: edition.id } : { OR: [{ seriesId: sr.id }, { editionOf: { seriesId: sr.id } }] }) });
  const levelEvents2 = async (sr: Loose, edition: Loose | null) => {
    const list = await prisma.contest.findMany({ where: belowOf(sr, edition), select: { id: true, title: true, status: true, resultsPublishedAt: true, settings: true } });
    return list.map((c: Loose) => ({ ...c, locked: eventContext.reviewsLocked(c, c.settings), auto: eventContext.resultsMode(c.settings) === 'always' })) as Loose[];
  };
  const pick = (list: Loose[], what: string) => list.filter((c) => {
    if (what === 'publish') return !c.resultsPublishedAt && ENDED.includes(c.status);
    if (what === 'hide') return !!c.resultsPublishedAt && c.status !== 'archived';
    if (what === 'lock') return !!c.resultsPublishedAt && !c.auto && !c.locked && c.status !== 'archived';
    if (what === 'reopen') return c.locked && c.status !== 'archived';
    return false;
  });
  const controlsView = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    const list = await levelEvents2(sr, edition);
    const status: Record<string, number> = {};
    for (const c of list) { const k = STATE[c.status] || 'other'; status[k] = (status[k] || 0) + 1; }
    const wikis = await prisma.contestWiki.findMany({ where: { contest: belowOf(sr, edition), OR: [{ fountainCode: { not: '' } }, { featherCode: { not: '' } }] }, select: { fountainCode: true, featherCode: true, fountainAuto: true, featherAuto: true, fountainTrackOnly: true, featherTrackOnly: true } });
    const linked = wikis.filter((w) => (w.fountainCode && !w.fountainTrackOnly) || (w.featherCode && !w.featherTrackOnly));
    const on = linked.filter((w) => (w.fountainCode ? w.fountainAuto : w.featherAuto)).length;
    const lvl = edition || sr;
    return {
      events: list.length, status,
      sync: { fountain: linked.filter((w) => w.fountainCode).length, feather: linked.filter((w) => w.featherCode && !w.fountainCode).length, on, total: linked.length },
      results: { publish: pick(list, 'publish').length, hide: pick(list, 'hide').length, lock: pick(list, 'lock').length, reopen: pick(list, 'reopen').length, out: list.filter((c) => c.resultsPublishedAt).length },
      archived: lvl.status === 'archived',
      canDelete: req.permissions.has('deleteAnything'),
    };
  };
  app.get('/series/:series/controls', (req, reply) => controlsView(req as Req, reply));
  app.get('/series/:series/:edition/controls', (req, reply) => controlsView(req as Req, reply));
  const controlsAct = async (req: Req, reply: FastifyReply) => {
    const { sr, edition } = await levelFor(req, reply);
    const what = String(req.params.what);
    const actorId = req.user!.id;
    if (what === 'sync') {
      const f = await fountain.syncLevel({ actorId, ...(edition ? { editionId: edition.id } : { seriesId: sr.id }) });
      const rows = await prisma.contestWiki.findMany({ where: { featherCode: { not: '' }, featherTrackOnly: false, fountainCode: '', contest: belowOf(sr, edition) } });
      (async () => { for (const row of rows) await feather.sync(row, { actorId }).catch(() => null); })().catch(() => null);
      return { ok: true, success: say('Updating {n} from Fountain and Feather. It takes a few minutes; reload to see the numbers.', { n: f.wikis + rows.length }) };
    }
    if (what === 'auto-on' || what === 'auto-off') {
      const on = what === 'auto-on';
      const where = { contest: belowOf(sr, edition) };
      const a = await prisma.contestWiki.updateMany({ where: { ...where, fountainCode: { not: '' }, fountainTrackOnly: false }, data: { fountainAuto: on } });
      const b = await prisma.contestWiki.updateMany({ where: { ...where, featherCode: { not: '' }, featherTrackOnly: false, fountainCode: '' }, data: { featherAuto: on } });
      if (!on) await reviewIfUnsynced();
      await audit.record({ actorId, action: on ? 'level.syncHourly' : 'level.syncByHand', entityType: edition ? 'Edition' : 'EventSeries', entityId: edition ? edition.id : sr.id, details: { wikis: a.count + b.count } } as never);
      return { ok: true, success: say(on ? 'Every linked wiki updates every hour.' : 'Linked wikis update only when you ask.') };
    }
    if (!['publish', 'hide', 'lock', 'reopen'].includes(what)) throw notFound();
    const list = pick(await levelEvents2(sr, edition), what);
    if (!list.length) return { ok: false, warning: say('No event here needs this.') };
    for (const c of list) {
      if (what === 'publish' || what === 'hide') {
        await evControls.setResultsPublished({ actorId, contest: c, published: what === 'publish' });
        if (what === 'publish') await resultsCopy.save({ subject: req.subject, contestId: c.id, actorId }).catch((err) => req.log.error({ err }, 'results copy not saved'));
      } else await evControls.setReviewsOpen({ actorId, contest: c, open: what === 'reopen' });
    }
    const msg: Record<string, string> = { publish: 'Results published in {n} events.', hide: 'Results hidden again in {n} events.', lock: 'Reviews locked in {n} events.', reopen: 'Reviews reopened in {n} events.' };
    return { ok: true, success: say(msg[what], { n: list.length }) };
  };
  app.post('/series/:series/controls/:what', (req, reply) => controlsAct(req as Req, reply));
  app.post('/series/:series/:edition/controls/:what', (req, reply) => controlsAct(req as Req, reply));
}
