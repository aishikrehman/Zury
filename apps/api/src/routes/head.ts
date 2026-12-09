// The header on top of every event page, worked out here, ready to show: its tabs, buttons, menus, dates,
// wikis and the "Manage" window. The event's full settings are read on the server and only
// what the header shows goes out. Text goes as English keys (the page translates them); figures and
// dates go raw (the page formats them).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { eventTypes, membership, organizers } from '@zury/core';
import { prisma } from '@zury/db';
import { byId, type EventContext } from '../event';
import { HttpError } from '../auth';
import * as features from '../features';
import { languageFor } from './shell';
import { eventProject, calLinks, CONTEST_TYPES, CONTEST_STATUSES, wikiLocalFor } from '../eventLook';

type Loose = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const json = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };
const CLOSED = ['completed', 'archived', 'cancelled'];

export interface HeadOptions {
  user: Loose | null;
  features: Loose;
  lang: string;
  site: string; // this server's address, for the calendar links
  active: string; // the page's tab
  path: string; // the page's address (forms come back to it)
  eligible?: boolean; // the overview page's join check
}

type Tab = { key: string; label: string; href: string; icon: string; team: boolean };
type MoreItem = { href: string; icon: string; label: string; assign?: { action: string; back: string; mode: string } } | null;

/** The header's model. */
export async function headModel(c: EventContext, o: HeadOptions): Promise<Loose> {
  const can = (p: string) => c.permissions.has(p);
  const contest = c.effectiveContest;
  const settings = c.settings;
  const { scope, wikiScope, eventWikis, allWikis, series, edition, base, eventBase, hiddenNow, syncFrom } = c;
  const currentUser = o.user;
  const active = o.active;
  const wikiLocal = await wikiLocalFor(o.lang);

  const st = CONTEST_STATUSES[contest.status] || { label: contest.status, badge: 'secondary' };
  const color = st.badge === 'dark' ? 'secondary' : st.badge;
  const typeDef = eventTypes.EVENT_TYPES[contest.type];
  const entriesOn = typeDef.entries !== false;
  const landing = entriesOn && !typeDef.activity;

  // The tabs: [key, label, suffix, icon, group].
  const tabs: [string, string, string, string, string?][] = landing ? [] : [['overview', 'Overview', '', 'info-circle']];
  if (typeDef.activity) tabs.push(['sessions', 'Sessions', '/sessions', 'calendar-event']);
  if (landing) tabs.push(['about', 'About', '', 'info-circle']);
  if (entriesOn) tabs.push(['submissions', typeDef.activity ? 'Uploads' : 'Submissions', '/submissions', 'files']);
  const tracked = settings.contributionDiscoveryEnabled || settings.trackHashtags !== '[]' || settings.trackCategories !== '[]';
  if (tracked && (settings.publicStatisticsEnabled || can('viewStatistics'))) tabs.push(['tracking', 'Contributions', '/tracking', 'activity']);
  // The jury's way in is a button in the header, not a tab.
  const canReview = entriesOn && (can('reviewAssignedEntry') || !!(scope.wikisWith && scope.wikisWith('reviewAssignedEntry').length));
  if (entriesOn && (hiddenNow || contest.resultsPublishedAt || can('reviewEvent') || can('manageEvent') || settings.publicStatisticsEnabled || can('viewStatistics'))) tabs.push(['results', 'Results', '/results', 'trophy']);
  // The event's list: for everyone once it has items; for the organizers to set up before. Off unless turned on.
  const listN = Number((/^{"n":(\d+)/.exec((c.baseSettings && c.baseSettings.worklist) || '') || [])[1] || 0);
  let listX: unknown; try { listX = JSON.parse(settings.extras || '{}').worklist; } catch { listX = undefined; }
  const listOn = typeof listX === 'boolean' ? listX : listN > 0;
  if (listOn && listN) tabs.push(['list', 'List', '/list', 'list-check']);
  tabs.push(['people', 'People', '/participants', 'users', '']);
  if (entriesOn && (settings.publicStatisticsEnabled || can('viewStatistics'))) tabs.push(['statistics', 'Statistics', '/statistics', 'chart-bar']);
  let appealsOpen = true; try { appealsOpen = ((JSON.parse(settings.participation || '{}').rules) || {}).appealsPublic !== 'no'; } catch { /* */ }
  // The Patrol room: staff always; others for appeals.
  const patrolStaff = entriesOn && (can('reviewAppeal') || can('manageAppeals') || can('manageEvent') || canReview);
  // The chat (not once the event is archived).
  let chatX: Loose = {}; try { chatX = JSON.parse(settings.extras || '{}'); } catch { /* */ }
  const chatHere = currentUser && contest.status !== 'archived' && !c.linkedFrom && ((o.features.chat && chatX.chat !== false) || (o.features.juryChat && patrolStaff && chatX.juryChat !== false));
  if (chatHere) tabs.push(['chat', 'Chat', '/chat', 'messages']);
  if (!hiddenNow && (patrolStaff || (settings.appealsEnabled && (appealsOpen || currentUser)))) tabs.push(['appeals', 'Patrol room', '/patrol', 'shield-search', patrolStaff ? 'team' : '']);
  if (entriesOn && currentUser && !hiddenNow && (canReview || ['reviewEvent', 'manageEvent', 'manageJury', 'assignJury'].some((p) => can(p)))) tabs.push(['reviewstats', 'Review statistics', '/review-stats', 'chart-dots', 'team']);
  if (['photo', 'photowalk'].includes(contest.type) && entriesOn && can('manageEvent')) tabs.push(['rounds', 'Rounds', '/rounds', 'stairs']);
  if (listOn && !listN && !wikiScope && can('manageEvent')) tabs.push(['list', 'List', '/list', 'list-check', 'team']);
  if (can('editEvent') || can('manageEvent')) tabs.push(['configuration', 'Configuration', '/config', 'settings', 'team']);
  let importOnly = false; try { importOnly = ((JSON.parse(settings.participation || '{}') || {}).rules || {}).submitVia === 'organizers'; } catch { importOnly = false; }
  const canSubmit = contest.status === 'active' && active !== 'submit' && entriesOn && !importOnly;

  const headProj = eventProject({ wikis: eventWikis, primaryWiki: contest.primaryWiki });
  const shownWikis = wikiScope ? [wikiScope] : eventWikis;
  // The event's banner and logo, else the edition's, else the series'.
  const banner = contest.bannerUrl || (contest.editionOf && (contest.editionOf.bannerUrl || (contest.editionOf.series && contest.editionOf.series.bannerUrl))) || (contest.series && contest.series.bannerUrl) || (edition && edition.bannerUrl) || (series && series.bannerUrl) || '';
  const logo = contest.logoUrl || (contest.editionOf && (contest.editionOf.logoUrl || (contest.editionOf.series && contest.editionOf.series.logoUrl))) || (contest.series && contest.series.logoUrl) || (edition && edition.logoUrl) || (series && series.logoUrl) || '';

  const tNow = Date.now();
  const tS = contest.startDate ? new Date(contest.startDate).getTime() : 0;
  const tE = contest.endDate ? new Date(contest.endDate).getTime() : 0;
  const ranged = !!(tS && tE && tE > tS);
  const pill = ranged ? (tNow < tS ? { kind: 'starts', n: Math.ceil((tS - tNow) / 86400000) } : tNow <= tE ? { kind: 'left', n: Math.ceil((tE - tNow) / 86400000) } : { kind: 'ended', n: Math.max(1, Math.floor((tNow - tE) / 86400000)) }) : null;
  const cal = contest.startDate ? calLinks(contest, o.site) : null;

  // Feather and Fountain marks (evSrcMark over the event's wikis).
  const srcMarks = (['feather', 'fountain'] as const).flatMap((key) => {
    const had = eventWikis.filter((w) => w[key + 'Code']);
    return had.length ? [{ key, on: had.some((w) => w[key + 'Auto'] || w[key + 'TrackOnly']) }] : [];
  });

  // Taking part: join, then submit.
  const roles: string[] = scope.eventRoles || [];
  const isParticipant = roles.includes('participant');
  const pj = json(settings.participation);
  const pmode = pj.mode || (settings.registrationRequired ? 'register' : 'submit');
  const joinable = !!settings.registrationEnabled && pmode !== 'submit' && !(pmode === 'list' && !pj.outsiders) && ['active', 'upcoming', 'published'].includes(contest.status);
  const joinPage = (pj.ask || []).length > 0 || (settings.participationMode && settings.participationMode !== 'individual');
  const joinWikis = !wikiScope && eventWikis.length > 1 ? eventWikis.filter((w) => w.status === 'active') : [];
  let join: Loose | null = null;
  if (!currentUser && joinable) join = { kind: 'login', href: '/login' };
  else if (currentUser && !roles.length && joinable && o.eligible !== false) {
    if (joinPage) join = { kind: 'page', href: `${base}/join` };
    else if (joinWikis.length) join = { kind: 'wikis', action: `${base}/join`, wikis: joinWikis.map((w) => ({ wiki: w.wiki, name: wikiLocal(w.wiki) })) };
    else join = { kind: 'form', action: `${base}/join` };
  }

  // Kept in step: Review and Submit open the event on its source, after a warning.
  const syncName = syncFrom === 'feather' ? 'Feather' : syncFrom === 'fountain' ? 'Fountain' : '';
  const syncUrl = c.syncSourceUrl;
  const review = canReview && !CLOSED.includes(contest.status) ? (syncFrom ? { href: syncUrl, sync: true } : { href: `${base}/review`, sync: false }) : null;
  const eventOver = CLOSED.includes(contest.status) || !!(contest.endDate && new Date(contest.endDate) < new Date());
  const viaFountain = (pj.rules || {}).submitVia === 'fountain' && (eventWikis || []).find((w) => w.fountainCode);
  const viaFeather = (pj.rules || {}).submitVia === 'feather' && (eventWikis || []).find((w) => w.featherCode);
  const organizerSubmit = !eventOver && !!currentUser && can('manageEvent') && entriesOn && active !== 'submit';
  let submit: Loose | null = null;
  if (syncFrom && !eventOver && entriesOn && active !== 'submit' && (organizerSubmit || canSubmit || viaFeather || viaFountain)) submit = { kind: 'sync', href: syncUrl };
  else if (organizerSubmit && importOnly) submit = { kind: 'import', href: `${base}/import` };
  else if (organizerSubmit) submit = { kind: 'submit', href: `${base}/submit` };
  else if (!eventOver && viaFeather) submit = { kind: 'feather', href: `https://feather.toolforge.org/contests/${encodeURIComponent(viaFeather.featherCode)}` };
  else if (!eventOver && viaFountain) submit = { kind: 'fountain', href: `https://fountain.toolforge.org/editathons/${encodeURIComponent(viaFountain.fountainCode)}` };
  else if (!eventOver && canSubmit && !(currentUser && !roles.length && joinable)) submit = { kind: 'submit', href: currentUser ? `${base}/submit` : '/login' };

  // Photo events with a Commons category or campaign: the Upload Wizard, opened with them.
  let upload: Loose | null = null;
  if (['photo', 'photowalk'].includes(contest.type) && !eventOver && !syncFrom) {
    const tcU = json(settings.typeConfig);
    const catU = String(tcU.requiredCategory || '').trim().replace(/^(Category|বিষয়শ্রেণী|বিষয়শ্রেণি)s*:s*/i, '');
    if (catU || tcU.uploadCampaign) {
      const qU = [tcU.uploadCampaign ? 'campaign=' + encodeURIComponent(String(tcU.uploadCampaign).trim()) : '', catU ? 'categories=' + encodeURIComponent(catU) : ''].filter(Boolean).join('&');
      upload = { href: `https://commons.wikimedia.org/wiki/Special:UploadWizard?${qU}`, auto: !!tcU.autoFromCategory };
    }
  }

  // Every tool of the event for its team, in groups; null marks a line between groups.
  const moreGroups: [string, string, string][][] = [
    [...(can('sendNotifications') ? [['/message', 'mail', 'Send a message'] as [string, string, string]] : []),
      ...(entriesOn && can('manageEvent') ? [['/talk-jobs', 'messages', 'Talk-page templates'] as [string, string, string]] : [])],
    [...(entriesOn && !eventOver && can('manageEvent') ? [['/import', 'file-import', 'Import entries'] as [string, string, string]] : []),
      ...(can('manageEvent') || can('exportData') ? [['/export/entries.csv', 'download', 'Download the entries (CSV)'] as [string, string, string]] : [])],
    [...(entriesOn && (can('assignJury') || can('manageAssignments')) ? [['/assignments', 'arrows-split', 'Assignments'] as [string, string, string]] : []),
      ...(entriesOn && (can('manageEvent') || can('assignJury')) ? [['/review/others', 'users', 'Other reviewers'] as [string, string, string]] : [])],
    [...(can('manageEvent') ? [['/certificates', 'certificate', 'Certificates'] as [string, string, string]] : []),
      ...(entriesOn && (settings.publicStatisticsEnabled || can('viewStatistics')) ? [['/report', 'report-analytics', 'Report'] as [string, string, string]] : []),
      ...(can('manageEvent') || can('exportData') ? [['/export/summary.wiki', 'report', 'Summary report'] as [string, string, string]] : [])],
  ].filter((g) => g.length);
  const amode = settings.reviewAssignment || 'open';
  const back = base + (o.path.startsWith(base) ? o.path.slice(base.length) : '');
  const more: MoreItem[] = moreGroups.flatMap((g, i) => (i ? [null, ...g] : g)).map((m) => {
    if (!m) return null;
    const [path, icon, label] = m;
    const item: MoreItem = { href: base + path, icon, label };
    if (path === '/assignments' && !wikiScope && !CLOSED.includes(contest.status)) item!.assign = { action: `${base}/assignments/mode`, back, mode: amode };
    return item;
  });
  const canManageLife = !wikiScope && (can('manageEvent') || can('publishResults') || can('deleteAnything'));

  // On the overview: who runs the event and who reviews it, each once, with their roles (and a site role).
  let people: Loose | null = null;
  if (['overview', 'about'].includes(active)) {
    const rows = await prisma.contestMembership.findMany({ where: { contestId: contest.id, status: 'active', role: { in: ['organizer', 'jury'] } }, select: { role: true, wiki: true, user: { select: { id: true, username: true, globalRoles: { select: { role: true } } } } }, take: 400 });
    const here = c.contextWiki && c.contextWiki.wiki;
    const byId = new Map<number, Loose>();
    for (const m of rows) {
      if (!m.user || (m.wiki && here && m.wiki !== here)) continue;
      const p = byId.get(m.user.id) || { username: m.user.username, roles: [] as string[], site: m.user.globalRoles.some((g) => g.role === 'superuser') ? 'superuser' : m.user.globalRoles.some((g) => g.role === 'platform-admin') ? 'admin' : '' };
      if (!p.roles.includes(m.role)) p.roles.push(m.role);
      byId.set(m.user.id, p);
    }
    const all = [...byId.values()].sort((x, y) => Number(y.roles.includes('organizer')) - Number(x.roles.includes('organizer')) || x.username.localeCompare(y.username));
    if (all.length) people = { list: all.slice(0, 16), more: Math.max(0, all.length - 16), href: `${base}/participants` };
  }

  // Before the event starts, for its organizers: what is set and what is still missing (a count on Manage,
  // the list in its window, each line to the place where it is set).
  let checks: Loose[] | null = null;
  const notStarted = !CLOSED.includes(contest.status) && (!contest.startDate || new Date(contest.startDate) > new Date());
  if (canManageLife && can('manageEvent') && notStarted) {
    const list = (x: unknown): unknown[] => { try { const v = JSON.parse(String(x || '[]')); return Array.isArray(v) ? v.filter((p) => p && (typeof p !== 'object' || Object.values(p).some((y) => String(y || '').trim()))) : []; } catch { return []; } };
    const reviewing = entriesOn && settings.juryReviewEnabled;
    const jury = reviewing ? await prisma.contestMembership.count({ where: { contestId: contest.id, role: 'jury', status: 'active' } }) : 0;
    const prizes = list(json(settings.extras).prizes ? JSON.stringify(json(settings.extras).prizes) : '[]').length + list(edition && edition.prizes).length + list(series && series.prizes).length;
    const start = contest.startDate ? new Date(contest.startDate) : null;
    const end = contest.endDate ? new Date(contest.endDate) : null;
    checks = [
      { key: 'dates', icon: 'calendar', label: 'Dates', ok: !!(start && end && end > start), href: `${base}/config#step-basics` },
      { key: 'wiki', icon: 'world', label: 'Wikis', ok: eventWikis.length ? eventWikis.some((w) => w.status === 'active') : !!contest.primaryWiki, href: `${base}/config#step-basics` },
      { key: 'about', icon: 'file-text', label: 'Description', ok: !!String(contest.description || '').trim(), href: `${base}/config#step-basics` },
      ...(reviewing ? [{ key: 'jury', icon: 'gavel', label: 'Reviewers', ok: jury > 0, href: `${base}/participants` }] : []),
      { key: 'prizes', icon: 'trophy', label: 'Prizes', ok: prizes > 0, href: `${base}/config#step-prizes` },
    ];
  }

  const rn = c.roundNow;
  const roundNow = rn ? {
    href: eventBase + (can('manageEvent') ? '/rounds' : ''),
    n: rn.n, total: rn.total,
    now: { method: rn.now?.method ?? null, due: rn.now?.due ?? null },
    next: rn.next ? { n: rn.next.n, method: rn.next.method ?? null, advance: rn.next.advance ?? null, minScore: rn.next.minScore ?? null, top: rn.next.top ?? null } : null,
  } : null;

  const headOrgs = organizers.withLevels(contest.organizingCommunity, contest.editionOf && contest.editionOf.organizingCommunity, (contest.editionOf && contest.editionOf.series && contest.editionOf.series.organizingCommunity) || (contest.series && contest.series.organizingCommunity))
    .filter((e) => e.role === 'organizer');

  let teamStarted = false;
  return {
    banner,
    proj: { color: headProj.color, label: headProj.label, logo: headProj.logo },
    typeName: CONTEST_TYPES[contest.type],
    logo,
    path: {
      series: series ? { href: `/${series.slug}`, title: series.title } : null,
      edition: edition ? { href: contest.path === `/${series!.slug}/${edition.slug}` ? `/series/${series!.slug}/${edition.slug}` : `/${series!.slug}/${edition.slug}`, text: edition.identifier || edition.slug } : null,
      event: wikiScope ? { href: eventBase, title: contest.title } : null,
    },
    title: contest.title,
    scopeCode: wikiScope ? wikiScope.code : null,
    srcMarks,
    status: { label: st.label, color },
    pill,
    // The countdown clock (a site switch, off by default): when the event starts or ends.
    clock: o.features.countdown && pill && pill.kind !== 'ended' && !CLOSED.includes(contest.status) ? new Date(pill.kind === 'starts' ? tS : tE).toISOString() : null,
    private: contest.visibility === 'private',
    roundNow,
    dates: contest.startDate ? { start: contest.startDate, end: contest.endDate, tz: contest.timezone, cal: cal && { ...cal, ics: `${base}/calendar.ics` } } : null,
    type: { icon: 'calendar-event', label: typeDef.label },
    orgs: headOrgs.map((e) => ({ name: e.name, href: '/organizers/' + encodeURIComponent(organizers.slugOf(e.name)) })),
    wikis: shownWikis.length === 1 ? { one: wikiLocal(shownWikis[0].wiki) } : shownWikis.length > 1 ? { count: shownWikis.length } : null,
    picker: allWikis.length > 1 ? {
      code: wikiScope ? wikiScope.code : null,
      allHref: eventBase,
      items: allWikis.filter((w) => w.status !== 'pending' || scope.isGlobalController).map((w) => ({
        code: w.code,
        href: c.contest.editionId && w.code === c.contest.slug ? eventBase : `${eventBase}/${w.code}`,
        active: !!(wikiScope && wikiScope.id === w.id),
        name: w.status === 'active' ? wikiLocal(w.wiki) : null,
        note: w.status === 'active' ? null : w.status === 'paused' ? 'Paused' : 'Waiting for approval',
      })),
    } : null,
    myPage: currentUser && isParticipant ? `${base}/submissions?view=list&participant=me` : null,
    join,
    sync: syncName ? { name: syncName } : null,
    review,
    submit,
    upload,
    manage: canManageLife,
    checks,
    people,
    more,
    tabs: tabs.map(([key, label, suffix, icon, group]): Tab & { divider: boolean } => {
      const team = group === 'team';
      const divider = team && !teamStarted;
      if (divider) teamStarted = true;
      return { key, label, href: base + suffix, icon, team, divider };
    }),
    controls: canManageLife ? controlsModel(c, o, wikiLocal) : null,
  };
}

// The "Manage" window.
function controlsModel(c: EventContext, o: HeadOptions, wikiLocal: (db: string) => string): Loose {
  const can = (p: string) => c.permissions.has(p);
  const contest = c.effectiveContest;
  const s = contest.status;
  const typeDef = eventTypes.EVENT_TYPES[contest.type];
  const running = ['published', 'upcoming', 'active', 'submission_closed', 'under_review'].includes(s);
  const resultsOut = !!contest.resultsPublishedAt;
  let resultsRule = 'always'; try { resultsRule = ((JSON.parse(c.settings.participation || '{}').rules) || {}).results || 'always'; } catch { resultsRule = 'always'; }
  const byHand = resultsRule !== 'always';
  const steps = byHand ? [['Draft', 'pencil'], ['Published', 'rocket'], ['Results published', 'trophy'], ['Archived', 'archive']] : [['Draft', 'pencil'], ['Published', 'rocket'], ['Archived', 'archive']];
  const stage = s === 'draft' ? 0 : s === 'archived' ? steps.length - 1 : byHand && resultsOut ? 2 : 1;
  const act = (action: string, icon: string, label: string, cls: string, confirm: string | null = null) => ({ action, icon, label, cls, confirm });
  const main: ReturnType<typeof act>[] = [];
  if (can('manageEvent')) {
    if (s === 'draft') main.push(act('publish', 'rocket', 'Publish', 'primary'));
    if (['published', 'upcoming'].includes(s)) main.push(act('unpublish', 'arrow-back-up', 'Back to draft', ''));
    if (running) main.push(act('pause', 'player-pause', 'Pause', ''));
    if (s === 'paused') main.push(act('resume', 'player-play', 'Resume', 'primary'));
    if (['completed', 'cancelled'].includes(s)) main.push(act('archive', 'archive', 'Archive (results final)', 'warning', 'Archive this event? Results become final, editing stops and chats are deleted.'));
    if (s === 'cancelled') main.push(act('reopen', 'refresh', 'Reopen', ''));
    if (!['cancelled', 'archived', 'draft'].includes(s)) main.push(act('cancel', 'ban', 'Cancel the event', 'ghost-danger', 'Cancel this event?'));
  }
  const canResults = byHand && can('publishResults') && typeDef.entries !== false && s !== 'archived' && s !== 'draft';
  // Feather and Fountain, only when this event follows one.
  const srcRows = can('manageEvent') && !c.wikiScope ? c.allWikis.flatMap((w) => (['feather', 'fountain'] as const).filter((k) => w[k + 'Code']).map((k) => [k, w] as const)) : [];
  return {
    base: c.base,
    status: s,
    steps: steps.map(([label, icon], i) => ({ label, icon: i < stage ? 'check' : icon, state: i < stage ? 'is-done' : i === stage ? 'is-now' : '' })),
    actions: main,
    results: canResults ? { out: resultsOut } : null,
    sources: srcRows.map(([k, w]) => {
      const auto = !!w[k + 'Auto'];
      const track = !!w[k + 'TrackOnly'];
      return {
        key: k,
        name: k === 'feather' ? 'Feather' : 'Fountain',
        linked: auto || track,
        auto,
        track,
        url: k === 'feather' ? 'https://feather.toolforge.org/contests/' + encodeURIComponent(w.featherCode) : 'https://fountain.toolforge.org/editathons/' + encodeURIComponent(w.fountainCode),
        code: w[k + 'Code'],
        wiki: c.allWikis.length > 1 ? wikiLocal(w.wiki) : null,
        synced: w[k + 'SyncedAt'] || null,
        action: `${c.eventBase}/${k}/${w.id}`,
      };
    }),
    tz: contest.timezone,
    page: o.path,
    canDelete: can('deleteAnything'),
    slug: contest.slug,
  };
}

const ACTIVE = /^[a-z]{2,20}$/;
export default async function headRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: { wiki?: string; active?: string; path?: string } }>('/events/:id/head', async (req: FastifyRequest<{ Params: { id: string }; Querystring: { wiki?: string; active?: string; path?: string } }>, reply) => {
    reply.header('Cache-Control', 'no-store');
    const c = await byId(req.subject, Number(req.params.id), req.query.wiki || null);
    if (!c) throw new HttpError(404, 'Event Not Found');
    const active = typeof req.query.active === 'string' && ACTIVE.test(req.query.active) ? req.query.active : '';
    const path = typeof req.query.path === 'string' && req.query.path.startsWith('/') && !req.query.path.startsWith('//') ? req.query.path.slice(0, 500) : c.base;
    const user = req.user as Loose | null;
    // The overview page checks whether this person may join.
    let eligible: boolean | undefined;
    if (['overview', 'about'].includes(active)) {
      const [roles, participants, blocked] = await Promise.all([
        user ? membership.activeRoles(c.contest.id, user.id) : [],
        membership.participantCount(c.contest.id),
        user ? membership.isBlocked(c.contest.id, user.id) : false,
      ]);
      eligible = membership.checkEligibility({ user, contest: c.contest, settings: c.settings, roles, participants, blocked }).eligible;
    }
    return headModel(c, {
      user,
      features: await features.all(),
      lang: languageFor(req),
      site: `${req.protocol}://${req.headers.host || ''}`,
      active,
      path,
      eligible,
    });
  });
}
