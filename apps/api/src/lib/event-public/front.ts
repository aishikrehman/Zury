import { prisma } from '@zury/db';
import { ALL_REASONS } from '@zury/shared';
import { permission, eventTypes, membership, participation, organizers, effective, registry, review, submission, eventContext, time } from '@zury/core';
import type { EventContext } from '../../event';
import { eventProject, CONTEST_STATUSES } from '../../eventLook';
import { json, jsonList, extrasOf, type Loose } from './common';
import { leaderboard, rankingFor, figureOf, figureValue, eventEnded, type Board } from './leaderboard';
import { publishedBoard } from './resultsCopy';
import { memo } from '../memo';
import { eventStats, statsPrivacy } from './stats';

type H = { t: (s: string, v?: Loose) => string; formatDate: (d: unknown, tz?: string) => string; formatNumber: (n: unknown) => string };

export const DATE_FIELDS: [string, string][] = [
  ['registrationOpensAt', 'Registration opens'], ['registrationClosesAt', 'Registration closes'], ['startDate', 'Event starts'], ['endDate', 'Event ends'],
  ['submissionOpensAt', 'Submissions open'], ['submissionDeadline', 'Submission deadline'], ['reviewOpensAt', 'Review opens'], ['reviewDeadline', 'Review deadline'],
  ['appealDeadline', 'Appeal deadline'], ['resultsAnnouncedAt', 'Results announced'],
];
const FEATURE_FIELDS: [string, string][] = [
  ['appealsEnabled', 'Appeals'], ['contributionDiscoveryEnabled', "Track participants' edits"], ['publicStatisticsEnabled', 'Public statistics'], ['participantNotificationsEnabled', 'Participant notifications'],
];
export const PARTICIPATION_MODES: Record<string, string> = { individual: 'Individuals only', team: 'Teams only', both: 'Individuals and teams' };

const FAMILIES: [string, string][] = [['wikipedia', 'wiki'], ['wiktionary', 'wiktionary'], ['wikibooks', 'wikibooks'], ['wikinews', 'wikinews'], ['wikiquote', 'wikiquote'], ['wikisource', 'wikisource'], ['wikiversity', 'wikiversity'], ['wikivoyage', 'wikivoyage']];
const SPECIAL: Record<string, string> = { commonswiki: 'commons.wikimedia.org', metawiki: 'meta.wikimedia.org', specieswiki: 'species.wikimedia.org', wikidatawiki: 'www.wikidata.org', mediawikiwiki: 'www.mediawiki.org' };
export function hostOf(db: unknown): string | null {
  if (typeof db === 'string' && SPECIAL[db]) return SPECIAL[db];
  if (typeof db !== 'string' || !/^[a-z0-9_]+$/.test(db)) return null;
  for (const [family, suffix] of [...FAMILIES].sort((a, b) => b[1].length - a[1].length)) if (db.endsWith(suffix) && db.length > suffix.length) return `${db.slice(0, -suffix.length).replace(/_/g, '-')}.${family}.org`;
  return null;
}
export function entryUrl(x: { wiki?: string | null; url?: string | null; title?: unknown }): string {
  if (x.url) return x.url;
  const h = x.wiki ? hostOf(x.wiki) : null;
  return h ? `https://${h}/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_')).replace(/%3A/g, ':').replace(/%2F/g, '/')}` : '#';
}
function eventWikiPage(contest: Loose, settings: Loose): { title: string; page: string | null; talk: string | null } | null {
  const ci = json(contest.contactInfo);
  let raw = (ci && typeof ci === 'object' && ci.eventPage) || '';
  if (!raw && settings) { try { raw = participation.read(settings).page || ''; } catch { raw = ''; } }
  if (!raw) return null;
  let title = '';
  try { title = /^https?:/.test(raw) ? decodeURIComponent((String(raw).match(/\/wiki\/([^?#]+)/) || [])[1] || '').replace(/_/g, ' ') : String(raw).trim(); } catch { title = ''; }
  if (!title) return null;
  const pageUrl = (t: string) => { const u = entryUrl({ wiki: contest.primaryWiki, title: t }); return u === '#' ? null : u; };
  return { title, page: /^https?:/.test(raw) ? raw : pageUrl(title), talk: pageUrl('Special:TalkPage/' + title) };
}

const orgHref = (name: string) => '/organizers/' + encodeURIComponent(organizers.slugOf(name));
export const eventGroups = (c: EventContext) => organizers.withLevels(c.contest.organizingCommunity, c.edition && c.edition.organizingCommunity, (c.edition && c.edition.series && c.edition.series.organizingCommunity) || (c.series && c.series.organizingCommunity));

const members = (contestId: number) => prisma.contestMembership.findMany({
  where: { contestId, status: 'active' },
  include: { user: { select: { id: true, username: true, homeWiki: true, avatarUrl: true, lastLoginAt: true } }, team: { select: { name: true } } },
  orderBy: [{ role: 'asc' }, { user: { username: 'asc' } }],
});
const person = (u: Loose) => ({ id: u.id, username: u.username, avatarUrl: u.avatarUrl || null, lastLoginAt: u.lastLoginAt ?? null });

async function wikiParts(c: EventContext, list: Loose[], wikiLocal: (db: string) => string, h: H) {
  if (c.wikiScope || c.allWikis.length < 2) return [];
  const counts = await prisma.submission.groupBy({ by: ['wiki'], where: { contestId: c.contest.id, status: { notIn: ['withdrawn', 'removed'] } }, _count: { _all: true } });
  const entries = Object.fromEntries(counts.map((x) => [x.wiki, x._count._all]));
  const visible = c.scope.isGlobalController ? c.allWikis : c.eventWikis;
  return visible.map((w) => {
    const staff = list.filter((m) => m.wiki === w.wiki);
    const eff = effective.effectiveFor(c.contest, c.eventSettings, w);
    const status = w.status === 'active' ? eff.contest.status : w.status;
    const st = CONTEST_STATUSES[status] || { label: h.t(status === 'paused' ? 'Paused' : 'Waiting for approval'), badge: 'secondary' };
    const pr = eventProject({ primaryWiki: w.wiki });
    return {
      code: w.code, wiki: w.wiki, name: wikiLocal(w.wiki), status, label: st.label, badge: st.badge === 'dark' ? 'secondary' : st.badge, color: pr.color, icon: pr.icon,
      href: c.contest.editionId && w.code === c.contest.slug ? c.eventBase : `${c.eventBase}/${w.code}`,
      entries: entries[w.wiki] || 0,
      organizers: staff.filter((m) => m.role === 'organizer').length,
      jury: staff.filter((m) => m.role === 'jury').length,
      overridden: eff.overridden.size,
    };
  });
}

async function boardFor(c: EventContext, wiki: string | null): Promise<Board> {
  return (await publishedBoard(c.contest, c.settings, wiki)) || leaderboard({ contest: c.contest, settings: c.eventSettings, wiki });
}

async function boardCard(c: EventContext, user: Loose | null, board: Board | null) {
  if (!board) return null;
  const counted = board.filter((r) => r.points > 0 || r.entries > 0 || r.words > 0);
  if (!counted.length) return null;
  const figure = figureOf(c.contest.type);
  const ended = eventEnded(c.effectiveContest);
  const top = counted.slice(0, 10);
  const mine = user ? counted.find((r) => r.username === user.username) : null;
  const pics = await prisma.user.findMany({ where: { username: { in: top.map((r) => r.username).filter(Boolean) } }, select: { id: true, username: true, avatarUrl: true } });
  const pic = new Map(pics.map((u) => [u.username, u]));
  return {
    ended,
    figure,
    top: top.map((r) => ({ rank: r.rank, username: r.username, avatarUrl: pic.get(r.username)?.avatarUrl || null, points: r.points, figure: figureValue(r, figure), me: !!user && r.username === user.username })),
    me: mine && !top.includes(mine) ? { rank: mine.rank, points: mine.points, figure: figureValue(mine, figure) } : null,
    more: ended ? `${c.base}/results` : `${c.base}/participants?sort=points`,
  };
}

async function myProgress(c: EventContext, user: Loose, shared: Board | null) {
  const rows = await prisma.submission.groupBy({ by: ['status'], where: { contestId: c.contest.id, participantId: user.id, status: { not: 'withdrawn' } }, _count: { _all: true }, _sum: { wordCount: true } });
  if (!rows.length) return null;
  const entries = rows.reduce((a, r) => a + r._count._all, 0);
  const ok = rows.find((r) => r.status === 'approved');
  let rank: number | null = null;
  try {
    const board = shared || await boardFor(c, null);
    const me = board.find((r) => r.username === user.username);
    rank = me ? me.rank : null;
  } catch { rank = null; }
  const accepted = ok ? ok._count._all : 0;
  const S = c.settings || c.eventSettings || {};
  const need = S.certificateMin == null ? 1 : Number(S.certificateMin);
  const issued = await prisma.certificateIssue.findUnique({ where: { contestId_userId_kind: { contestId: c.contest.id, userId: user.id, kind: 'p' } }, select: { id: true } });
  return { entries, accepted, words: ok ? ok._sum.wordCount || 0 : 0, rank, certNeed: need, certificate: !!issued };
}

function aboutRules(c: EventContext, h: H) {
  const { t } = h;
  const contest = c.effectiveContest;
  const settings = c.settings;
  const pp = participation.read(settings);
  const rules: Loose = pp.rules || {};
  const tc = eventTypes.readTypeConfig(contest.type, settings.typeConfig) || {};
  const D = (k: string) => (contest[k] ? h.formatDate(contest[k], contest.timezone) : null);
  const n = (v: unknown) => h.formatNumber(v);
  const who: [string, string][] = [];
  const what: [string, string][] = [];
  const judge: [string, string][] = [];
  if (settings.minAccountAgeDays) who.push(['calendar-user', t('Wikimedia account at least {n} days old', { n: n(settings.minAccountAgeDays) })]);
  if (settings.minEditCount) who.push(['edit', t('At least {n} edits across Wikimedia projects', { n: n(settings.minEditCount) })]);
  if (settings.participantLimit) who.push(['users', t('Up to {n} participants', { n: n(settings.participantLimit) })]);
  if (settings.participationMode && settings.participationMode !== 'individual') who.push(['users-group', PARTICIPATION_MODES[settings.participationMode]]);
  if (['onwiki', 'campaign', 'list'].includes(pp.mode) && (pp as Loose).outsiders) who.push(['door-enter', t('Others may join too')]);
  if (D('registrationClosesAt')) who.push(['calendar-x', t('Joining closes on {d}', { d: D('registrationClosesAt') })]);
  const blindNow = !contest.resultsPublishedAt && (rules.blind === 'on' || ((rules.blind || 'auto') === 'auto' && ['photo', 'photowalk'].includes(contest.type)));
  who.push([settings.anonymousParticipants || blindNow ? 'eye-off' : 'eye', settings.anonymousParticipants || blindNow ? t('Participants stay anonymous until the results') : t('Participants are shown by name')]);
  if (tc.minWordCount) what.push(['align-justified', t('At least {n} words', { n: n(tc.minWordCount) })]);
  if (tc.minBytes) what.push(['ruler', t('At least {n} bytes', { n: n(tc.minBytes) })]);
  const madeFrom = contest.type === 'writing' && tc.createdDuringEventOnly && !tc.allowExpansions && (tc.createdFrom || tc.createdUntil);
  if (madeFrom) {
    const tz = time.isValidTimezone(contest.timezone) ? contest.timezone : 'UTC';
    const at = (v: unknown, fallback: unknown) => { const x = v ? time.zonedLocalToUtc(String(v), tz) : fallback; return x ? h.formatDate(x, contest.timezone) : '…'; };
    what.push(['calendar-plus', t('Created between {from} and {to}', { from: at(tc.createdFrom, contest.startDate), to: at(tc.createdUntil, contest.endDate) })]);
  } else if (tc.createdDuringEventOnly) what.push(['calendar-plus', t('Created during the event')]);
  if (contest.type === 'writing') {
    if (tc.minRefs) what.push(['quote', t('At least {n} references', { n: n(tc.minRefs) })]);
    if (tc.noDisambig) what.push(['arrows-split', t('No disambiguation pages')]);
    if (tc.rejectRedirects) what.push(['corner-down-right', t('No redirects')]);
    if (tc.mustBeCreator) what.push(['user-check', t('Only the page creator can submit it')]);
  }
  if ('allowExpansions' in tc) what.push([tc.allowExpansions ? 'arrow-up-right' : 'file-plus', tc.allowExpansions ? t('New articles and expansions both count') : t('New articles only')]);
  if (tc.allowExpansions && tc.minAddedWords) what.push(['trending-up', t('Improvements: at least {n} words added', { n: n(tc.minAddedWords) })]);
  if (tc.allowExpansions && tc.minOwnShare) what.push(['user-edit', t('Improvements: at least {n}% of the added text your own', { n: n(tc.minOwnShare) })]);
  if (tc.allowExpansions) what.push(['align-justified', t('For an improved article, only the words added during the event count')]);
  if (tc.maxEntriesPerParticipant) what.push(['photo', t('Up to {n} entries each', { n: n(tc.maxEntriesPerParticipant) })]);
  if (tc.minResolutionMegapixels) what.push(['dimensions', t('At least {n} megapixels', { n: n(tc.minResolutionMegapixels) })]);
  if (tc.uploadedDuringEventOnly) what.push(['upload', t('Uploaded during the event')]);
  if (tc.requiredCategory) what.push(['category', t('In the category {c}', { c: tc.requiredCategory })]);
  const photoEv = ['photo', 'photowalk'].includes(contest.type);
  if (photoEv && tc.freeLicenceOnly !== false) what.push(['license', t('Under a free licence')]);
  if (photoEv && tc.ownWorkOnly) what.push(['camera', t('Your own photos only')]);
  if (photoEv && Array.isArray(tc.awardCategories) && tc.awardCategories.length) what.push(['award', t('Award categories: {list}', { list: tc.awardCategories.map((a: unknown) => String(a).split('|')[0].trim()).filter(Boolean).join(', ') })]);
  if (tc.minStatements) what.push(['list-details', t('At least {n} statements', { n: n(tc.minStatements) })]);
  const elig = (pp as Loose).eligible;
  if (elig && elig.source && elig.source !== 'none') what.push(['list-check', t(({ page: 'Only articles listed on the event page', list: 'Only articles from the event list', category: 'Only articles in the event category', wikidata: 'Only articles from the event query' } as Record<string, string>)[elig.source] || 'Only listed articles')]);
  if (D('submissionDeadline')) what.push(['clock', t('Submit by {d}', { d: D('submissionDeadline') })]);
  if (settings.wordCountEnabled) what.push(['git-commit', rules.wordsAt === 'always' ? t('The latest version of the article counts') : rules.wordsAt === 'submit' ? t('The article as it was when submitted counts') : rules.wordsAt === 'review' ? t('The article as it was when reviewed counts') : rules.wordsAt === 'reviews' ? t('The article as it was when the reviews ended counts') : rules.wordsAt === 'event' ? t('The article as it was when the event ended counts') : t('The article as it was at the submission deadline counts')]);
  if (settings.wordCountEnabled && rules.ownWords === 'on') what.push(['user-edit', t('Only the words you added during the event count')]);
  what.push(['users-plus', ({ staff: t('Organizers may submit for others'), anyone: t('Anyone may submit an article for its author'), off: t('Only you can submit your articles') } as Record<string, string>)[rules.onBehalf] || t('Organizers may submit for others')]);
  what.push(['circle-minus', ({ participant: t('You can withdraw your own entries'), reviewers: t('Reviewers can remove entries'), both: t('You and the reviewers can remove entries'), off: t('Entries cannot be withdrawn') } as Record<string, string>)[rules.withdraw] || t('You can withdraw your own entries')]);
  let roundList: Loose[] = [];
  if (photoEv && settings.juryReviewEnabled) roundList = jsonList(settings.rounds);
  if (roundList.length) {
    const mName = (m: string) => t(({ yesno: 'Yes / No', stars: 'Stars', number: 'Score', rank: 'Ranking' } as Record<string, string>)[m] || 'Yes / No');
    const first = c.baseSettings ? c.baseSettings.reviewMethod : (settings.currentRound > 1 ? 'yesno' : settings.reviewMethod);
    judge.push(['stairs', t('Judged in {n} rounds', { n: n(roundList.length + 1) })]);
    judge.push(['circle-number-1', t('Round {n}', { n: n(1) }) + ': ' + mName(['stars', 'number'].includes(first) ? first : 'yesno') + (settings.currentRound === 1 || !settings.currentRound ? ' · ' + t('Under way') : '')]);
    roundList.forEach((r, i) => {
      const go = r.advance === 'accepted' ? t('All accepted entries') : r.advance === 'score' ? t('Score at least {n}', { n: n(r.minScore || 0) }) : t('Top {n}', { n: n(r.top || 10) });
      judge.push(['circle-number-' + Math.min(i + 2, 9), t('Round {n}', { n: n(i + 2) }) + ': ' + mName(r.method) + ' · ' + go + (settings.currentRound === i + 2 ? ' · ' + t('Under way') : '')]);
    });
  }
  if (settings.juryReviewEnabled) {
    if (!roundList.length) judge.push(['grid-scan', t('Reviewers judge each entry: {m}', { m: t(({ yesno: 'accept or reject', marks: 'accept or reject', stars: 'stars', number: 'a score' } as Record<string, string>)[settings.reviewMethod] || 'accept or reject') })]);
    if ((settings.requiredReviews || 1) > 1) judge.push(['users', t('{n} reviewers look at each entry', { n: n(settings.requiredReviews) })]);
    if (rules.maxReviews) judge.push(['lock', t('At most {n} reviews per entry', { n: n(rules.maxReviews) })]);
    if (rules.blind === 'on' || ((rules.blind || 'auto') === 'auto' && photoEv)) judge.push(['eye-off', t('Reviewers do not see who made the entries')]);
    if (settings.secretBallot) judge.push(['lock-square', t('Reviewers do not see each other’s marks')]);
    judge.push([rules.reviewerNames === 'no' ? 'user-off' : 'user-check', rules.reviewerNames === 'no' ? t("Reviewers' names are not shown") : t("Reviewers' names are shown")]);
  } else judge.push(['circle-check', t('No review: entries that meet the rules count')]);
  judge.push(['trophy', roundList.length ? t('Winners come from the last round') : settings.wordCountEnabled ? t('Results count accepted words') : settings.reviewMethod === 'stars' || settings.reviewMethod === 'number' ? t('Results count the reviewers\' scores') : t('Results count accepted articles')]);
  judge.push(['speakerphone', D('resultsAnnouncedAt') ? t('Results on {d}', { d: D('resultsAnnouncedAt') }) : ({ always: t('Results show as reviews come in'), afterReview: t('Results show once reviewing is done'), onDate: t('Results show on the results date'), manual: t('Results show when the organizers publish them') } as Record<string, string>)[rules.results] || t('Results show as reviews come in')]);
  if (rules.appeals && rules.appeals !== 'off') judge.push(['scale', t('Appeals: {what}, up to {n} each', { what: rules.appeals === 'any' ? t('any decision') : t('rejected entries'), n: n(rules.maxAppeals || 1) }) + (D('appealDeadline') ? ' · ' + t('until {d}', { d: D('appealDeadline') }) : '')]);
  else judge.push(['scale-outline', t('No appeals')]);
  const level = ({ submit: 0, list: 1, onwiki: 2, register: 2 } as Record<string, number>)[pp.mode] ?? 0;
  const whoLine = ([['users', 'Anyone'], ['list', 'People on the list'], ['user-check', pp.mode === 'onwiki' ? 'Signed up on the wiki page' : pp.mode === 'campaign' ? 'Registered for the Wikimedia event' : pp.mode === 'hashtag' ? 'Anyone who uses the hashtag' : 'Joined the event']][level] || ['users', 'Anyone']) as [string, string];
  return {
    who: [whoLine[0], t(whoLine[1])],
    groups: ([['Who can take part', 'user-question', who], ['What to submit', 'file-description', what], ['How it is judged', 'grid-scan', judge]] as [string, string, [string, string][]][])
      .filter(([, , list]) => list.length).map(([title, icon, items]) => ({ title, icon, items })),
  };
}

function display(f: eventTypes.FieldDef, value: unknown, h: H): string {
  if (f.type === 'bool') return h.t(value ? 'Yes' : 'No');
  if (f.type === 'choices') return ([] as unknown[]).concat(value as unknown[]).map((k) => (f.choices && f.choices[k as string]) || k).join(', ');
  if (f.type === 'list') return Array.isArray(value) && value.length ? value.join(', ') : '—';
  if (f.type === 'int' && value === 0 && /max/i.test(f.key)) return h.t('No limit');
  if (f.type === 'int') return h.formatNumber(value);
  return value === '' || value == null ? '—' : String(value);
}

export interface FrontOptions { user: Loose | null; features: Loose; h: H; wikiLocal: (db: string) => string }

async function perDayNow(contestId: number, wiki: string | null, from: Date, to: Date): Promise<{ day: string; n: number }[]> {
  const rows = await prisma.submission.findMany({ where: { contestId, status: { not: 'withdrawn' }, submittedAt: { gte: from, lte: to }, ...(wiki && { wiki }) }, select: { submittedAt: true } });
  const by = new Map<string, number>();
  for (const r of rows) { const k = new Date(r.submittedAt).toISOString().slice(0, 10); by.set(k, (by.get(k) || 0) + 1); }
  const out: { day: string; n: number }[] = [];
  for (let t = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()); t <= to.getTime(); t += 864e5) { const k = new Date(t).toISOString().slice(0, 10); out.push({ day: k, n: by.get(k) || 0 }); }
  return out;
}
async function perDay(c: EventContext): Promise<{ day: string; n: number }[] | null> {
  const start = c.contest.startDate ? new Date(c.contest.startDate) : null;
  if (!start || start.getTime() > Date.now() || !eventTypes.takesEntries(c.contest.type)) return null;
  const end = new Date(Math.min(Date.now(), c.contest.endDate ? new Date(c.contest.endDate).getTime() : Date.now()));
  if ((end.getTime() - start.getTime()) / 864e5 > 120) return null;
  const wiki = c.wikiScope ? c.wikiScope.wiki : null;
  const days = await memo(c.contest.id, `perday|${wiki || ''}`, 300_000, () => perDayNow(c.contest.id, wiki, start, end));
  return days.length > 1 && days.some((d) => d.n) ? days : null;
}

export async function frontModel(c: EventContext, o: FrontOptions): Promise<Loose> {
  const { user, h } = o;
  const { t } = h;
  const can = (p: string) => c.permissions.has(p);
  const contest = c.effectiveContest;
  const settings = c.settings;
  const typeDef = eventTypes.EVENT_TYPES[c.contest.type];
  const isAbout = !(typeDef.entries === false || typeDef.activity);
  const [list, roles, participants, blocked] = await Promise.all([
    members(c.contest.id),
    user ? membership.activeRoles(c.contest.id, user.id) : Promise.resolve([] as string[]),
    membership.participantCount(c.contest.id),
    user ? membership.isBlocked(c.contest.id, user.id) : Promise.resolve(false),
  ]);
  const inView = list.filter((m) => !m.wiki || !c.contextWiki || m.wiki === c.contextWiki.wiki);
  const byRole = (role: string) => [...new Map(inView.filter((m) => m.role === role).map((m) => [m.user.id, { ...person(m.user), ...(!can('manageEvent') && { lastLoginAt: null }) }])).values()];
  const eligibility = membership.checkEligibility({ user, contest: c.contest, settings, roles, participants, blocked });
  const pp = participation.read(settings);
  const joined = roles.includes('participant');
  const elsewhere = pp.mode === 'onwiki' || pp.mode === 'campaign';
  const showSignUp = user && (pp.mode === 'campaign' ? !!(pp as Loose).event : pp.page) && (elsewhere ? !joined : joined);
  const signUp = showSignUp ? { url: participation.signUpUrl(c.contest, settings, user!.username), onwiki: elsewhere, campaign: pp.mode === 'campaign' } : null;
  const parts = await wikiParts(c, list, o.wikiLocal, h);
  const requestable = !!user && !c.scope.isGlobalController && !c.contest.editionId;
  const bringWiki = requestable && !!c.series && !c.wikiScope ? { action: `${c.eventBase}/wikis/request` } : null;
  const common = {
    view: isAbout ? 'about' : 'show',
    can: { editEvent: can('editEvent'), manageParticipants: can('manageParticipants') },
    perDay: await perDay(c).catch(() => null),
    timeline: DATE_FIELDS.filter(([key]) => contest[key] && !['reviewOpensAt', 'reviewDeadline'].includes(key)).map(([key, label]) => ({ key, label, at: contest[key] })),
    wikiParts: parts,
    bringWiki,
    signUp,
  };

  if (!isAbout) {
    const tc = eventTypes.readTypeConfig(c.contest.type, settings.typeConfig);
    const ci = (() => { const v = json(contest.contactInfo, { page: contest.contactInfo }); return v && typeof v === 'object' ? v : { page: contest.contactInfo }; })();
    const hasSide = !c.series || !!c.wikiScope || !!bringWiki;
    const rules = !c.series || c.wikiScope ? {
      rows: [
        { text: PARTICIPATION_MODES[settings.participationMode] || '' },
        ...(settings.minAccountAgeDays ? [{ text: t('Wikimedia account at least {n} days old', { n: settings.minAccountAgeDays }) }] : []),
        ...(settings.minEditCount ? [{ text: t('At least {n} edits across Wikimedia projects', { n: settings.minEditCount }) }] : []),
        ...(settings.registrationRequired ? [{ text: t('Register before submitting') }] : []),
        ...(settings.participantLimit ? [{ text: t('Participant limit'), value: h.formatNumber(settings.participantLimit) }] : []),
        ...(typeDef.entries !== false ? [{ text: t('Review'), value: settings.juryReviewEnabled ? t(({ yesno: 'Yes / No', stars: 'Stars', number: 'A number in a range' } as Record<string, string>)[settings.reviewMethod] || 'Yes / No') : t('No review') }] : []),
        ...(settings.wordCountEnabled ? [{ text: t('Results count'), value: t('Words') }] : []),
        ...typeDef.fields.filter((f) => !['talkText', 'articleText', 'entryTemplate', 'entryTemplateOnTalk'].includes(f.key)).map((f) => ({ text: f.label, value: display(f, tc[f.key], h) })),
      ],
      contact: contest.contactInfo ? ([['page', 'Contact page', 'message'], ['eventPage', 'On-wiki event page', 'world'], ['email', 'Email', 'mail'], ['phone', 'Phone', 'phone'], ['website', 'Website', 'link']] as [string, string, string][])
        .filter(([k]) => ci[k]).map(([k, label, icon]) => {
          const val = String(ci[k]);
          const href = k === 'email' ? 'mailto:' + val : k === 'phone' ? 'tel:' + val : /^https?:/.test(val) ? val : null;
          return { icon, text: href ? (k === 'email' || k === 'phone' ? val : t(label)) : val, href, ext: !!href && /^https?:/.test(href) };
        }) : null,
      enabled: FEATURE_FIELDS.filter(([key]) => settings[key]).map(([, label]) => label),
    } : null;
    const entriesOn = typeDef.entries !== false;
    const wiki = c.wikiScope?.wiki;
    const hiddenNow = eventContext.hiddenFor(c.permissions, c.contest, settings);
    const juryShown = async () => {
      if (!entriesOn || hiddenNow) return null;
      const anyReview = settings.juryReviewEnabled || (await prisma.review.count({ where: { contestId: c.contest.id }, take: 1 })) > 0;
      const allowed = (pp as Loose).rules?.stats === 'anyone' || roles.includes('jury') || ['manageEvent', 'manageJury', 'reviewEvent', 'assignJury'].some((p) => c.scope.permissions.has(p));
      if (!anyReview || !allowed) return null;
      const [progress, activity] = await Promise.all([review.progress(c.contest.id, { wiki }), review.juryActivity(c.contest.id, { wiki })]);
      return { progress: { waiting: progress.waiting, decided: progress.decided, approved: progress.approved, rejected: progress.rejected }, activity: activity.map((j) => ({ id: j.id, username: j.username, reviews: j.reviews || 0, accepted: j.accepted || 0, rejected: j.rejected || 0, assigned: j.assigned ?? null, remaining: j.remaining ?? null, agreement: j.agreement ?? null, lastAt: j.lastAt || null })) };
    };
    const mineOf = async () => {
      if (!user || !entriesOn) return null;
      const m = await submission.myEntries(user.id, c.contest.id);
      const mm = hiddenNow && m ? submission.maskMine(m) : m;
      const needs = (mm.entries as Loose[]).filter((e) => ['rejected', 'disqualified', 'appealed'].includes(e.status) || (e.comments && e.comments.length));
      if (!needs.length) return [];
      return needs.slice(0, 50).map((e) => ({ id: e.id, title: e.title, url: entryUrl(e), status: e.status, words: settings.wordCountEnabled ? e.wordCount || 0 : 0, comments: e.comments || [] }));
    };
    const seeStats = !c.hiddenNow && (!!settings.publicStatisticsEnabled || can('viewStatistics'));
    const [stats, jury, myEntries] = await Promise.all([seeStats && entriesOn ? eventStats(c.contest, { wiki, ...statsPrivacy(c) }) : Promise.resolve(null), juryShown(), mineOf()]);
    const myReasons = (() => {
      if (!myEntries || !myEntries.length) return null;
      const keyOf = new Map<string, string>();
      for (const r of ALL_REASONS) { keyOf.set(r.toLowerCase(), r); keyOf.set(t(r).toLowerCase(), r); }
      const n = new Map<string, number>();
      for (const e of myEntries) for (const cm of e.comments as unknown[]) for (const part of String(cm || '').split(/;\s*|\n/)) { const k = keyOf.get(part.trim().toLowerCase()); if (k) n.set(k, (n.get(k) || 0) + 1); }
      return n.size ? [...n.entries()].sort((a, b) => b[1] - a[1]).map(([k, c]) => ({ reason: t(k), n: c })) : null;
    })();
    const teamPeople = Object.keys(registry.EVENT_ROLES).some((r) => can(registry.ROLE_MANAGEMENT_PERMISSION[r]));
    return { ...common, hasSide, rules, stats, jury, myEntries: myEntries && myEntries.length ? myEntries : null, myReasons, teamPeople };
  }

  const extras = extrasOf(settings);
  const ciA = (() => { const v = json(contest.contactInfo, { page: contest.contactInfo }); return v && typeof v === 'object' ? v : {}; })();
  const urlOf = (v: unknown) => (/^https?:/.test(String(v || '')) ? String(v) : v ? entryUrl({ wiki: contest.primaryWiki, title: v }) : null);
  const fountains = (c.eventWikis || []).filter((w) => w.fountainCode);
  const tags = jsonList(settings.trackHashtags) as unknown as string[];
  const groups = eventGroups(c);
  type Fact = { icon: string; label: string; value: string | { name: string; href: string }[]; href: string | null };
  const facts: Fact[] = [
    ...([['organizer', 'users-group', 'Organized by'], ['partner', 'heart-handshake', 'Partners'], ['sponsor', 'coin', 'Sponsors'], ['supporter', 'thumb-up', 'Supported by']] as [string, string, string][]).map(([role, icon, label]) => {
      const l = groups.filter((e) => e.role === role);
      return l.length ? { icon, label: t(label), value: l.map((e) => ({ name: e.name, href: orgHref(e.name) })), href: null } : null;
    }),
    ciA.eventPage ? { icon: 'world', label: t('On-wiki event page'), value: t('Open'), href: urlOf(ciA.eventPage) } : null,
    ciA.page ? { icon: 'message', label: t('Talk and questions'), value: t('Open'), href: urlOf(ciA.page) } : null,
    ciA.website ? { icon: 'link', label: t('Website'), value: String(ciA.website).replace(/^https?:\/\//, ''), href: String(ciA.website) } : null,
    ciA.email ? { icon: 'mail', label: t('Email'), value: String(ciA.email), href: 'mailto:' + ciA.email } : null,
    ...fountains.map((w) => ({ icon: 'droplet', label: t('On Fountain') + (fountains.length > 1 ? ' · ' + w.code : ''), value: String(w.fountainCode), href: 'https://fountain.toolforge.org/editathons/' + encodeURIComponent(w.fountainCode) })),
    tags.length ? { icon: 'hash', label: t('Hashtags'), value: tags.map((x) => '#' + x).join(' '), href: null } : null,
  ].filter(Boolean) as Fact[];

  const prizesOf = (s: unknown) => jsonList(s);
  const prizeGroups = [
    ...(c.series ? [{ label: c.series.title, icon: 'stack-2', prizes: prizesOf(c.series.prizes) }] : []),
    ...(c.edition ? [{ label: c.edition.identifier || c.edition.title, icon: 'calendar', prizes: prizesOf(c.edition.prizes) }] : []),
    { label: t('This event'), icon: 'calendar-event', prizes: extras.prizes },
  ].filter((g) => g.prizes.length);

  const organizersList = byRole('organizer');
  const reviewers = byRole('jury');
  const staffIds = [...new Set([...organizersList, ...reviewers].map((u: Loose) => u.id))];
  const staffUsers = staffIds.length ? await prisma.user.findMany({ where: { id: { in: staffIds } }, include: { globalRoles: true, wikiRoles: true } }) : [];
  const siteOf = new Map(staffUsers.map((u) => {
    const roles = [...permission.buildSubject(u).platformRoles];
    return [u.id, roles.filter((k) => !(roles.includes('superuser') && k === 'platform-admin')).map((k) => ({ key: k, label: registry.PLATFORM_ROLES[k]?.label || k }))];
  }));
  const teamHere = Object.keys(registry.EVENT_ROLES).some((r) => can(registry.ROLE_MANAGEMENT_PERMISSION[r]));

  const chatC = json(settings.extras);
  const chatOn = !!o.features.chat && chatC.chat !== false && contest.status !== 'archived' && !c.linkedFrom;
  const ciC = (() => { const v = json(contest.contactInfo, { page: contest.contactInfo }); return v && typeof v === 'object' ? v : { page: contest.contactInfo }; })();
  const evWiki = eventWikiPage(contest, settings);
  const rowsC: { icon: string; label: string; href: string; ext: boolean }[] = [];
  if (chatOn) rowsC.push({ icon: 'messages', label: t('Event chat'), href: user ? `/chat/e${c.contest.id}` : `/login?to=${encodeURIComponent(`/chat/e${c.contest.id}`)}`, ext: false });
  if (evWiki) { rowsC.push({ icon: 'world', label: t('On-wiki event page'), href: evWiki.page || '#', ext: true }); rowsC.push({ icon: 'message-circle', label: t('Talk page on the wiki'), href: evWiki.talk || '#', ext: true }); }
  for (const [k, label, icon] of [['page', 'Contact page', 'message'], ['email', 'Email', 'mail'], ['phone', 'Phone', 'phone'], ['website', 'Website', 'link']] as [string, string, string][]) {
    if (!ciC[k]) continue;
    const val = String(ciC[k]);
    const href = k === 'email' ? 'mailto:' + val : k === 'phone' ? 'tel:' + val : /^https?:/.test(val) ? val : entryUrl({ wiki: contest.primaryWiki, title: val });
    rowsC.push({ icon, label: k === 'email' || k === 'phone' ? val : t(label), href, ext: /^https?:/.test(href) });
  }
  const talkWiki = (c.wikiScope && c.wikiScope.wiki) || contest.primaryWiki;
  const orgs = organizersList.slice(0, 12).map((u) => ({
    ...u,
    talk: entryUrl({ wiki: talkWiki, title: 'User talk:' + u.username }),
    chat: user && o.features.directMessages && u.id && u.id !== user.id ? `/chat/@${String(u.username).replace(/ /g, '_')}` : null,
  }));
  const contact = contest.contactInfo || chatOn || (evWiki && evWiki.talk) || organizersList.length
    ? { rows: rowsC, addPage: !evWiki && can('editEvent') ? `${c.base}/config#access` : null, orgs }
    : null;

  const wikiNow = c.wikiScope?.wiki || null;
  const rankShown = rankingFor(c).visible;
  const board = rankShown ? await boardFor(c, wikiNow).catch(() => null) : null;
  return {
    ...common,
    board: rankShown ? await boardCard(c, user, board) : null,
    announce: extras.announcements.length || can('editEvent') ? { items: [...extras.announcements].reverse().slice(0, 3), canPost: can('editEvent') } : null,
    myProgress: user ? await myProgress(c, user, wikiNow ? null : board) : null,
    description: contest.description || '',
    facts,
    prizeGroups,
    topics: extras.topics.length || extras.topicsPage ? { list: extras.topics.slice(0, 40), page: extras.topicsPage ? (/^https?:/.test(extras.topicsPage) ? extras.topicsPage : entryUrl({ wiki: contest.primaryWiki, title: extras.topicsPage })) : null } : null,
    eligibility: user && !eligibility.alreadyJoined && !(c.scope.eventRoles || []).length ? eligibility : null,
    join: { loggedIn: !!user, registrationRequired: !!settings.registrationRequired, isParticipant: joined },
    faq: extras.faq,
    team: {
      groups: groups.filter((e) => e.role === 'organizer').map((e) => ({ name: e.name, href: orgHref(e.name) })),
      organizers: organizersList.slice(0, 30).map((u: Loose) => ({ ...u, rights: siteOf.get(u.id) || [] })),
      reviewers: reviewers.slice(0, 30).map((u: Loose) => ({ ...u, rights: siteOf.get(u.id) || [] })),
      settings: teamHere ? `${c.base}/participants` : null,
    },
    rules: aboutRules(c, h),
    contact,
  };
}
