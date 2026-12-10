// What an event page needs to know, apart from the page itself: who may see it, its defaults, its
// results and hiding rules, and the source it is linked to. 
import { EVENT_TYPES, readTypeConfig } from './eventTypes';
import { read as readParticipation } from '../services/participation';
import type { Loose } from '../types';
import type { ContestScope } from '../services/permission';

export function isVisible(contest: Loose, scope: Pick<ContestScope, 'hasAnyRole' | 'permissions' | 'wikisWith'>): boolean {
  // Unlisted events open from their link but are not listed anywhere.
  if (['public', 'unlisted'].includes(contest.visibility) && contest.status !== 'draft') return true;
  return scope.hasAnyRole || scope.permissions.has('manageEvent') || scope.wikisWith('manageEvent').length > 0;
}

// Names that can't be a standalone event's slug (they are pages under /events).
export const EVENTS_RESERVED = new Set(['active', 'upcoming', 'completed', 'create', 'import']);
// A series' own pages: /<series>/<name>. Editions and events directly in the series can't be called this.
export const SERIES_RESERVED = new Set(['new-edition', 'detach', 'order', 'deleted', 'settings', 'people', 'fountain', 'statistics', 'current', 'certificates', 'user', 'chat']);
// Names that can't sit right under an event: its own pages.
export const EVENT_TABS = new Set([
  'config', 'submissions', 'submit', 'results', 'tracking', 'participants', 'assignments', 'appeals', 'activity',
  'sessions', 'review', 'message', 'export', 'data', 'delete', 'move', 'status', 'join', 'leave', 'wikis', 'fountain',
  'members', 'overrides', 'blocks', 'statistics', 'certificate', 'certificates',
]);

// Paths that can never be an event series (they belong to the app).
export const RESERVED = new Set([
  'events', 'contest', 'admin', 'api', 'users', 'dashboard', 'settings', 'submissions', 'login', 'logout',
  'auth', 'layout', 'preferences', 'review', 'vendor', 'css', 'js', 'images', 'about', 'favicon.ico', 'series', 'robots.txt', 'sitemap.xml', 'icons',
  'notifications', 'tools', 'links', 'inbox', 'create', 'chat', 'mass', 'tracking', 'verify', 'calendar', 'user', 'home',
  'organizers', 'push', 'fonts', 'offline.html', 'sw.js', 'manifest.webmanifest', 'healthz',
  // Event types: kept free, so a series can't be named like one.
  ...Object.keys(EVENT_TYPES),
]);

// Settings for a brand-new event of this type (schema defaults + type defaults).
export function defaultSettings(type: string): Loose {
  const base = {
    juryReviewEnabled: true,
    appealsEnabled: false,
    registrationEnabled: true,
    massSubmissionEnabled: false,
    autoValidationEnabled: true,
    contributionDiscoveryEnabled: false,
    badgesEnabled: false,
    wordCountEnabled: false,
    publicStatisticsEnabled: true,
    participantNotificationsEnabled: true,
    registrationRequired: false,
    participationMode: 'individual',
    minAccountAgeDays: 0,
    minEditCount: 0,
    participantLimit: null,
    allowJuryParticipation: false,
    allowOrganizerParticipation: false,
    anonymousParticipants: false,
    eligibleNamespaces: '[]',
    trackHashtags: '[]',
    trackCategories: '[]',
    marks: '[]',
    requiredReviews: 1,
    decisionRule: 'majority',
    tieBreak: 'reject',
    passScore: 0,
    certificateMin: 1,
    secretBallot: false,
    reviewAssignment: 'open',
    assignPerJuror: 0,
    rankBy: 'articles',
    reviewMethod: 'yesno',
    scoreMin: 0,
    scoreMax: 10,
    reviewers: '["jury"]',
    selfReview: false,
    bulkReviewEnabled: true,
    juryStatsEnabled: true,
    wordCountMethod: 'auto',
    typeConfig: JSON.stringify(readTypeConfig(type, '{}')),
  };
  return { ...base, ...(EVENT_TYPES as Loose)[type].defaults };
}

// Words and revisions stop changing once results are locked (published) or the event is archived.
// With results always open there is no publishing, so only archiving freezes them.
export function resultsFinal(contest: Loose, settings: Loose | null): boolean {
  if (contest.status === 'archived') return true;
  if (settings && resultsMode(settings) === 'always') return false;
  return !!contest.resultsPublishedAt;
}

// Reviews lock once the results are published (where results are published by hand): nobody adds or changes a
// review or decision any more, until an organizer reopens them (settings.extras.reviewsReopenedAt, later than the
// publishing). An organizer's score or decision set by hand still works.
export function reviewsReopenedAt(settings: Loose | null): string | null {
  let x: Loose = {};
  try { x = JSON.parse((settings && settings.extras) || '{}') || {}; } catch { x = {}; }
  return typeof x.reviewsReopenedAt === 'string' ? x.reviewsReopenedAt : null;
}
export function reviewsLocked(contest: Loose | null, settings: Loose | null): boolean {
  if (!contest || !contest.resultsPublishedAt || resultsMode(settings) === 'always') return false;
  const re = reviewsReopenedAt(settings);
  return !(re && new Date(re).getTime() >= new Date(contest.resultsPublishedAt).getTime());
}

// Are the results open to everyone? By the event's "results" rule:
//   always       — from the start, as reviews come in (no publish step)
//   afterReview  — by themselves once reviewing is over (event completed or archived), or when published
//   manual       — only when the organizers publish them
export function resultsMode(settings: Loose | null): string {
  if (hiddenMode(settings)) return 'manual';
  return readParticipation(settings).rules.results || 'always';
}
// Hidden until results: everything about how entries fare stays with the organizers until the results are published.
export function hiddenMode(settings: Loose | null): boolean {
  return readParticipation(settings).rules.hidden === 'on';
}
// Is it hidden from this person now? (Organizers always see.)
export function hiddenFor(permissions: Set<string> | null | undefined, contest: Loose | null, settings: Loose | null): boolean {
  if (!contest || !hiddenMode(settings) || contest.resultsPublishedAt) return false;
  return !(permissions && permissions.has('manageEvent'));
}
// Blind judging: reviewers do not see who made the entries (by default in photo events) until the
// results are published. Organizers still see everything.
export function blindOn(contest: Loose | null, settings: Loose | null): boolean {
  const r = readParticipation(settings || {}).rules.blind || 'auto';
  return r === 'on' || (r === 'auto' && ['photo', 'photowalk'].includes(contest && contest.type));
}
export function blindFor(permissions: Set<string> | null | undefined, contest: Loose | null, settings: Loose | null): boolean {
  if (!contest || contest.resultsPublishedAt || !blindOn(contest, settings)) return false;
  return !(permissions && permissions.has('manageEvent'));
}
export function resultsOpen(contest: Loose, settings: Loose | null): boolean {
  const mode = resultsMode(settings);
  if (mode === 'always') return true;
  if (contest.resultsPublishedAt) return true;
  return mode === 'afterReview' && ['completed', 'archived'].includes(contest.status);
}

// A finished, archived or cancelled event cannot change any more, except by a superuser.
export function archivedFor(contest: Loose, permissions: Set<string> | null | undefined): boolean {
  return ['completed', 'archived', 'cancelled'].includes(contest.status) && !(permissions && permissions.has('deleteAnything'));
}

// An event kept linked to Feather or Fountain (kept in step, or tracked): which one, and its page there.
// The same test as the bold source mark beside an event's name.
const on = (w: Loose, k: string) => w && w[k + 'Code'] && (w[k + 'Auto'] || w[k + 'TrackOnly']);
export function linkedFrom(wikis: Loose[] | null | undefined): 'feather' | 'fountain' | null {
  const ws = (wikis || []).filter((w) => w.status !== 'pending');
  return ws.some((w) => on(w, 'feather')) ? 'feather' : ws.some((w) => on(w, 'fountain')) ? 'fountain' : null;
}
// The address of the event on its source (the first wiki linked to it).
export function sourceUrl(wikis: Loose[] | null | undefined, from: string): string | null {
  const w = (wikis || []).find((x) => x[from + 'Code'] && (x[from + 'Auto'] || x[from + 'TrackOnly'])) || (wikis || []).find((x) => x[from + 'Code']);
  if (!w) return null;
  return from === 'feather' ? `https://feather.toolforge.org/contests/${encodeURIComponent(w.featherCode)}` : `https://fountain.toolforge.org/editathons/${encodeURIComponent(w.fountainCode)}`;
}
export const LINK_FIELDS = { status: true, featherCode: true, featherAuto: true, featherTrackOnly: true, fountainCode: true, fountainAuto: true, fountainTrackOnly: true };
