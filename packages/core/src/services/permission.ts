import { prisma } from '@zury/db';
import {
  IMPLIES,
  PLATFORM_ROLES,
  EVENT_ROLES,
  GLOBAL_GROUP_ROLES,
  LOCAL_GROUP_ROLES,
} from '../permissions/registry';
import { RIGHTS_MAX_AGE_MS } from '../permissions/rights';
import * as org from './organizers';
import type { Loose } from '../types';

/** Who is asking: the user (with globalRoles and wikiRoles), their Zury roles and the wikis where they are admins. */
export interface Subject { user: Loose | null; platformRoles: Set<string>; adminWikis: Set<string> }
export type ContestScope = ReturnType<typeof computeContestScope>;
export interface ScopeOptions { settings?: Loose | null; wikis?: string[]; wiki?: string | null }

const EMPTY_SUBJECT: Subject = Object.freeze({ user: null, platformRoles: new Set<string>(), adminWikis: new Set<string>() });

function expand(keys: Iterable<string>): Set<string> {
  const result = new Set<string>();
  const queue = [...keys];
  while (queue.length) {
    const key = queue.pop()!;
    if (result.has(key)) continue;
    result.add(key);
    queue.push(...(IMPLIES[key] || []));
  }
  return result;
}

// `user` must include globalRoles and wikiRoles.
function buildSubject(user: Loose | null, now = new Date()): Subject {
  if (!user) return EMPTY_SUBJECT;
  const platformRoles = new Set<string>();
  const adminWikis = new Set<string>();

  for (const { role } of user.globalRoles || []) {
    if (PLATFORM_ROLES[role]?.source === 'zury') platformRoles.add(role);
  }
  for (const right of user.wikiRoles || []) {
    const fresh = now.getTime() - new Date(right.verifiedAt).getTime() <= RIGHTS_MAX_AGE_MS;
    if (!fresh) continue;
    if (right.wiki === '*' && GLOBAL_GROUP_ROLES[right.rightName]) {
      platformRoles.add(GLOBAL_GROUP_ROLES[right.rightName]);
    } else if (right.wiki !== '*' && LOCAL_GROUP_ROLES[right.rightName] === 'local-admin') {
      adminWikis.add(right.wiki);
    }
  }
  if (adminWikis.size) platformRoles.add('local-admin');
  return { user, platformRoles, adminWikis };
}

function platformPermissions(subject: Subject, wiki: string | null): Set<string> {
  const keys: string[] = subject.user ? ['createEvent', 'importEvents'] : [];
  for (const role of subject.platformRoles) {
    const def = PLATFORM_ROLES[role];
    if (def.scope === 'wiki') {
      keys.push(...(def.globalPermissions || []));
      if (wiki && subject.adminWikis.has(wiki)) keys.push(...def.permissions);
    } else {
      keys.push(...def.permissions);
    }
  }
  return expand(keys);
}

function globalPermissions(subject: Subject): Set<string> {
  return platformPermissions(subject, null);
}

// Which wikis this person may use as an event's primary wiki: any wiki if they
// can create events through a non-wiki-scoped role, otherwise only wikis where
// they are a local admin.
function canUseWikiForEvents(subject: Subject, wiki: string): boolean {
  // Anyone logged in, on any wiki: new events wait for approval.
  if (subject.user) return true;
  for (const role of subject.platformRoles) {
    const def = PLATFORM_ROLES[role];
    if (def.scope !== 'wiki' && def.permissions.includes('createEvent')) return true;
  }
  return subject.adminWikis.has(wiki);
}

// null means "any wiki"; otherwise the list of wikis this person may use.
function eventWikiScope(subject: Subject): string[] | null {
  if (subject.user) return null;
  for (const role of subject.platformRoles) {
    const def = PLATFORM_ROLES[role];
    if (def.scope !== 'wiki' && def.permissions.includes('createEvent')) return null;
  }
  return [...subject.adminWikis].sort();
}

const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/**
 * Pure: an event's permissions for one person.
 *
 * - `global`: platform authority (stewards, global sysops, superusers) plus
 *   event-wide roles (memberships with no wiki). Holding manageEvent here makes
 *   someone a global controller of the event.
 * - `forWiki(w)`: global, plus local-admin rights on w and roles scoped to w.
 * - `permissions`: the set for the current context — the given wiki, or for a
 *   single-wiki event its only wiki, otherwise the global set.
 *
 * Overrides only adjust event-derived permissions; they never take away platform authority.
 */
function computeContestScope(subject: Subject, contest: Loose, memberships: Loose[] = [], overrides: Loose[] = [], { wikis, wiki }: ScopeOptions = {}) {
  const eventWikis = wikis && wikis.length ? wikis : [contest.primaryWiki];
  const active = memberships.filter((m) => m.status === 'active' && EVENT_ROLES[m.role]);
  // Participants take part in the whole event; their wiki only says who looks after them.
  const eventWide = (m: Loose) => !m.wiki || m.role === 'participant';
  const globalRoles = uniq(active.filter(eventWide).map((m) => m.role));
  const wikiRoles: Record<string, Set<string>> = {};
  for (const m of active.filter((x) => !eventWide(x))) (wikiRoles[m.wiki] ||= new Set()).add(m.role);

  const rolePermissions = (roles: string[]) => {
    const keys = roles.flatMap((role) => EVENT_ROLES[role].permissions);
    keys.push(...overrides.filter((o) => o.allowed).map((o) => o.permission));
    const set = expand(keys);
    for (const o of overrides) if (!o.allowed) set.delete(o.permission);
    return set;
  };

  const global = new Set([...platformPermissions(subject, null), ...(globalRoles.length || overrides.length ? rolePermissions(globalRoles) : [])]);
  const cache = new Map<string, Set<string>>();
  const forWiki = (w: string): Set<string> => {
    if (!cache.has(w)) {
      const local = [...(wikiRoles[w] || [])];
      cache.set(w, new Set([...global, ...platformPermissions(subject, w), ...(local.length ? rolePermissions(local) : [])]));
    }
    return cache.get(w)!;
  };

  const current = wiki || (eventWikis.length === 1 ? eventWikis[0] : null);
  return {
    permissions: current ? forWiki(current) : global,
    global,
    forWiki,
    wiki: current,
    eventRoles: uniq([...globalRoles, ...(current ? [...(wikiRoles[current] || [])] : [])]),
    globalRoles,
    wikiRoles: Object.fromEntries(Object.entries(wikiRoles).map(([w, r]) => [w, [...r]])),
    hasAnyRole: active.length > 0,
    platformRoles: [...subject.platformRoles],
    isLocalAdminHere: current ? subject.adminWikis.has(current) : false,
    isGlobalController: global.has('manageEvent'),
    // Wikis of this event where the person holds a permission.
    wikisWith: (permission: string) => eventWikis.filter((w) => forWiki(w).has(permission)),
    overrides,
  };
}

async function loadSubject(userId: number): Promise<Subject | null> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { globalRoles: true, wikiRoles: true },
  });
  return user ? buildSubject(user) : null;
}

// Roles from the event's edition or series that were given with "applies to children".
// They count event-wide, as if held on the event; roles without that flag stay on their level.
async function inheritedRoles(userId: number, contest: Loose): Promise<Loose[]> {
  let seriesId = contest.seriesId || null;
  if (contest.editionId) {
    const ed = await prisma.edition.findUnique({ where: { id: contest.editionId }, select: { seriesId: true } });
    seriesId = ed?.seriesId || null;
  }
  const levels: Loose[] = [];
  if (contest.editionId) levels.push({ editionId: contest.editionId });
  if (seriesId) levels.push({ seriesId });
  const rows = levels.length ? await prisma.scopeRole.findMany({ where: { userId, appliesToChildren: true, OR: levels } }) : [];
  // A team member of a series or edition follows its events (sees them as a viewer).
  const out: Loose[] = rows.map((r) => ({ role: r.role === 'member' ? 'viewer' : r.role, wiki: '', status: 'active', inheritedFrom: r.editionId ? 'edition' : 'series' }));
  // Administrators of a group named as organizer of the event, or of its live, approved edition or series, organize it.
  const names = await org.adminNames(userId);
  if (names.size) {
    const live = (x: Loose) => x && !x.deletedAt && x.approval === 'approved';
    const sel = { organizingCommunity: true, deletedAt: true, approval: true };
    const [ed, sr] = await Promise.all([
      contest.editionId ? (contest.editionOf && contest.editionOf.organizingCommunity !== undefined ? contest.editionOf : prisma.edition.findUnique({ where: { id: contest.editionId }, select: sel })) : null,
      seriesId ? (contest.editionOf && contest.editionOf.series && contest.editionOf.series.organizingCommunity !== undefined ? contest.editionOf.series : contest.series && contest.series.organizingCommunity !== undefined ? contest.series : prisma.eventSeries.findUnique({ where: { id: seriesId }, select: sel })) : null,
    ]);
    const own = contest.organizingCommunity !== undefined ? contest.organizingCommunity : (await prisma.contest.findUnique({ where: { id: contest.id }, select: { organizingCommunity: true } }) || ({} as Loose)).organizingCommunity;
    if (org.organizedBy(names, own, live(ed) && ed.organizingCommunity, live(sr) && sr.organizingCommunity)) out.push({ role: 'organizer', wiki: '', status: 'active', inheritedFrom: 'group' });
  }
  return out;
}

// The event's choice of reviewers (settings.reviewers: jury, localAdmins, participants) as roles:
// without "jury" the jury list gives no review rights; with "participants" every participant
// reviews (peer review); with "localAdmins" the admins of a wiki review that wiki's entries.
function reviewerRoles(subject: Subject, memberships: Loose[], { settings, wikis = [] }: ScopeOptions = {}): Loose[] {
  if (!settings || !settings.reviewers) return memberships;
  let who: string[];
  try {
    who = JSON.parse(settings.reviewers);
  } catch {
    who = ['jury'];
  }
  const active = (m: Loose) => m.status === 'active';
  const out = who.includes('jury') ? [...memberships] : memberships.filter((m) => m.role !== 'jury');
  if (who.includes('participants') && memberships.some((m) => active(m) && m.role === 'participant')) out.push({ role: 'jury', wiki: '', status: 'active', reviewer: 'participant' });
  if (who.includes('localAdmins')) for (const w of wikis) if (subject.adminWikis.has(w)) out.push({ role: 'jury', wiki: w, status: 'active', reviewer: 'localAdmin' });
  return out;
}

// opts: { wikis: event's active wiki database names, wiki: current wiki context }
async function contestScope(subject: Subject, contest: Loose, opts: ScopeOptions = {}): Promise<ContestScope> {
  if (!subject.user) return computeContestScope(subject, contest, [], [], opts);
  const where = { contestId: contest.id, userId: subject.user.id };
  const [memberships, overrides, inherited] = await Promise.all([
    prisma.contestMembership.findMany({ where }),
    prisma.contestPermission.findMany({ where }),
    inheritedRoles(subject.user.id, contest),
  ]);
  return computeContestScope(subject, contest, reviewerRoles(subject, [...memberships, ...inherited], opts), overrides, opts);
}

export {
  reviewerRoles,
  inheritedRoles,
  EMPTY_SUBJECT,
  RIGHTS_MAX_AGE_MS,
  expand,
  buildSubject,
  globalPermissions,
  canUseWikiForEvents,
  eventWikiScope,
  computeContestScope,
  loadSubject,
  contestScope,
};
