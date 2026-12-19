import { commonsImage } from '../commonsImage';
import { eventTypes, participation, organizers, eventContext, time, wordCount } from '@zury/core';
import type { Loose } from '@zury/core';

const { EVENT_TYPES, parseTypeConfig, readTypeConfig } = eventTypes;
const { zonedLocalToUtc, utcToZonedLocal, isValidTimezone } = time;

export const WIKI_DBNAME = /^[a-z][a-z0-9_]*(wiki|wiktionary|wikibooks|wikinews|wikiquote|wikisource|wikiversity|wikivoyage)$/;
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LANGUAGE_CODE = /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i;

export const PROJECT_CATEGORIES: Record<string, string> = {
  glam: 'GLAM (galleries, libraries, archives, museums)',
  education: 'Education',
  heritage: 'Heritage and monuments',
  nature: 'Nature and environment',
  culture: 'Arts and culture',
  gender: 'Gender gap and diversity',
  science: 'Science and technology',
  health: 'Health and medicine',
  history: 'History',
  geography: 'Places and geography',
  language: 'Language and literature',
  sports: 'Sports',
  community: 'Community building',
  other: 'Other',
};

export const DATE_FIELDS: [string, string][] = [
  ['registrationOpensAt', 'Registration opens'],
  ['registrationClosesAt', 'Registration closes'],
  ['startDate', 'Event starts'],
  ['endDate', 'Event ends'],
  ['submissionOpensAt', 'Submissions open'],
  ['submissionDeadline', 'Submission deadline'],
  ['reviewOpensAt', 'Review opens'],
  ['reviewDeadline', 'Review deadline'],
  ['appealDeadline', 'Appeal deadline'],
  ['resultsAnnouncedAt', 'Results announced'],
];

const KEEP_IF_UNSENT = [...DATE_FIELDS.map(([k]) => k), 'juryReviewEnabled', 'participationMode', 'minAccountAgeDays', 'minEditCount', 'participantLimit', 'anonymousParticipants', 'registrationRequired', 'selfReview', 'mainCategory', 'contributionDiscoveryEnabled', 'publicStatisticsEnabled', 'appealsEnabled', 'participantNotificationsEnabled', 'juryStatsEnabled', 'secretBallot'];

const DATE_ORDER: [string, string][] = [
  ['registrationOpensAt', 'registrationClosesAt'],
  ['startDate', 'endDate'],
  ['submissionOpensAt', 'submissionDeadline'],
  ['reviewOpensAt', 'reviewDeadline'],
  ['submissionDeadline', 'reviewDeadline'],
  ['submissionDeadline', 'appealDeadline'],
  ['reviewDeadline', 'resultsAnnouncedAt'],
  ['startDate', 'submissionDeadline'],
];

export const FEATURE_FIELDS: [string, string, string][] = [
  ['appealsEnabled', 'Appeals', 'Participants can appeal decisions.'],
  ['contributionDiscoveryEnabled', "Track participants' edits", "Participants' edits during the event are found automatically."],
  ['publicStatisticsEnabled', 'Public statistics', 'Anyone can see the statistics page.'],
  ['participantNotificationsEnabled', 'Participant notifications', 'Participants are notified about their entries.'],
];

export const PARTICIPATION_MODES: Record<string, string> = { individual: 'Individuals only', team: 'Teams only', both: 'Individuals and teams' };

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const bool = (v: unknown): boolean => v === 'on' || v === 'true' || v === true;
const lines = (v: unknown): string[] => str(Array.isArray(v) ? v.join('\n') : v).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const listOf = (v: unknown): string[] => [...new Set(str(Array.isArray(v) ? v.join('\n') : v).split(/[\s,]+/).filter(Boolean))];

export function slugify(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80).replace(/-+$/, '');
}

function imageUrl(value: string, errors: Record<string, string>, key: string): string | null {
  const v = commonsImage(value);
  if (v === false) { errors[key] = 'Use a Wikimedia Commons file: File:Name.svg, its Commons page link or its upload.wikimedia.org link.'; return null; }
  return v;
}

function intField(value: unknown, { min, max, optional = false }: { min: number; max: number; optional?: boolean }, errors: Record<string, string>, key: string): number | null {
  const s = str(value);
  if (s === '') return optional ? null : min;
  const n = Number(s);
  if (!Number.isInteger(n) || n < min || n > max) {
    errors[key] = `Enter a whole number from ${min} to ${max}${optional ? ', or leave blank' : ''}.`;
    return null;
  }
  return n;
}

function readExtras(settings: Loose | null | undefined): Loose {
  let x: Loose = {};
  try { x = JSON.parse((settings && settings.extras) || '{}') || {}; } catch { x = {}; }
  const listOn = typeof x.worklist === 'boolean' ? x.worklist : Number((/^{"n":(\d+)/.exec((settings && settings.worklist) || '') || [])[1] || 0) > 0;
  return { prizes: x.prizes || [], topicsPage: x.topicsPage || '', topics: x.topics || [], announcements: x.announcements || [], chat: x.chat !== false, juryChat: x.juryChat !== false, worklist: listOn, remind: x.remind === true };
}
function parseExtras(body: Loose, previous: string): string {
  const prizes = lines(body.extras_prizes).slice(0, 30).map((l) => { const [place, ...rest] = l.split('|'); return rest.length ? { place: place.trim().slice(0, 60), prize: rest.join('|').trim().slice(0, 300) } : { place: '', prize: place.trim().slice(0, 300) }; });
  const topics = lines(body.extras_topics).slice(0, 200).map((s) => s.slice(0, 200));
  return JSON.stringify({ prizes, topicsPage: String(body.extras_topicsPage || '').trim().slice(0, 300), topics, announcements: readExtras({ extras: previous }).announcements, reviewsReopenedAt: eventContext.reviewsReopenedAt({ extras: previous }) || undefined, chat: body.extras_chat !== 'off', juryChat: body.extras_juryChat !== 'off', worklist: body.extras_worklist === 'on', remind: body.extras_remind === 'on', proof: (() => { try { return JSON.parse(previous || '{}').proof; } catch { return undefined; } })() });
}
function extrasToForm(settings: Loose | null | undefined): Loose {
  const x = readExtras(settings);
  return {
    extras_prizes: x.prizes.map((p: Loose) => (p.place ? `${p.place} | ${p.prize}` : p.prize)).join('\n'),
    extras_topicsPage: x.topicsPage,
    extras_topics: x.topics.join('\n'),
    extras_chat: x.chat ? 'on' : 'off',
    extras_juryChat: x.juryChat ? 'on' : 'off',
    extras_worklist: x.worklist ? 'on' : 'off',
    extras_remind: x.remind ? 'on' : 'off',
  };
}

export interface Catalog { empty: boolean; known: (w: string) => boolean; open: (w: string) => boolean; language: (c: string) => boolean; wikiLanguage?: (w: string) => string | null }
export const PERMISSIVE: Catalog = { empty: true, known: () => true, open: () => true, language: () => true };

function fromChoices(input: Loose, type: string): Loose {
  const b = { ...input };
  if (b.reviewMethodChoice) {
    b.reviewMethod = b.reviewMethodChoice === 'anynumber' ? 'number' : b.reviewMethodChoice;
    if (b.reviewMethodChoice === 'anynumber') { b.scoreMin = ''; b.scoreMax = ''; }
  }
  if (b.reviewersChoice) b.reviewers = ({ jury: ['jury'], admins: ['localAdmins'], anyone: ['jury', 'localAdmins', 'participants'] } as Loose)[b.reviewersChoice] || ['jury'];
  if (b.rule_resultsHow) b.rule_results = b.rule_resultsHow === 'manual' ? 'manual' : ['always', 'afterReview', 'onDate'].includes(b.rule_resultsWhen) ? b.rule_resultsWhen : 'always';
  if (b.rule_hidden === 'on') Object.assign(b, { rule_seeOthers: 'no', rule_results: 'manual', rule_stats: 'organizers', rule_reviewerNames: 'no', rule_appealsPublic: 'no' });
  if (b.rule_seeOthers) b.secretBallot = b.rule_seeOthers === 'no' ? 'on' : '';
  if (b.rule_stats) b.juryStatsEnabled = b.rule_stats === 'anyone' ? 'on' : '';
  if (b.rule_appeals) b.appealsEnabled = b.rule_appeals !== 'off' ? 'on' : '';
  if (b.rule_results) b.publicStatisticsEnabled = b.rule_results !== 'manual' ? 'on' : '';
  if ('participation_who' in b) {
    b.participantNotificationsEnabled = 'on';
    if (b.sub_window !== 'on') { b.submissionOpensAt = ''; b.submissionDeadline = ''; }
    if (b.participation_who !== 'hashtag') { b.trackHashtags = ''; b.trackCategories = ''; }
    if (b.type_entryTemplateOnTalk === '') delete b.type_entryTemplateOnTalk;
  }
  return b;
}

function applyRule3(raw: Loose): Loose {
  const body = { ...raw };
  if (['new', 'both', 'any'].includes(body.articleKind)) {
    if (body.articleKind === 'any') delete body.type_createdDuringEventOnly; else body.type_createdDuringEventOnly = 'on';
    if (body.articleKind === 'both') body.type_allowExpansions = 'on'; else delete body.type_allowExpansions;
  }
  delete body.articleKind;
  const keys = Object.keys(body).filter((k) => k.startsWith('rule3_'));
  if (!keys.length) return body;
  const warn = new Set(([] as unknown[]).concat(body.type_warnOnly || []).filter(Boolean) as string[]);
  for (const k of keys) {
    const key = k.slice(6);
    const state = body[k];
    warn.delete(key);
    if (state === 'warn') warn.add(key);
    if (key === 'created') { if (state === 'off') delete body.type_createdDuringEventOnly; else body.type_createdDuringEventOnly = 'on'; }
    if (state === 'off') {
      if (key === 'size') body.type_minBytes = '0';
      if (key === 'words') body.type_minWordCount = '0';
      if (key === 'share') body.type_minOwnShare = '0';
      if (key === 'eligible') body.eligible_source = 'none';
      if (key === 'namespace') body.eligibleNamespaces = '';
      if (key === 'refs') body.type_minRefs = '0';
    }
    const FLAG: Record<string, string> = { disambig: 'type_noDisambig', redirect: 'type_rejectRedirects', creator: 'type_mustBeCreator' };
    if (FLAG[key]) { if (state === 'off') delete body[FLAG[key]]; else body[FLAG[key]] = 'on'; }
    delete body[k];
  }
  body.type_warnOnly = [...warn];
  return body;
}

export interface Parsed {
  type: string;
  errors: Record<string, string>;
  series: { slug: string; edition: string | null; title: string } | null;
  autoSlug: boolean;
  contest: Loose;
  settings: Loose;
  form: Loose;
  lockedRefused?: string[];
  unsent?: string[];
}

export function parse(rawBody: Loose, { type, wikiAllowed, catalog = PERMISSIVE }: { type: string; wikiAllowed: (w: string) => boolean; catalog?: Catalog }): Parsed {
  const body = fromChoices(applyRule3(rawBody), type);
  const errors: Record<string, string> = {};
  const typeDef = EVENT_TYPES[type];

  const title = str(body.title);
  if (title.length < 3 || title.length > 200) errors.title = 'Enter a title of 3 to 200 characters.';

  const seriesRaw = str(body.seriesSlug);
  const seriesIsSlug = SLUG.test(seriesRaw.toLowerCase());
  const seriesSlug = seriesIsSlug ? seriesRaw.toLowerCase() : slugify(seriesRaw).slice(0, 40).replace(/-+$/, '');
  const seriesTitle = seriesRaw && !seriesIsSlug ? seriesRaw.slice(0, 200) : '';
  const edition = str(body.edition).toLowerCase();
  const inSeries = !!(seriesRaw || edition);
  if (inSeries) {
    if (!seriesSlug || seriesSlug.length > 40 || eventContext.RESERVED.has(seriesSlug)) errors.seriesSlug = 'Use a name in Latin letters or numbers, e.g. Wiki Loves Monuments.';
    if (edition && !/^[a-z0-9][a-z0-9-]{0,19}$/.test(edition)) errors.edition = 'Use a short edition such as 2026.';
  }

  const typedSlug = str(body.slug).toLowerCase();
  const fallbackSlug = (edition ? type : slugify(title)) || type || 'event';
  let slug = typedSlug || fallbackSlug;
  const autoSlug = !typedSlug || (inSeries && !SLUG.test(typedSlug));
  if (autoSlug) slug = fallbackSlug.slice(0, 80).replace(/-+$/, '');
  if (!SLUG.test(slug) || slug.length > 80) errors.slug = 'Use lowercase Latin letters, numbers and single hyphens, e.g. dhaka-photowalk-2026.';
  else if (!inSeries && (eventContext.RESERVED.has(slug) || eventContext.EVENTS_RESERVED.has(slug))) errors.slug = 'This address is used by Zury itself; choose another.';

  const category = PROJECT_CATEGORIES[body.category] ? body.category : '';
  const previousEditionUrl = str(body.previousEditionUrl);
  if (previousEditionUrl && (!/^https?:\/\/\S+$/.test(previousEditionUrl) || previousEditionUrl.length > 500)) errors.previousEditionUrl = 'Enter a full link, e.g. https://…';
  const mainCategory = str(body.mainCategory).replace(/^Category:/i, '').trim();
  if (mainCategory.length > 200 || /[#<>[\]{}|]/.test(mainCategory)) errors.mainCategory = 'Enter a category name without the "Category:" prefix.';

  const description = str(body.description);
  if (description.length > 5000) errors.description = 'At most 5000 characters.';
  const nameList = (v: unknown): string[] => (Array.isArray(v) ? v : typeof v === 'string' && v.trim() ? [v] : []).map((x) => String(x).trim()).filter(Boolean);
  const organizingCommunity = organizers.ROLES.some((r: string) => `org_${r}` in body)
    ? organizers.textOf(Object.fromEntries(organizers.ROLES.map((r: string) => [r, nameList(body[`org_${r}`])])) as never)
    : String(body.organizingCommunity || '').trim();
  if (organizingCommunity.length > 4000) errors.organizingCommunity = 'Too many names.';
  const contactKeys = ['page', 'eventPage', 'email', 'phone', 'website'];
  const contactInfo = contactKeys.some((k) => `contact_${k}` in body)
    ? (() => { const o = Object.fromEntries(contactKeys.map((k) => [k, str(body[`contact_${k}`]).slice(0, 300)]).filter(([, x]) => x)); return Object.keys(o).length ? JSON.stringify(o) : ''; })()
    : str(body.contactInfo);
  if (body.contact_email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(str(body.contact_email))) errors.contactInfo = 'Enter a valid email address.';
  if (contactInfo.length > 500) errors.contactInfo = 'At most 500 characters.';

  const primaryWiki = str(body.primaryWiki).toLowerCase();
  if (!WIKI_DBNAME.test(primaryWiki) && catalog.empty) errors.primaryWiki = 'Choose a wiki.';
  else if (!catalog.known(primaryWiki)) errors.primaryWiki = 'This wiki does not exist.';
  else if (!catalog.open(primaryWiki)) errors.primaryWiki = 'This wiki is closed.';
  else if (!wikiAllowed(primaryWiki)) errors.primaryWiki = "You can't use this wiki as the primary wiki.";

  const additionalWikis = listOf(body.additionalWikis).map((w) => w.toLowerCase()).filter((w) => w !== primaryWiki);
  const unknownWiki = additionalWikis.find((w) => (catalog.empty ? !WIKI_DBNAME.test(w) : !catalog.known(w)));
  if (unknownWiki) errors.additionalWikis = `Unknown wiki: ${unknownWiki}`;
  else if (additionalWikis.length > 20) errors.additionalWikis = 'At most 20 additional wikis.';

  const language = str(body.language) || (catalog.wikiLanguage && catalog.wikiLanguage(primaryWiki)) || 'en';
  if (!LANGUAGE_CODE.test(language) || !catalog.language(language)) errors.language = 'Unknown language.';
  const timezone = str(body.timezone);
  if (!timezone) errors.timezone = 'Choose a time zone.';
  else if (!isValidTimezone(timezone)) errors.timezone = 'Unknown time zone.';
  const visibility = ['private', 'unlisted'].includes(body.visibility) ? body.visibility : 'public';

  const logoUrl = imageUrl(str(body.logoUrl), errors, 'logoUrl');
  const bannerUrl = imageUrl(str(body.bannerUrl), errors, 'bannerUrl');

  const dates: Record<string, Date | null> = {};
  for (const [key, label] of DATE_FIELDS) {
    const raw = str(body[key]);
    dates[key] = null;
    if (!raw) continue;
    const parsed = isValidTimezone(timezone) ? zonedLocalToUtc(raw, timezone) : null;
    if (!parsed) errors[key] = `${label}: enter a valid date and time.`;
    else dates[key] = parsed;
  }
  if (body.rule_results === 'onDate' && 'resultsAnnouncedAt' in body && !dates.resultsAnnouncedAt && !errors.resultsAnnouncedAt) errors.resultsAnnouncedAt = 'Choose the results date.';
  const labelOf = Object.fromEntries(DATE_FIELDS);
  for (const [a, b] of DATE_ORDER) {
    if (dates[a] && dates[b] && dates[a]! > dates[b]! && !errors[b]) errors[b] = `Must not be before "${labelOf[a]}".`;
  }

  const participationMode = PARTICIPATION_MODES[body.participationMode] ? body.participationMode : 'individual';
  const settings: Loose = {
    registrationRequired: bool(body.registrationRequired),
    participationMode,
    minAccountAgeDays: intField(body.minAccountAgeDays, { min: 0, max: 36500 }, errors, 'minAccountAgeDays'),
    minEditCount: intField(body.minEditCount, { min: 0, max: 10000000 }, errors, 'minEditCount'),
    participantLimit: intField(body.participantLimit, { min: 1, max: 1000000, optional: true }, errors, 'participantLimit'),
    allowJuryParticipation: bool(body.allowJuryParticipation),
    allowOrganizerParticipation: bool(body.allowJuryParticipation),
    anonymousParticipants: bool(body.anonymousParticipants),
  };
  Object.assign(settings, participation.parse(body, errors));
  if (typeof settings.participation === 'string') {
    const days = str(body.rule_dueDays) === '' ? null : Number(body.rule_dueDays);
    if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 365)) errors.rule_dueDays = 'Enter a number of days from 1 to 365, or leave it empty.';
    try {
      const pj = JSON.parse(settings.participation);
      pj.rules = { ...(pj.rules || {}), dueDays: days !== null && Number.isInteger(days) && days >= 1 && days <= 365 ? days : null };
      settings.participation = JSON.stringify(pj);
    } catch {}
  }
  if ('extras_present' in body) settings.extras = parseExtras(body, body.extras_previous);
  const namespaces = listOf(body.eligibleNamespaces).map(Number);
  if (namespaces.some((n) => !Number.isInteger(n) || n < 0 || n > 9999)) errors.eligibleNamespaces = 'Use namespace numbers such as 0 or 6.';
  settings.eligibleNamespaces = JSON.stringify(namespaces.filter(Number.isInteger));

  settings.editSummary = String(body.editSummary || '').slice(0, 1000).trim();
  const tagField = body.participation_who === 'hashtag' ? 'participation_hashtags' : 'trackHashtags';
  const hashtags = String(body[tagField] || '').split(/[\s,]+/).map((x) => x.replace(/^#+/, '')).filter(Boolean);
  if (hashtags.some((x) => !/^[\p{L}\p{M}\p{N}_-]{2,50}$/u.test(x))) errors[tagField] = 'Use hashtags of letters, numbers, - and _ such as wam2026.';
  else if (hashtags.length > 10) errors[tagField] = 'At most 10 hashtags.';
  else if (!hashtags.length && body.participation_who === 'hashtag' && !lines(body.trackCategories).length) errors[tagField] = 'Enter a hashtag such as #WPWP, or a category.';
  const categories = lines(body.trackCategories).map((c) => c.replace(/^Category:/i, '').trim());
  if (categories.some((c) => c.length > 200 || /[#<>[\]{}|]/.test(c))) errors.trackCategories = 'Enter category names without the "Category:" prefix.';
  else if (categories.length > 10) errors.trackCategories = 'At most 10 categories.';
  let marks: Loose[] = [];
  try { marks = JSON.parse(str(body.marks) || '[]'); } catch { errors.marks = 'The marks could not be read.'; }
  if (!Array.isArray(marks)) marks = [];
  marks = marks
    .map((m, i) => {
      const guide = String(body[`markGuide_${i}`] ?? m?.guide ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
      return {
        name: String(m?.name || '').trim().slice(0, 60),
        values: (Array.isArray(m?.values) ? m.values : []).map((v: Loose) => ({ label: String(v?.label || '').trim().slice(0, 40), points: Number(v?.points) })).filter((v: Loose) => v.label),
        ...(guide && { guide }),
      };
    })
    .filter((m) => m.name);
  if (marks.length > 10) errors.marks = 'At most 10 marks.';
  else if (marks.some((m) => !m.values.length || m.values.length > 10)) errors.marks = 'Each mark needs 1 to 10 values.';
  else if (marks.some((m) => m.values.some((v: Loose) => !Number.isInteger(v.points) || v.points < -100 || v.points > 100))) errors.marks = 'Points must be whole numbers from -100 to 100.';
  settings.marks = JSON.stringify(marks);
  settings.reviewAssignment = ['assigned', 'equal', 'fixed'].includes(body.reviewAssignment) ? body.reviewAssignment : 'open';
  settings.assignPerJuror = settings.reviewAssignment === 'fixed' ? intField(body.assignPerJuror, { min: 1, max: 100000 }, errors, 'assignPerJuror') ?? 1 : 0;
  settings.rankBy = ['words', 'points', 'both'].includes(body.rankBy) ? body.rankBy : 'articles';
  settings.reviewMethod = ['stars', 'number', 'marks'].includes(body.reviewMethod) ? body.reviewMethod : 'yesno';
  const num = (v: unknown) => (str(v) === '' ? null : Number(v));
  settings.scoreMin = settings.reviewMethod === 'number' ? num(body.scoreMin) : 0;
  settings.scoreMax = settings.reviewMethod === 'number' ? num(body.scoreMax) : 10;
  if ([settings.scoreMin, settings.scoreMax].some((n) => n !== null && !Number.isFinite(n))) errors.scoreMax = 'Enter numbers for the range, or leave it empty.';
  else if (settings.scoreMin !== null && settings.scoreMax !== null && settings.scoreMax <= settings.scoreMin) errors.scoreMax = 'The highest score must be above the lowest.';
  if (settings.reviewMethod === 'marks' && !marks.length) errors.marks = 'Add at least one mark, or choose another way to judge.';
  const reviewers = listOf(body.reviewers).filter((r) => ['jury', 'localAdmins', 'participants'].includes(r));
  settings.reviewers = JSON.stringify(reviewers.length ? reviewers : ['jury']);
  settings.selfReview = bool(body.selfReview);
  settings.juryReviewEnabled = bool(body.juryReviewEnabled);
  settings.juryStatsEnabled = bool(body.juryStatsEnabled);
  const wcRaw = String(body.wordCountMethod || '');
  const wcOld = wordCount.htmlOptions(wcRaw);
  const wcBase = wcRaw.split('+')[0];
  settings.wordCountMethod = wcBase === 'html' || wcBase === 'strict'
    ? wordCount.methodName('html', {
      strict: wcBase === 'strict' || wcOld.strict,
      tables: body.wc_tables === undefined ? wcOld.tables : body.wc_tables === 'on',
      noLatin: body.wc_latin === undefined ? wcOld.noLatin : body.wc_latin === 'off',
    })
    : 'auto';
  settings.requiredReviews = intField(body.requiredReviews, { min: 1, max: 20 }, errors, 'requiredReviews') ?? 1;
  settings.decisionRule = ['stars', 'number'].includes(settings.reviewMethod) ? 'score' : ['majority', 'unanimous', 'any', 'veto', 'first', 'last', 'score'].includes(body.decisionRule) ? body.decisionRule : 'majority';
  settings.tieBreak = ['accept', 'wait'].includes(body.tieBreak) ? body.tieBreak : 'reject';
  settings.passScore = Math.max(0, Math.min(1000, Number(body.passScore) || 0));
  const topScore = settings.reviewMethod === 'stars' ? 5 : settings.reviewMethod === 'number' && settings.scoreMax !== null ? settings.scoreMax : null;
  if (topScore !== null && settings.passScore > topScore) errors.passScore = 'The pass mark cannot be above the highest score.';
  if (body.certificateMin !== undefined) settings.certificateMin = intField(body.certificateMin, { min: 0, max: 10000 }, errors, 'certificateMin') ?? 1;
  settings.secretBallot = body.secretBallot === 'on' || body.secretBallot === '1';
  settings.trackHashtags = JSON.stringify([...new Set(hashtags)]);
  settings.trackCategories = JSON.stringify([...new Set(categories)]);
  for (const [key] of FEATURE_FIELDS) settings[key] = bool(body[key]);
  if (settings.rankBy === 'points' && settings.reviewMethod === 'yesno') settings.rankBy = 'articles';
  if (!reviewers.includes('jury')) { settings.reviewAssignment = 'open'; settings.assignPerJuror = 0; }
  const maxRev = Number.parseInt(String(body.rule_maxReviews ?? ''), 10);
  if (Number.isInteger(maxRev) && maxRev > 0 && maxRev < settings.requiredReviews) errors.rule_maxReviews = 'Must not be below the reviews each entry needs.';

  const typeInput = Object.fromEntries(typeDef.fields.map((f) => [f.key, body[`type_${f.key}`]]));
  const typeResult = parseTypeConfig(type, typeInput);
  for (const [k, v] of Object.entries(typeResult.errors)) errors[`type_${k}`] = v;
  if (type === 'writing') {
    const made: Record<string, Date | null> = {};
    for (const k of ['createdFrom', 'createdUntil']) {
      const raw = str(typeResult.values[k]).slice(0, 16);
      typeResult.values[k] = raw;
      made[k] = null;
      if (!raw) continue;
      made[k] = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) && isValidTimezone(timezone) ? zonedLocalToUtc(raw, timezone) : null;
      if (!made[k]) errors[`type_${k}`] = 'Enter a valid date and time.';
    }
    if (made.createdFrom && made.createdUntil && made.createdFrom > made.createdUntil) errors.type_createdUntil = 'Must not be before the start.';
  }
  settings.typeConfig = JSON.stringify(typeResult.values);
  settings.wordCountEnabled = ['words', 'both'].includes(settings.rankBy) || Number(typeResult.values.minWordCount) > 0 || Number(typeResult.values.minAddedWords) > 0;

  return {
    type,
    errors,
    series: seriesSlug ? { slug: seriesSlug, edition: edition || null, title: seriesTitle } : null,
    autoSlug,
    contest: { title, slug, description, organizingCommunity, category, previousEditionUrl, mainCategory, primaryWiki, language, timezone, visibility, contactInfo, logoUrl, bannerUrl, ...dates },
    settings,
    form: { ...body, slug: typedSlug && !autoSlug ? typedSlug : slug, type },
    unsent: KEEP_IF_UNSENT.filter((k) => !(k in body)),
  };
}

export const defaultSettings = (type: string): Loose => eventContext.defaultSettings(type);

export function toForm(contest: Loose, settings: Loose | null): Loose {
  const form: Loose = {
    type: contest.type,
    title: contest.title,
    slug: contest.slug,
    seriesSlug: contest.editionOf ? contest.editionOf.series.slug : contest.series ? contest.series.slug : '',
    edition: contest.editionOf ? contest.editionOf.slug : '',
    description: contest.description,
    organizingCommunity: contest.organizingCommunity,
    ...Object.fromEntries(organizers.ROLES.map((r: string) => [`org_${r}`, organizers.entriesOf(contest.organizingCommunity).filter((e: Loose) => e.role === r).map((e: Loose) => e.name)])),
    category: contest.category || '',
    previousEditionUrl: contest.previousEditionUrl || '',
    mainCategory: contest.mainCategory || '',
    primaryWiki: contest.primaryWiki,
    additionalWikis: (() => { try { return JSON.parse(contest.additionalWikis || '[]').join('\n'); } catch { return ''; } })(),
    language: contest.language,
    timezone: contest.timezone,
    visibility: contest.visibility,
    contactInfo: contest.contactInfo,
    logoUrl: contest.logoUrl || '',
    bannerUrl: contest.bannerUrl || '',
  };
  for (const [key] of DATE_FIELDS) form[key] = utcToZonedLocal(contest[key], contest.timezone);
  const s = settings || defaultSettings(contest.type);
  const arr = (j: unknown, d = '[]') => { try { return JSON.parse(String(j || d)); } catch { return JSON.parse(d); } };
  Object.assign(form, {
    registrationRequired: s.registrationRequired,
    participationMode: s.participationMode,
    minAccountAgeDays: String(s.minAccountAgeDays),
    minEditCount: String(s.minEditCount),
    participantLimit: s.participantLimit == null ? '' : String(s.participantLimit),
    allowJuryParticipation: s.allowJuryParticipation || s.allowOrganizerParticipation,
    allowOrganizerParticipation: s.allowOrganizerParticipation,
    anonymousParticipants: s.anonymousParticipants,
    eligibleNamespaces: arr(s.eligibleNamespaces).join(', '),
    marks: s.marks || '[]',
    requiredReviews: String(s.requiredReviews || 1),
    decisionRule: s.decisionRule || 'majority',
    tieBreak: s.tieBreak || 'reject',
    passScore: String(s.passScore ?? 0),
    certificateMin: String(s.certificateMin ?? 1),
    secretBallot: Boolean(s.secretBallot),
    reviewAssignment: s.reviewAssignment || 'open',
    assignPerJuror: String(s.assignPerJuror || ''),
    rankBy: s.rankBy || 'articles',
    reviewMethod: s.reviewMethod || 'yesno',
    scoreMin: s.scoreMin == null ? '' : String(s.scoreMin),
    scoreMax: s.scoreMax == null ? '' : String(s.scoreMax),
    reviewers: arr(s.reviewers, '["jury"]'),
    selfReview: Boolean(s.selfReview),
    juryReviewEnabled: s.juryReviewEnabled !== false,
    juryStatsEnabled: s.juryStatsEnabled !== false,
    ...(() => {
      const m = String(s.wordCountMethod || 'auto');
      const o = wordCount.htmlOptions(m);
      const html = wordCount.methodFor('', m) === 'html';
      return { wordCountMethod: html ? (o.strict ? 'strict' : 'html') : 'auto', wc_tables: o.tables ? 'on' : '', wc_latin: o.noLatin ? 'off' : 'on' };
    })(),
    editSummary: s.editSummary || '',
    trackHashtags: arr(s.trackHashtags).map((h: string) => `#${h}`).join(' '),
    participation_hashtags: arr(s.trackHashtags).map((h: string) => `#${h}`).join(' '),
    trackCategories: arr(s.trackCategories).join('\n'),
  });
  for (const [key] of FEATURE_FIELDS) form[key] = s[key];
  const pp = participation.read(s);
  Object.assign(form, extrasToForm(settings));
  Object.assign(form, {
    participation_who: pp.who, participation_reg: pp.reg, participation_regWindow: pp.regWindow, participation_createdAfter: pp.createdAfter, participation_createdBefore: pp.createdBefore, participation_group: pp.group,
    ...Object.fromEntries(Object.entries(pp.rules).map(([k, x]) => ['rule_' + k, x == null ? '' : String(x)])),
    participation_mode: pp.mode, participation_ask: pp.ask, participation_page: pp.page, participation_event: pp.event, participation_users: pp.users.join('\n'),
    participation_checklist: participation.checklistText(pp.checklist), participation_outsiders: pp.outsiders,
    eligible_source: pp.eligible.source, eligible_value: pp.eligible.value, eligible_depth: String(pp.eligible.depth),
  });
  const typeConfig = readTypeConfig(contest.type, s.typeConfig);
  for (const [key, value] of Object.entries(typeConfig)) form[`type_${key}`] = value;
  return form;
}
