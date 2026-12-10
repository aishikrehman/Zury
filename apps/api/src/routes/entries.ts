// An event's entries page as an API: the list (plain, by participant, by reviewer; photos as a gallery or a
// map), its filters, counts, key figures and the visitor's own entries, answering with the data its page
// is given instead of rendering it: the Vue page stays in place.
// Signed-out visitors may look. The view and the number per page are remembered on the device
// in the same cookies (zury_subs_view / zury_subs_view_photo, zury_per).
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { submission, stats, review as svc, participation, membership, eventTypes, award, eventContext, urls } from '@zury/core';
import type { Loose } from '@zury/core';
import { byId, type EventContext } from '../event';
import { judgedWikis, notFound } from './review';
import { languageFor } from './shell';
import { wikiLocalFor } from '../eventLook';

const YEAR = 365 * 24 * 3600;
const PER = [25, 50, 100, 200];
const CLOSED = ['completed', 'archived', 'cancelled'];
// How the page shows an entry's status.
export const SUBMISSION_STATUSES: Record<string, { label: string; color: string }> = {
  pending: { label: 'Pending', color: 'yellow' },
  validated: { label: 'Pending', color: 'yellow' },
  invalid: { label: 'Pending', color: 'yellow' },
  under_review: { label: 'Pending', color: 'yellow' },
  appealed: { label: 'Pending', color: 'yellow' },
  approved: { label: 'Accepted', color: 'green' },
  rejected: { label: 'Not accepted', color: 'red' },
  disqualified: { label: 'Not accepted', color: 'red' },
  withdrawn: { label: 'Withdrawn', color: 'secondary' },
};

// An entry's page on its wiki.
export function entryUrl(x: Loose): string {
  if (x.url) return x.url;
  const h = x.wiki && urls.dbnameToHost(x.wiki);
  return h ? `https://${h}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2F/g, '/')}` : '#';
}

const cookieOf = (cookie: string, re: RegExp) => (String(cookie || '').match(re) || [])[1];

export interface EntriesInput {
  user: Loose | null;
  query: Loose;
  cookie: string; // the request's Cookie header
  back: string; // this page's address (forms come back to it)
  lang: string;
}

/** The page's data, and the cookies to set. */
export async function entriesData(c: EventContext, { user, query, cookie, back, lang }: EntriesInput): Promise<{ data: Loose; cookies: [string, string][] }> {
  const cookies: [string, string][] = [];
  const can = (p: string) => c.permissions.has(p);
  const settings = c.settings;
  const filters: Loose = {
    status: submission.STATUSES.includes(query.status) ? query.status : '',
    q: typeof query.q === 'string' ? query.q.trim().slice(0, 100) : '',
    mine: query.mine === '1' || query.participant === 'me',
    others: !!user && query.participant === 'others',
    sort: Object.keys(submission.SORTS).includes(query.sort) && (query.sort !== 'words' || settings.wordCountEnabled) ? query.sort : 'submitted',
    dir: query.dir === 'asc' ? 'asc' : 'desc',
    participant: Number.parseInt(query.participant, 10) || null,
    kind: ['new', 'improved'].includes(query.kind) ? query.kind : '',
    reviewed: user && ['none', 'mine', 'notmine'].includes(query.reviewed) ? query.reviewed : '',
    view: '',
  };
  // Photo events: the award categories, to filter by one.
  const tc = eventTypes.readTypeConfig(c.contest.type, settings.typeConfig);
  const awards = award.list(tc);
  filters.award = typeof query.award === 'string' && (query.award === '-' || awards.some((a: Loose) => a.name === query.award)) ? query.award : '';
  // How the list is shown: the last choice is remembered on this device; photo events also have a gallery
  // and a map, open with the gallery, and remember their choice apart.
  const photos = ['photo', 'photowalk'].includes(c.contest.type);
  const VIEWS = photos ? ['gallery', 'map', 'reviewers', 'people'] : ['reviewers', 'people'];
  const viewCookie = photos ? 'zury_subs_view_photo' : 'zury_subs_view';
  const savedView = cookieOf(cookie, photos ? /(?:^|;\s*)zury_subs_view_photo=(\w+)/ : /(?:^|;\s*)zury_subs_view=(\w+)/);
  // ?once=1: this view for this visit only, the saved one kept.
  if (typeof query.view === 'string' && !query.once) cookies.push([viewCookie, VIEWS.includes(query.view) ? query.view : 'list']);
  const wantView = typeof query.view === 'string' ? query.view : savedView;
  filters.view = VIEWS.includes(wantView as string) ? wantView : wantView ? '' : photos ? 'gallery' : 'people';
  const page = Math.min(1e6, Math.max(1, Number.parseInt(query.page, 10) || 1));
  // Entries on a page: chosen under the list and remembered on this device.
  const wantPer = Number.parseInt(query.per, 10);
  if (PER.includes(wantPer)) cookies.push(['zury_per', String(wantPer)]);
  const savedPer = Number.parseInt(cookieOf(cookie, /(?:^|;\s*)zury_per=(\d+)/) as string, 10);
  const perPage = PER.includes(wantPer) ? wantPer : PER.includes(savedPer) ? savedPer : 25;
  // Anonymous events don't let visitors pick out one person's entries.
  const showNames = (!settings.anonymousParticipants || can('viewAllSubmissions')) && !eventContext.blindFor(c.permissions, c.contest, settings);
  if (!showNames) filters.participant = null;
  // By participant, the page holds only the people; their entries come when a person is opened
  // (rows=<person> or rows=all), so a big event does not send every entry at once.
  const rowsFor = filters.view === 'people' && typeof query.rows === 'string' ? (query.rows === 'all' ? 'all' : Number.parseInt(query.rows, 10) || null) : null;
  if (typeof rowsFor === 'number') filters.participant = rowsFor;
  const hidden = eventContext.hiddenFor(c.permissions, c.contest, settings);
  const result = await submission.list({
    hidden, contestId: c.contest.id, user, can, wiki: c.wikiScope?.wiki, page, perPage, ...filters, skipOwn: !settings.selfReview, searchNames: showNames,
    ...(filters.view === 'people' && { sort: 'participant', dir: 'asc', perPage: 3000 }), ...(filters.view === 'gallery' && { perPage: 48 }), ...(filters.view === 'map' && { perPage: 3000 }), ...(filters.view === 'reviewers' && { perPage: 300 }),
  });
  const eventRoles: string[] = c.scope.eventRoles || [];
  const staffView = can('manageEvent') || eventRoles.includes('jury');
  const pp = participation.read(settings);
  // Reviewers see each other's comments too (unless the event keeps reviews secret until decided).
  const reviewerSees = (!hidden && eventRoles.includes('jury')) || !!(c.scope.wikisWith && c.scope.wikisWith('reviewAssignedEntry').length);
  const joinedNow = user ? (await membership.activeRoles(c.contest.id, user.id)).includes('participant') : false;
  const elsewhere = pp.mode === 'onwiki' || pp.mode === 'campaign';
  const showSignUp = user && (pp.mode === 'campaign' ? !!pp.event : pp.page) && (elsewhere ? !joinedNow : joinedNow);
  if (result.items && result.items.length) submission.fillMissingDetails(result.items, c.contest);
  const keyStats = rowsFor || hidden ? null : (settings.publicStatisticsEnabled || can('viewStatistics')) ? await stats.keyStats(c.contest, { wiki: c.wikiScope?.wiki }).catch(() => null) : null;
  let intro: Loose | null = null;
  if (!rowsFor) {
    const mine = user ? await submission.myEntries(user.id, c.contest.id).then((m) => (hidden && m ? submission.maskMine(m) : m)) : null;
    intro = {
      myEntries: mine ? { ...mine, entries: mine.entries.map((e: Loose) => ({ ...e, entryUrl: entryUrl(e) })) } : null,
      signUp: showSignUp ? { url: participation.signUpUrl(c.contest, settings, user!.username), onwiki: elsewhere, campaign: pp.mode === 'campaign' } : null,
    };
  }
  // The entry details the list page reads (SubmissionsPage's meta.*).
  const LIST_META = ['createdAt', 'creator', 'entryType', 'file', 'hold', 'improvement', 'source', 'watch', 'wordCount'];
  // What the page's row menus offer, worked out here for each entry.
  const withdrawRule = ['participant', 'both'].includes(pp.rules.withdraw);
  const templateLink = (s: Loose) => (tc.entryTemplate ? urls.templateEditUrl({ wiki: s.wiki, title: s.title, namespace: s.entryType === 'article' ? 0 : -1 }, tc.entryTemplate, tc.entryTemplateOnTalk !== false) : null);
  // A participant takes an entry back only until its review has started (a review recorded, or a reviewer considering it);
  // staff who may remove entries anyway are not held to that.
  const staffRemoves = (['reviewers', 'both'].includes(pp.rules.withdraw) && (can('manageEvent') || eventRoles.includes('jury'))) || can('deleteAnything');
  const ownOpen = user && withdrawRule ? result.items.filter((s: Loose) => s.participantId === user.id && submission.WITHDRAWABLE.includes(s.status)).map((s: Loose) => s.id) : [];
  const started = ownOpen.length && !staffRemoves ? await submission.reviewStartedIds(ownOpen) : new Set<number>();
  const canWithdraw = (s: Loose) => !!user && user.id === s.participantId && !CLOSED.includes(c.contest.status) && submission.WITHDRAWABLE.includes(s.status) && withdrawRule && (staffRemoves || !started.has(s.id));
  const canAppeal = (s: Loose) => svc.canAppeal({ submission: s, contest: c.effectiveContest, settings, user });
  // Only what the list shows goes out: a long list over a slow line was mostly unused metadata.
  result.items = result.items.map((s: Loose) => {
    const { metadata, pageKey, validation, checkedAt, updatedAt, revId, localEventId, reviewLockBy, reviewLockUntil, submittedById, contestId, ...keep } = s;
    let m: Loose = {};
    try { m = (typeof metadata === 'string' ? JSON.parse(metadata) : metadata) || {}; } catch { m = {}; }
    const meta: Loose = {};
    for (const k of LIST_META) if (m[k] !== undefined && m[k] !== null) meta[k] = m[k];
    const url = entryUrl(s);
    return { ...keep, url, metadata: JSON.stringify(meta), ...(tc.entryTemplate && { templateLink: templateLink(s) }), canWithdraw: canWithdraw(s), canAppeal: canAppeal(s) };
  });
  // Names the page would not show are not sent either: anonymous participants (but the visitor's own) and,
  // where the event keeps them back, the reviewers.
  const showReviewers = staffView || pp.rules.reviewerNames === 'yes';
  const own = (id: unknown) => !!user && user.id === id;
  if (!showNames) {
    for (const s of result.items) if (!own(s.participantId)) s.participant = null;
    result.participants = (result.participants || []).map((p: Loose) => (own(p.id) ? p : { ...p, username: '' }));
  }
  if (!showReviewers) for (const s of result.items) s.reviews = (s.reviews || []).map((r: Loose) => (own(r.jurorId) ? r : { ...r, juror: null }));
  const showWiki = !c.wikiScope && (c.eventWikis || []).length > 1;
  const wikiLocal = showWiki ? await wikiLocalFor(lang) : null;
  let reviewWikis: string[] | null;
  try { reviewWikis = judgedWikis(c); } catch { reviewWikis = []; }
  let allowExpansions = false;
  try { allowExpansions = !!JSON.parse(settings.typeConfig || '{}').allowExpansions; } catch { allowExpansions = false; }
  const ev = c.effectiveContest;
  return {
    cookies,
    data: {
      rowsMode: !!rowsFor,
      lazyRows: filters.view === 'people' && !rowsFor,
      keyStats,
      intro,
      title: `Submissions — ${c.contest.title}`,
      result,
      filters,
      awards,
      showNames,
      statuses: submission.STATUSES,
      // The wiki under each title only helps when entries come from several wikis.
      showWiki,
      reviewWikis,
      marks: svc.markScheme(c.eventSettings),
      juryOn: !!settings.juryReviewEnabled,
      withdrawable: submission.WITHDRAWABLE,
      back,
      hiddenNow: hidden,
      reviewerSees,
      secretReviews: !!c.eventSettings.secretBallot,
      showReviewers,
      perChoices: PER,
      // What else the page read from the event and the site (its settings stay on the server).
      event: { id: ev.id, title: ev.title, type: ev.type, status: ev.status, timezone: ev.timezone ?? null, primaryWiki: ev.primaryWiki ?? null },
      base: c.base,
      linkedFrom: c.linkedFrom,
      permissions: [...c.permissions].sort(),
      rules: {
        wordCountEnabled: !!settings.wordCountEnabled,
        selfReview: !!settings.selfReview,
        allowExpansions: allowExpansions || c.contest.type === 'editathon',
        quickOnEntries: pp.rules.quickOnEntries !== 'off',
        submitVia: pp.rules.submitVia,
        fountain: (c.allWikis || []).some((w: Loose) => w.fountainCode),
      },
      wikiNames: wikiLocal ? Object.fromEntries(c.eventWikis.map((w: Loose) => [w.wiki, wikiLocal(w.wiki)])) : {},
      submissionStatuses: SUBMISSION_STATUSES,
    },
  };
}

// This page's address with the visitor's query (without the API's ?scope=, which the event's address carries).
function backOf(req: FastifyRequest, c: EventContext): string {
  const raw = req.url.includes('?') ? req.url.slice(req.url.indexOf('?') + 1) : '';
  const kept = raw.split('&').filter((p) => p && !/^scope=/.test(p)).join('&');
  return `${c.base}/submissions${kept ? `?${kept}` : ''}`;
}

export default async function entriesRoutes(app: FastifyInstance) {
  app.get<{ Params: { id: string }; Querystring: Loose }>('/events/:id/submissions', async (req, reply) => {
    const c = await byId(req.subject, Number(req.params.id), typeof req.query.scope === 'string' ? req.query.scope : null);
    if (!c || !eventTypes.takesEntries(c.contest.type)) throw notFound('Event Not Found');
    req.permissions = c.permissions;
    const { data, cookies } = await entriesData(c, { user: req.user, query: req.query, cookie: String(req.headers.cookie || ''), back: backOf(req, c), lang: languageFor(req) });
    for (const [name, value] of cookies) reply.setCookie(name, value, { maxAge: YEAR, expires: new Date(Date.now() + YEAR * 1000), sameSite: 'lax', httpOnly: true, path: '/' });
    reply.header('Cache-Control', 'no-store');
    return data;
  });
}
