// How people take part in an event, and which articles may be submitted.
//
// settings.participation (JSON):
//   mode      submit   — a first entry makes someone a participant (no join button)
//             register — they join on Zury first
//             onwiki   — those who signed up on an on-wiki page
//             list     — a fixed list of usernames, added as participants
//             hashtag  — anyone whose edit summary carries the event's hashtag (e.g. #WPWP); nobody joins,
//                        those the hashtag tracking finds are added as participants
//             campaign — those registered for the event on Wikimedia's own event registration
//                        (Special:RegisterForEvent; read through the CampaignEvents REST API)
//   ask       details asked when joining: email, legalName, phone (none: just the username)
//   page      the on-wiki page (sign-up page for onwiki; else where participants list themselves)
//   users     the fixed list (mode list)
//   event     the Wikimedia event (mode campaign): its page link, Event: title or registration number
//   outsiders others may join too (modes onwiki and list)
//   eligible  { source: none|page|list|category|wikidata, value, depth }
import { prisma } from '@zury/db';
import * as wikiApi from '../wiki/api';
import { dbnameToHost } from '../wiki/urls';
import { config as env } from '../config';
import type { Loose } from '../types';
import type { Db } from './audit';

export interface ChecklistItem { q: string; reject: 'yes' | 'no' }
export interface Participation {
  mode: string;
  who: string;
  reg: 'required' | 'auto';
  regWindow: 'event' | 'any';
  createdAfter: string;
  createdBefore: string;
  group: string;
  rules: Loose;
  ask: string[];
  page: string;
  users: string[];
  event: string;
  outsiders: boolean;
  checklist: ChecklistItem[];
  eligible: { source: string; value: string; depth: number };
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

export const MODES: Record<string, string> = {
  submit: 'A first entry makes someone a participant',
  register: 'Participants join on Zury first',
  onwiki: 'Those who signed up on an on-wiki page',
  list: 'A fixed list of participants',
  campaign: 'Those registered for the Wikimedia event',
  hashtag: 'Anyone who uses the hashtag',
};
// The form's "who takes part" choices and the mode each one is.
const WHO: Record<string, string | null> = { anyone: null, members: 'list', onwiki: 'onwiki', campaign: 'campaign', hashtag: 'hashtag' };
export const ASK: Record<string, string> = { email: 'Email', phone: 'Phone', legalName: 'Legal name', nameEn: 'Name in English' };
// The event's rules set on the Review tab (kept with participation).
export const RULES: Loose = {
  hidden: 'off', maxReviews: null, onBehalf: 'staff', mass: 'anyone', bulk: 'reviewers', quickOnEntries: 'on', submitVia: 'zury', stats: 'reviewers', appeals: 'off', withdraw: 'participant', editors: 'organizers', results: 'always', reviewerNames: 'yes', revision: 'live', ownWords: 'off', wordsAt: 'reviews', warnLow: 'on', holdDays: '3', holdMax: '3', maxAppeals: 1, appealsPublic: 'yes', jurorRemoved: 'keep', blind: 'auto',
  // An entry leaving the event takes the event's template off its talk page (or text off the article).
  untemplate: 'on',
  // Submitting for someone else: is a reason asked (optional or required), and does the person hear of it.
  behalfReason: 'optional', behalfNotice: 'on',
  // Disqualifying by themselves (off unless set): a participant blocked on the event's wiki; one whose last N decided entries were all rejected.
  wikiBlocked: 'off', rejectStreak: null,
};
export const SOURCES: Record<string, string> = {
  none: 'Any article',
  page: 'Articles linked from an on-wiki page',
  list: 'A pasted list of articles',
  category: 'Articles in a category',
  wikidata: 'A Wikidata query',
};
const MAX_TITLES = 20000;

export function read(settings?: Loose | null): Participation {
  let p: Loose = {};
  try {
    p = JSON.parse(settings?.participation || '{}') || {};
  } catch {
    p = {};
  }
  const mode = MODES[p.mode] ? p.mode : settings?.registrationRequired ? 'register' : 'submit';
  const e = p.eligible || {};
  return {
    mode,
    who: mode === 'list' ? 'members' : ['onwiki', 'campaign', 'hashtag'].includes(mode) ? mode : 'anyone',
    reg: mode === 'register' ? 'required' : 'auto',
    regWindow: p.regWindow === 'event' ? 'event' : 'any',
    createdAfter: p.createdAfter || '',
    createdBefore: p.createdBefore || '',
    group: p.group || '',
    rules: { ...RULES, ...(p.rules || {}) },
    ask: (Array.isArray(p.ask) ? p.ask : []).filter((k: string) => ASK[k]),
    page: String(p.page || ''),
    users: Array.isArray(p.users) ? p.users : [],
    event: String(p.event || ''),
    outsiders: !!p.outsiders,
    checklist: Array.isArray(p.checklist) ? p.checklist : [],
    eligible: { source: SOURCES[e.source] ? e.source : 'none', value: String(e.value || ''), depth: Math.min(Math.max(Number(e.depth) || 0, 0), 5) },
  };
}

// --- The details asked when joining (email, phone, names) ---------------------------
// Kept on the registration (ContestMembership.details), seen by the event's organizers. The person's own
// copies for next time are on User.profile, put there only when they ask; an event gets a saved one only
// when they tick "share it" for that event.

// The saved details on a person's profile (strings only).
export function profileOf(raw: unknown): Record<string, string> {
  let o: Loose = {};
  try { o = JSON.parse(String(raw || '{}')) || {}; } catch { o = {}; }
  return Object.fromEntries(Object.keys(ASK).filter((k) => typeof o[k] === 'string' && o[k].trim()).map((k) => [k, o[k].trim()]));
}

// A saved detail partly hidden, for showing it back (email: first letter and the domain; phone: last 3 digits).
export function maskDetail(k: string, v: string): string {
  const s = String(v || '');
  if (k === 'email') {
    const at = s.lastIndexOf('@');
    return at > 0 ? s.slice(0, 1) + '•'.repeat(Math.min(Math.max(at - 1, 3), 6)) + s.slice(at) : '•••';
  }
  if (k === 'phone') {
    const d = s.replace(/[^\p{Nd}]/gu, '');
    return (s.trim().startsWith('+') ? '+' : '') + '•'.repeat(Math.min(Math.max(d.length - 3, 3), 10)) + d.slice(-3);
  }
  return s;
}

// One detail's check; null when it is good.
export function detailError(k: string, v: string): string | null {
  if (!v) return 'Fill in every detail asked.';
  if (k === 'email' && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v)) return 'Enter a valid email address.';
  if (k === 'phone') {
    const digits = (v.match(/\p{Nd}/gu) || []).length;
    if (!/^\+?[\p{Nd}\s().-]+$/u.test(v) || digits < 5 || digits > 20) return 'Enter a valid phone number.';
  }
  return null;
}

// The details from the join (or change) form. For each one asked: the saved one when the person agreed to
// share it ({k}_share=on), else what they typed ({k}); typed ones go to the profile too when asked ({k}_save=on).
export function detailAnswers(ask: string[], body: Loose, saved: Record<string, string>): { answers: Record<string, string>; toProfile: Record<string, string>; fromProfile: string[]; error: string | null } {
  const answers: Record<string, string> = {};
  const toProfile: Record<string, string> = {};
  const fromProfile: string[] = [];
  for (const k of ask) {
    const useSaved = body[k + '_share'] === 'on' && !!saved[k];
    const v = useSaved ? saved[k] : String(body[k] || '').trim().slice(0, 200);
    const error = detailError(k, v);
    if (error) return { answers, toProfile, fromProfile, error };
    answers[k] = v;
    if (useSaved) fromProfile.push(k);
    else if (body[k + '_save'] === 'on') toProfile[k] = v;
  }
  return { answers, toProfile, fromProfile, error: null };
}

// Adds typed details to the person's profile (the rest of it kept).
export async function saveToProfile(tx: Db, userId: number, values: Record<string, string>) {
  if (!Object.keys(values).length) return;
  let profile: Loose = {};
  try { profile = JSON.parse((await tx.user.findUnique({ where: { id: userId }, select: { profile: true } }))?.profile || '{}') || {}; } catch { profile = {}; }
  await tx.user.update({ where: { id: userId }, data: { profile: JSON.stringify({ ...profile, ...values }) } });
}

// A participant fixes their own registration details (until the event is archived). Only the names of
// the changed details go to the history, not the values.
export async function changeDetails({ user, contest, settings, body }: { user: Loose; contest: Loose; settings: Loose | null; body: Loose }): Promise<{ error: string | null; changed: string[] }> {
  if (contest.status === 'archived') return { error: 'This event is archived; registrations can no longer change.', changed: [] };
  const p = read(settings);
  if (!p.ask.length) return { error: 'This event asks for no details.', changed: [] };
  const m = await prisma.contestMembership.findFirst({ where: { contestId: contest.id, userId: user.id, role: 'participant', status: 'active' }, select: { id: true, details: true } });
  if (!m) return { error: "You're not a participant in this event.", changed: [] };
  const saved = profileOf((await prisma.user.findUnique({ where: { id: user.id }, select: { profile: true } }))?.profile);
  const { answers, toProfile, fromProfile, error } = detailAnswers(p.ask, body || {}, saved);
  if (error) return { error, changed: [] };
  let before: Loose = {};
  try { before = JSON.parse(m.details || '{}') || {}; } catch { before = {}; }
  const changed = p.ask.filter((k) => String(before[k] || '') !== answers[k]);
  const audit = await import('./audit');
  await prisma.$transaction(async (tx) => {
    if (changed.length) {
      await tx.contestMembership.update({ where: { id: m.id }, data: { details: JSON.stringify({ ...before, ...answers }) } });
      await audit.record({ actorId: user.id, contestId: contest.id, action: 'membership.detailsChanged', entityType: 'User', entityId: user.id, details: { username: user.username, fields: changed, fromProfile: fromProfile.filter((k) => changed.includes(k)) } }, tx);
    }
    await saveToProfile(tx, user.id, toProfile);
  });
  return { error: null, changed };
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const lines =(v: unknown): string[] => str(v).split(/\r?\n/).map((x) => x.trim()).filter(Boolean);

// Review checklist: one question per line; "| yes" after it when a Yes rejects the entry (else a No does).
export function parseChecklist(text: unknown): ChecklistItem[] {
  return lines(text).slice(0, 20).map((l) => {
    const [q, ans] = l.split('|').map((x) => x.trim());
    return { q: q.slice(0, 200), reject: /^(yes|y|হ্যাঁ|হ্যা)$/i.test(ans || '') ? 'yes' as const : 'no' as const };
  }).filter((c) => c.q);
}
export const checklistText = (list: { q: string; reject: string }[] | null | undefined): string => (list || []).map((c) => c.q + (c.reject === 'yes' ? ' | yes' : '')).join('\n');

// From the settings form. Also sets the older registration switches the rest of Zury reads.
export function parse(body: Loose, errors: Record<string, string>) {
  // The form's choices: anyone or chosen members; registration automatic or required first.
  const mode = WHO[body.participation_who] ? WHO[body.participation_who] : body.participation_reg === 'required' ? 'register' : body.participation_who ? 'submit' : MODES[body.participation_mode] ? body.participation_mode : 'submit';
  const day = (x: unknown): string => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || '')) ? String(x) : '');
  const ruleIn = (k: string, list: string[]) => (list.includes(body['rule_' + k]) ? body['rule_' + k] : RULES[k]);
  const maxRev = Number.parseInt(body.rule_maxReviews, 10);
  const rules = {
    maxReviews: Number.isInteger(maxRev) && maxRev > 0 ? maxRev : null,
    onBehalf: ruleIn('onBehalf', ['off', 'staff', 'anyone']),
    mass: ruleIn('mass', ['off', 'anyone', 'reviewers']),
    bulk: ruleIn('bulk', ['off', 'reviewers']),
    quickOnEntries: ruleIn('quickOnEntries', ['off', 'on']),
    submitVia: ruleIn('submitVia', ['zury', 'fountain', 'feather', 'organizers']),
    stats: ruleIn('stats', ['off', 'anyone', 'reviewers', 'organizers']),
    appeals: ruleIn('appeals', ['off', 'rejected', 'any']),
    maxAppeals: Math.min(Math.max(Number.parseInt(body.rule_maxAppeals, 10) || 1, 1), 10),
    appealsPublic: ruleIn('appealsPublic', ['yes', 'no']),
    jurorRemoved: ruleIn('jurorRemoved', ['keep', 'delete']),
    blind: ruleIn('blind', ['auto', 'on', 'off']),
    withdraw: ruleIn('withdraw', ['off', 'reviewers', 'participant', 'both']),
    untemplate: ruleIn('untemplate', ['on', 'off']),
    behalfReason: ruleIn('behalfReason', ['optional', 'required']),
    behalfNotice: ruleIn('behalfNotice', ['on', 'off']),
    wikiBlocked: ruleIn('wikiBlocked', ['off', 'on']),
    rejectStreak: /^\d{1,2}$/.test(String(body.rule_rejectStreak || '')) && Number(body.rule_rejectStreak) >= 2 ? Math.min(Number(body.rule_rejectStreak), 50) : null,
    editors: ruleIn('editors', ['organizers', 'staff']),
    results: ruleIn('results', ['always', 'afterReview', 'manual']),
    reviewerNames: ruleIn('reviewerNames', ['yes', 'no']),
    revision: ruleIn('revision', ['live', 'pinned', 'latest']),
    ownWords: ruleIn('ownWords', ['off', 'on']),
    wordsAt: ruleIn('wordsAt', ['deadline', 'event', 'reviews', 'review', 'submit', 'always']),
    warnLow: ruleIn('warnLow', ['on', 'off']),
    // Under consideration: how long one reviewer may keep an entry (0 = not allowed), and how many at once; 3 at most.
    holdDays: ruleIn('holdDays', ['0', '1', '2', '3']),
    holdMax: ruleIn('holdMax', ['1', '2', '3']),
    hidden: ruleIn('hidden', ['off', 'on']),
  };
  // Hidden until results: only organizers see entries' fate, reviews and figures until the results are published.
  if (rules.hidden === 'on') Object.assign(rules, { results: 'manual', reviewerNames: 'no', appealsPublic: 'no', stats: 'organizers' });
  const ask = ([] as string[]).concat(body.participation_ask || []).filter((k) => ASK[k]);
  const page = str(body.participation_page).replace(/_/g, ' ').slice(0, 255);
  const users = [...new Set(lines(body.participation_users).map((u) => u.replace(/^(User|ব্যবহারকারী):/i, '').replace(/_/g, ' ').trim()).filter(Boolean))];
  if (mode === 'onwiki' && !page) errors.participation_page = 'Enter the on-wiki sign-up page.';
  if (body.eligible_source === 'page' && !String(body.eligible_value || '').trim()) errors.eligible_value = 'Enter the wiki page that lists the articles.';
  const event = str(body.participation_event).slice(0, 400);
  if (mode === 'campaign' && !campaignRef(event)) errors.participation_event = 'Enter the Wikimedia event page, its link or its number.';
  if (mode === 'list' && !users.length) errors.participation_users = 'Enter at least one username.';
  if (users.length > 5000) errors.participation_users = 'At most 5000 usernames.';
  const source = SOURCES[body.eligible_source] ? body.eligible_source : 'none';
  const value = str(body.eligible_value).slice(0, 200000);
  if (source !== 'none' && !value) errors.eligible_value = 'Enter where the articles come from.';
  const participation = {
    checklist: parseChecklist(body.participation_checklist),
    mode, ask, page, users, event: mode === 'campaign' ? event : '', outsiders: body.participation_outsiders === 'on',
    regWindow: body.participation_regWindow === 'event' ? 'event' : 'any',
    createdAfter: day(body.participation_createdAfter), createdBefore: day(body.participation_createdBefore),
    group: /^[a-z-]{2,40}$/.test(String(body.participation_group || '')) ? body.participation_group : '',
    rules,
    eligible: { source, value: source === 'none' ? '' : value, depth: Math.min(Math.max(parseInt(body.eligible_depth, 10) || 0, 0), 5) },
  };
  return {
    participation: JSON.stringify(participation),
    registrationRequired: mode !== 'submit' && mode !== 'hashtag',
    registrationEnabled: mode === 'register' || mode === 'onwiki' || mode === 'campaign' || (mode === 'list' && participation.outsiders),
  };
}

// --- The on-wiki page ------------------------------------------------------------

// Users linked from a page ([[User:X]] or {{u|X}} turn into user-page links).
export async function pageUsers(wiki: string, title: string): Promise<string[]> {
  const names = new Set<string>();
  let cont: Loose = {};
  for (let i = 0; i < 20; i += 1) {
    const data = await wikiApi.get(wiki, { action: 'query', prop: 'links', titles: title, plnamespace: '2', pllimit: 'max', ...cont });
    for (const p of data.query?.pages || []) for (const l of p.links || []) names.add(l.title.replace(/^[^:]+:/, '').split('/')[0]);
    if (!data.continue) break;
    cont = data.continue;
  }
  return [...names];
}

// --- Wikimedia's event registration (CampaignEvents) --------------------------------

// What the organizer typed: a number (on Meta), a link (Event: page, Special:EventDetails/N or
// Special:RegisterForEvent/N, on any Wikimedia wiki) or an Event: page title (on Meta).
export function campaignRef(raw: unknown): { host: string; id?: number; title?: string } | null {
  const v = String(raw || '').trim();
  if (!v) return null;
  if (/^\d+$/.test(v)) return { host: 'meta.wikimedia.org', id: Number(v) };
  let host = 'meta.wikimedia.org';
  let rest = v;
  const u = v.match(/^https?:\/\/([a-z0-9.-]+\.(?:wikipedia|wikimedia|wiktionary|wikibooks|wikiquote|wikisource|wikinews|wikiversity|wikivoyage|wikidata|mediawiki)\.org)(\/.*)$/i);
  if (u) { host = u[1].toLowerCase(); rest = u[2]; } else if (/^https?:/i.test(v)) return null;
  const n = rest.match(/(?:EventDetails|RegisterForEvent|CancelEventRegistration)\/(\d+)/i);
  if (n) return { host, id: Number(n[1]) };
  let title = rest;
  const w = rest.match(/\/wiki\/([^?#]+)/) || rest.match(/[?&]title=([^&#]+)/);
  if (w) title = decodeURIComponent(w[1]);
  title = title.replace(/_/g, ' ').trim();
  return title && !title.startsWith('/') ? { host, title } : null;
}

const campaignIds = new Map<string, { id: number; at: number }>();
// The registration number: given, or read from the Event: page (it carries wgCampaignEventsEventID).
export async function campaignTarget(raw: unknown): Promise<{ host: string; id: number } | null> {
  const ref = campaignRef(raw);
  if (!ref) return null;
  if (ref.id) return ref as { host: string; id: number };
  const key = ref.host + '|' + ref.title;
  const hit = campaignIds.get(key);
  if (hit && hit.at > Date.now() - 3600 * 1000) return { host: ref.host, id: hit.id };
  const res = await fetch(`https://${ref.host}/wiki/${encodeURIComponent(ref.title!.replace(/ /g, '_'))}`, { headers: { 'User-Agent': env.userAgent }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) return null;
  const m = (await res.text()).match(/"wgCampaignEventsEventID":(\d+)/);
  if (!m) return null;
  campaignIds.set(key, { id: Number(m[1]), at: Date.now() });
  return { host: ref.host, id: Number(m[1]) };
}

async function campaignGet(target: { host: string; id: number }, path: string, params: Record<string, string> = {}): Promise<Json> {
  const q = new URLSearchParams(params);
  const res = await fetch(`https://${target.host}/w/rest.php/campaignevents/v0/event_registration/${target.id}${path}?${q}`, { headers: { 'User-Agent': env.userAgent, Accept: 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error(`Event registration answered ${res.status}`);
  return res.json();
}

// Everyone registered publicly (the API gives 20 at a time; private registrations are not shown to others).
export async function campaignUsers(raw: unknown): Promise<string[]> {
  const target = await campaignTarget(raw);
  if (!target) throw new Error('No such Wikimedia event');
  const names: string[] = [];
  let last: number | null = null;
  for (let i = 0; i < 250; i += 1) {
    const page = await campaignGet(target, '/participants', { include_private: 'false', ...(last ? { last_participant_id: String(last) } : {}) });
    if (!Array.isArray(page) || !page.length) break;
    for (const r of page) if (r.user_name && !r.hidden) names.push(r.user_name);
    last = page[page.length - 1].participant_id;
    if (page.length < 20) break;
  }
  return names;
}

async function campaignHas(raw: unknown, username: string): Promise<boolean> {
  const target = await campaignTarget(raw);
  if (!target) throw new Error('No such Wikimedia event');
  const page = await campaignGet(target, '/participants', { include_private: 'false', username_filter: username });
  return Array.isArray(page) && page.some((r: Loose) => String(r.user_name || '').toLowerCase() === username.toLowerCase());
}

// Where people register: the registration form when the number is known, else the event page.
export function campaignUrl(raw: unknown): string | null {
  const ref = campaignRef(raw);
  if (!ref) return null;
  return ref.id ? `https://${ref.host}/wiki/Special:RegisterForEvent/${ref.id}` : `https://${ref.host}/wiki/${encodeURIComponent(ref.title!.replace(/ /g, '_'))}`;
}

// May this user join? (Modes onwiki and list check the page or the list, unless others may join.)
export async function joinCheck({ user, contest, settings }: { user: Loose; contest: Loose; settings: Loose | null }): Promise<string | null> {
  const p = read(settings);
  const now = new Date();
  if (p.regWindow === 'event' && ((contest.startDate && now < contest.startDate) || (contest.endDate && now > contest.endDate))) return 'Registration is open only while the event runs.';
  const made = user.wikimediaRegisteredAt ? new Date(user.wikimediaRegisteredAt) : null;
  if (p.createdAfter && made && made < new Date(p.createdAfter)) return 'Your Wikimedia account must be created after {date}.'.replace('{date}', p.createdAfter);
  if (p.createdBefore && made && made > new Date(p.createdBefore)) return 'Your Wikimedia account must be created before {date}.'.replace('{date}', p.createdBefore);
  if (p.group) {
    try {
      const data = await wikiApi.get(contest.primaryWiki, { action: 'query', list: 'users', ususers: user.username, usprop: 'groups' });
      const groups = data.query?.users?.[0]?.groups;
      // Unknown (the wiki didn't answer): not held against them.
      if (Array.isArray(groups) && !groups.includes(p.group)) return 'You need the {group} right on the wiki.'.replace('{group}', p.group);
    } catch { /* the wiki didn't answer */ }
  }
  if (p.mode === 'submit' || p.mode === 'hashtag') return null;
  if (p.outsiders || p.mode === 'register') return null;
  if (p.mode === 'list') return p.users.some((u: string) => u.toLowerCase() === user.username.toLowerCase()) ? null : 'Only the listed participants can take part.';
  if (p.mode === 'campaign') {
    try {
      return (await campaignHas(p.event, user.username)) ? null : 'Register for the event on Wikimedia first.';
    } catch {
      return "The Wikimedia event registration couldn't be read. Try again later.";
    }
  }
  if (p.mode === 'onwiki') {
    try {
      const listed = await pageUsers(contest.primaryWiki, p.page);
      return listed.some((u: string) => u.toLowerCase() === user.username.toLowerCase()) ? null : 'Sign up on the event page on the wiki first.';
    } catch {
      return "The wiki's sign-up page couldn't be read. Try again later.";
    }
  }
  return null;
}

// A link that opens the on-wiki page with "* [[User:Name]]" added, ready to save.
export function signUpUrl(contest: Loose, settings: Loose | null, username: string): string | null {
  const p = read(settings);
  if (p.mode === 'campaign') return campaignUrl(p.event);
  const host = dbnameToHost(contest.primaryWiki);
  if (!p.page || !host || !username) return null;
  const q = new URLSearchParams({ title: p.page.replace(/ /g, '_'), action: 'edit', section: 'new', preloadtitle: username, preloadtext: `* [[User:${username}|${username}]] ~~~~`, summary: username });
  return `https://${host}/w/index.php?${q}`;
}

// Adds the listed users (mode list), everyone signed up on the page (mode onwiki) or registered for the
// Wikimedia event (mode campaign), as participants.
export async function importParticipants({ actorId, contest, settings }: { actorId: number | null; contest: Loose; settings: Loose }): Promise<{ added: number; missing: string[] }> {
  const p = read(settings);
  const names = p.mode === 'list' ? p.users : p.mode === 'onwiki' && p.page ? await pageUsers(contest.primaryWiki, p.page) : p.mode === 'campaign' && p.event ? await campaignUsers(p.event) : [];
  const directory = await import('./userDirectory');
  const membership = await import('./membership');
  let added = 0;
  const missing: string[] = [];
  for (const name of names.slice(0, 5000)) {
    const user = await directory.findOrImport(name).catch(() => null);
    if (!user) { missing.push(name); continue; }
    const roles = await membership.activeRoles(contest.id, user.id);
    if (roles.includes('participant')) continue;
    try {
      await membership.addMember({ actorId, contest, settings, user, role: 'participant', source: p.mode });
      added += 1;
    } catch {
      missing.push(name);
    }
  }
  return { added, missing };
}

// --- Eligible articles ----------------------------------------------------------

function titleOf(raw: unknown): string {
  let t = String(raw).trim();
  const m = t.match(/\/wiki\/([^?#]+)/);
  if (m) t = decodeURIComponent(m[1]);
  return t.replace(/^\[\[|\]\]$/g, '').split('|')[0].replace(/_/g, ' ').trim();
}

async function categoryTitles(wiki: string, category: string, depth: number): Promise<string[]> {
  const out = new Set<string>();
  const seen = new Set<string>();
  let level = [`Category:${category.replace(/^(Category|বিষয়শ্রেণী):/i, '')}`];
  for (let d = 0; d <= depth && level.length; d += 1) {
    const next: string[] = [];
    for (const cat of level) {
      if (seen.has(cat)) continue;
      seen.add(cat);
      let cont: Loose = {};
      for (let i = 0; i < 50; i += 1) {
        const data = await wikiApi.get(wiki, { action: 'query', list: 'categorymembers', cmtitle: cat, cmnamespace: '0|14', cmlimit: 'max', ...cont });
        for (const m of data.query?.categorymembers || []) (m.ns === 14 ? next.push(m.title) : out.add(m.title));
        if (!data.continue || out.size >= MAX_TITLES) break;
        cont = data.continue;
      }
    }
    level = next;
  }
  return [...out];
}

// A SPARQL query: article URLs (schema:about … schema:isPartOf) or items, whose sitelinks on the
// event's wiki are used.
async function wikidataTitles(wiki: string, query: string): Promise<string[]> {
  const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`, { headers: { 'User-Agent': env.userAgent, Accept: 'application/sparql-results+json' }, signal: AbortSignal.timeout(60000) });
  if (!res.ok) throw new Error(`Wikidata query failed (HTTP ${res.status}).`);
  const rows = (await res.json()).results?.bindings || [];
  const host = dbnameToHost(wiki);
  const titles = new Set<string>();
  const items = new Set<string>();
  for (const row of rows) {
    for (const cell of Object.values(row) as Loose[]) {
      const v = cell.value || '';
      if (host && v.startsWith(`https://${host}/wiki/`)) titles.add(titleOf(v));
      const q = v.match(/entity\/(Q\d+)$/);
      if (q) items.add(q[1]);
    }
  }
  if (!titles.size && items.size) {
    const ids = [...items];
    for (let i = 0; i < ids.length && titles.size < MAX_TITLES; i += 50) {
      const data = await wikiApi.get('wikidatawiki', { action: 'wbgetentities', ids: ids.slice(i, i + 50).join('|'), props: 'sitelinks', sitefilter: wiki });
      for (const e of Object.values(data.entities || {}) as Loose[]) if (e.sitelinks?.[wiki]) titles.add(e.sitelinks[wiki].title);
    }
  }
  return [...titles];
}

export async function resolveEligible(contest: Loose, settings: Loose | null): Promise<number> {
  const { source, value, depth } = read(settings).eligible;
  const wiki = contest.primaryWiki;
  let titles: string[] = [];
  if (source === 'list') titles = lines(value).map(titleOf);
  else if (source === 'page') {
    let cont: Loose = {};
    for (let i = 0; i < 50; i += 1) {
      const data = await wikiApi.get(wiki, { action: 'query', prop: 'links', titles: titleOf(value), plnamespace: '0', pllimit: 'max', ...cont });
      for (const p of data.query?.pages || []) for (const l of p.links || []) titles.push(l.title);
      if (!data.continue) break;
      cont = data.continue;
    }
  } else if (source === 'category') titles = await categoryTitles(wiki, titleOf(value), depth);
  else if (source === 'wikidata') titles = await wikidataTitles(wiki, value);
  titles = [...new Set(titles.filter(Boolean))].slice(0, MAX_TITLES);
  await prisma.contestSettings.update({ where: { contestId: contest.id }, data: { eligibleTitles: JSON.stringify(titles) } });
  return titles.length;
}

// After the settings are saved: the fixed list joins, and the eligible articles are fetched.
export async function afterSave({ actorId, contest }: { actorId: number | null; contest: Loose }): Promise<Loose> {
  const settings = await prisma.contestSettings.findUnique({ where: { contestId: contest.id } });
  if (!settings) return {};
  const out: Loose = {};
  if (read(settings).mode === 'list') out.imported = await importParticipants({ actorId, contest, settings }).catch(() => null);
  try {
    out.eligible = await resolveEligible(contest, settings);
  } catch (err) {
    out.eligibleError = (err as Error).message;
  }
  return out;
}

export function eligibleSet(settings?: Loose | null): Set<string> | null {
  try {
    const list = JSON.parse(settings?.eligibleTitles || '[]');
    return list.length ? new Set(list.map((t: string) => t.replace(/_/g, ' '))) : null;
  } catch {
    return null;
  }
}

// --- Teams ------------------------------------------------------------------------

export async function joinTeam(tx: Db, { contestId, userId, name }: { contestId: number; userId: number; name: unknown }) {
  const clean = str(name).replace(/\s+/g, ' ').slice(0, 100);
  if (!clean) return null;
  const team = await tx.team.upsert({ where: { contestId_name: { contestId, name: clean } }, update: {}, create: { contestId, name: clean } });
  await tx.contestMembership.updateMany({ where: { contestId, userId, role: 'participant', status: 'active' }, data: { teamId: team.id } });
  return team;
}

export function teams(contestId: number) {
  return prisma.team.findMany({ where: { contestId }, orderBy: { name: 'asc' }, include: { members: { where: { status: 'active', role: 'participant' }, include: { user: { select: { id: true, username: true } } } } } });
}

