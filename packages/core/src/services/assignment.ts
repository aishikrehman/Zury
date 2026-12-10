// Sharing entries out to reviewers.
import { prisma } from '@zury/db';
import * as audit from './audit';
import * as notifications from './notification';
import { RIGHTS_MAX_AGE_MS } from '../permissions/rights';
import type { Loose } from '../types';
import { createHash } from 'node:crypto';
const pathOf = (contest: Loose): string => contest.path || `/contest/${contest.id}`;

// Entries the jury can still decide on.
const REVIEWABLE = ['pending', 'validated', 'under_review'];

// Each assigned entry is due within this many days of being given (the event's rule; null: no due time).
function dueDays(settings: Loose | null | undefined): number | null {
  let rules: Loose = {};
  try { rules = (JSON.parse((settings && settings.participation) || '{}') || {}).rules || {}; } catch { rules = {}; }
  const n = Number.parseInt(String(rules.dueDays ?? ''), 10);
  return Number.isInteger(n) && n > 0 && n <= 365 ? n : null;
}
// When an assignment made at this time is due, and whether it is overdue now.
const dueAt = (createdAt: Date, days: number | null): Date | null => (days ? new Date(createdAt.getTime() + days * 864e5) : null);
const overdue = (createdAt: Date, days: number | null, now = Date.now()): boolean => !!days && createdAt.getTime() + days * 864e5 < now;

// "Busy now": a reviewer away for a while (on their profile, for every event), optionally until a day.
// While busy they get no new entries when entries are shared out; what they already have stays.
export type Busy = { until: string | null } | null;
function busyOf(profile: unknown, today = new Date().toISOString().slice(0, 10)): Busy {
  let o: Loose = {};
  try { o = typeof profile === 'string' ? JSON.parse(profile || '{}') || {} : (profile as Loose) || {}; } catch { o = {}; }
  const b = o && o.busy;
  if (!b || typeof b !== 'object') return null;
  const until = typeof b.until === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.until) ? b.until : null;
  if (until && until < today) return null;
  return { until };
}
/** Of these people, those busy now. */
async function busyIds(ids: number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const rows = await prisma.user.findMany({ where: { id: { in: ids }, profile: { contains: '"busy"' } }, select: { id: true, profile: true } });
  return new Set(rows.filter((u) => busyOf(u.profile)).map((u) => u.id));
}

// Jury members who may review entries from this wiki: event-wide jury and that wiki's jury.
// Who may review a wiki's entries, by the event's choice of reviewers: its jury, the wiki's
// local admins (signed in to Zury, rights checked in the last week), and/or its participants.
async function jurorsFor(contestId: number, wiki: string, settings: Loose | null = null): Promise<number[]> {
  let who: string[] = ['jury'];
  try {
    if (settings && settings.reviewers) who = JSON.parse(settings.reviewers);
  } catch {
    /* the jury */
  }
  const notBlocked = { eventBlocks: { none: { contestId, liftedAt: null } } };
  const ids: number[] = [];
  const roles = [...(who.includes('jury') ? ['jury'] : []), ...(who.includes('participants') ? ['participant'] : [])];
  if (roles.length) {
    const rows = await prisma.contestMembership.findMany({
      where: { contestId, role: { in: roles }, status: 'active', OR: [{ role: 'participant' }, { wiki: { in: ['', wiki] } }], user: notBlocked },
      select: { userId: true },
    });
    ids.push(...rows.map((r) => r.userId));
  }
  if (who.includes('localAdmins')) {
    const admins = await prisma.userWikiRole.findMany({
      where: { wiki, rightName: 'sysop', verifiedAt: { gte: new Date(Date.now() - RIGHTS_MAX_AGE_MS) }, user: { status: 'active', ...notBlocked } },
      select: { userId: true },
    });
    ids.push(...admins.map((r) => r.userId));
  }
  return [...new Set(ids)];
}

/**
 * Gives every entry still waiting for the jury as many jury members as it
 * needs reviews, picking the least busy each time and never the entry's own
 * author. Existing assignments are kept. Returns { created, unfilled }.
 */
// ids: only these entries (new ones, when shared out automatically). actor: null when automatic.
// With "a set number each", nobody gets more than assignPerJuror.
// weigh: how busy each reviewer already counts as. 'assigned' (the default): every entry given to
// them. 'done': every entry they have been given or have reviewed, so whoever has done more gets
// fewer of the new ones (proportional). 'none': nobody, so the entries are split equally.
// drop: assignments about to be taken back (rebalancing, the inactive's entries), counted as gone already.
//
// plan() only reads: it works out who would get what, and why some entries find nobody. There is no
// chance in it, so the same data always gives the same plan; its signature lets a confirmed run check
// that nothing changed since the organizer saw the preview. apply() then saves exactly that plan.
export type Dropped = { id: number; jurorId: number; submissionId: number };
export type PlanRow = { submissionId: number; jurorId: number; wiki: string };
// Why an entry is left with fewer reviewers than it needs.
export type Reason = 'noReviewers' | 'notInRound' | 'own' | 'conflict' | 'taken' | 'excluded' | 'busy' | 'full' | 'tooFew';
export interface Plan {
  rows: PlanRow[];
  unfilled: number;
  // Entries still short: their wiki, author, how many reviewers they still lack, and why.
  short: { submissionId: number; wiki: string; participantId: number; missing: number; reason: Reason }[];
  reasons: Partial<Record<Reason, number>>;
  // Juror and participant pairs whose conflict of interest kept entries away from that juror.
  conflicts: { jurorId: number; participantId: number; entries: number }[];
  // Entries of people banned from the event: left out.
  banned: number;
  // Every reviewer who could have been given entries, with the wikis they were considered for.
  pool: { jurorId: number; wikis: string[] }[];
  // Reviewers skipped as busy now.
  busy: number[];
  drop: Dropped[];
  signature: string;
}

// When several things kept reviewers away from an entry, the one that kept most is named (ties: this order).
const REASON_ORDER: Reason[] = ['own', 'conflict', 'taken', 'excluded', 'busy', 'full'];

async function plan({ contest, settings, wiki = null, ids = null, exclude = [], weigh = 'assigned', drop = [] }: Loose): Promise<Plan> {
  const required = Math.max(1, settings.requiredReviews || 1);
  const cap = settings.reviewAssignment === 'fixed' && settings.assignPerJuror > 0 ? settings.assignPerJuror : Infinity;
  const gone = new Set<number>((drop as Dropped[]).map((d) => d.id));
  const entries = await prisma.submission.findMany({
    where: { contestId: contest.id, status: { in: REVIEWABLE }, ...(wiki && { wiki }), ...(ids && { id: { in: ids } }) },
    orderBy: { id: 'asc' },
    select: { id: true, wiki: true, participantId: true, assignments: { select: { id: true, jurorId: true } }, reviews: { select: { jurorId: true } } },
  });
  let loads = new Map<number, number>();
  if (weigh === 'done') {
    const seen = new Set<string>();
    const [given, reviewed] = await Promise.all([
      prisma.reviewAssignment.findMany({ where: { contestId: contest.id }, select: { id: true, jurorId: true, submissionId: true } }),
      prisma.review.findMany({ where: { contestId: contest.id }, select: { jurorId: true, submissionId: true } }),
    ]);
    for (const x of [...given.filter((g) => !gone.has(g.id)), ...reviewed]) {
      const k = x.jurorId + ':' + x.submissionId;
      if (seen.has(k)) continue;
      seen.add(k);
      loads.set(x.jurorId, (loads.get(x.jurorId) || 0) + 1);
    }
  } else if (weigh !== 'none') {
    loads = new Map((await prisma.reviewAssignment.groupBy({ by: ['jurorId'], where: { contestId: contest.id, ...(gone.size && { id: { notIn: [...gone] } }) }, _count: { _all: true } })).map((r) => [r.jurorId, r._count._all] as [number, number]));
  }
  const wikiJury = new Map<string, number[]>();
  const jurorCache = new Map<string, number[]>();
  const rows: PlanRow[] = [];
  const conflicts = new Set((await prisma.reviewConflict.findMany({ where: { contestId: contest.id }, select: { jurorId: true, participantId: true } })).map((c) => c.jurorId + ':' + c.participantId));
  const banned = new Set((await prisma.eventBlock.findMany({ where: { contestId: contest.id, liftedAt: null }, select: { userId: true } })).map((b) => b.userId));
  for (const e of entries) if (!wikiJury.has(e.wiki)) wikiJury.set(e.wiki, await jurorsFor(contest.id, e.wiki, settings));
  const roundJury = settings.roundJurors ? new Set<number>(settings.roundJurors) : null;
  for (const [k, v] of wikiJury) jurorCache.set(k, roundJury ? v.filter((id) => roundJury.has(id)) : v);
  const busy = await busyIds([...new Set([...jurorCache.values()].flat())]);
  // Hardest to place first: entries with the fewest possible reviewers get theirs before the pool runs low.
  const options = (e: { wiki: string; participantId: number }) => jurorCache.get(e.wiki)!.filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId)).length;
  entries.sort((x, y) => options(x) - options(y) || x.id - y.id);
  const short: Plan['short'] = [];
  const blocked = new Map<string, number>();
  let bannedCount = 0;
  for (const e of entries) {
    if (banned.has(e.participantId)) { bannedCount += 1; continue; }
    const taken = new Set([...e.assignments.filter((a) => !gone.has(a.id)).map((a) => a.jurorId), ...e.reviews.map((r) => r.jurorId)]);
    let missing = required - taken.size;
    if (missing <= 0) continue;
    const jury = jurorCache.get(e.wiki)!;
    // A conflict counts when it kept this entry from a reviewer who could otherwise have had it.
    for (const id of jury) {
      const k = id + ':' + e.participantId;
      if (id !== e.participantId && conflicts.has(k) && !taken.has(id) && !exclude.includes(id) && !busy.has(id)) blocked.set(k, (blocked.get(k) || 0) + 1);
    }
    const pool = jury.filter((id) => id !== e.participantId && !conflicts.has(id + ':' + e.participantId) && !taken.has(id) && !exclude.includes(id) && !busy.has(id) && (loads.get(id) || 0) < cap);
    const picked = new Set<number>();
    while (missing > 0 && pool.length) {
      pool.sort((a, b) => (loads.get(a) || 0) - (loads.get(b) || 0) || a - b);
      const jurorId = pool.shift()!;
      rows.push({ submissionId: e.id, jurorId, wiki: e.wiki });
      picked.add(jurorId);
      loads.set(jurorId, (loads.get(jurorId) || 0) + 1);
      missing -= 1;
    }
    if (missing <= 0) continue;
    // Why: nobody reviews the wiki, nobody of it is on the round's jury, or what kept the others away.
    let reason: Reason = 'tooFew';
    if (!wikiJury.get(e.wiki)!.length) reason = 'noReviewers';
    else if (!jury.length) reason = 'notInRound';
    else {
      const why = new Map<Reason, number>();
      for (const id of jury) {
        if (picked.has(id)) continue;
        const r: Reason = id === e.participantId ? 'own' : conflicts.has(id + ':' + e.participantId) ? 'conflict' : taken.has(id) ? 'taken' : exclude.includes(id) ? 'excluded' : busy.has(id) ? 'busy' : 'full';
        why.set(r, (why.get(r) || 0) + 1);
      }
      let best = 0;
      for (const r of REASON_ORDER) if ((why.get(r) || 0) > best) { best = why.get(r)!; reason = r; }
    }
    short.push({ submissionId: e.id, wiki: e.wiki, participantId: e.participantId, missing, reason });
  }
  const reasons: Plan['reasons'] = {};
  for (const s of short) reasons[s.reason] = (reasons[s.reason] || 0) + 1;
  const poolMap = new Map<number, string[]>();
  for (const [w, list] of jurorCache) for (const id of list) poolMap.set(id, [...(poolMap.get(id) || []), w]);
  const sig = JSON.stringify([rows.map((r) => r.submissionId + ':' + r.jurorId), [...gone].sort((a, b) => a - b), short.map((s) => s.submissionId + ':' + s.missing)]);
  return {
    rows,
    unfilled: short.length,
    short,
    reasons,
    conflicts: [...blocked].map(([k, n]) => { const [j, p] = k.split(':').map(Number); return { jurorId: j, participantId: p, entries: n }; }).sort((a, b) => b.entries - a.entries),
    banned: bannedCount,
    pool: [...poolMap].map(([jurorId, wikis]) => ({ jurorId, wikis })),
    busy: [...busy].sort((a, b) => a - b),
    drop,
    signature: createHash('sha1').update(sig).digest('hex'),
  };
}

// Saves a plan: the assignments it takes back and the ones it makes, together; then each juror hears once.
async function apply({ actor, contest, wiki = null, ids = null, plan: p }: { actor: Loose | null; contest: Loose; wiki?: string | null; ids?: number[] | null; plan: Plan }): Promise<{ created: number; unfilled: number }> {
  const data = p.rows.map((r) => ({ contestId: contest.id, submissionId: r.submissionId, jurorId: r.jurorId, assignedById: actor ? actor.id : null }));
  if (p.drop.length || data.length) {
    await prisma.$transaction([
      ...(p.drop.length ? [prisma.reviewAssignment.deleteMany({ where: { id: { in: p.drop.map((d) => d.id) } } })] : []),
      ...(data.length ? [prisma.reviewAssignment.createMany({ data })] : []),
    ]);
  }
  // Each juror hears once how many entries came their way.
  const perJuror = new Map<number, number>();
  for (const d of data) perJuror.set(d.jurorId, (perJuror.get(d.jurorId) || 0) + 1);
  for (const [jurorId, n] of perJuror) {
    if (!actor || jurorId !== actor.id) await notifications.notify(jurorId, { kind: 'review.assigned', message: 'You have {n} new entries to review in {event}.', params: { n, event: contest.title }, link: `${pathOf(contest)}/review`, contestId: contest.id });
  }
  if (data.length || !ids) await audit.record({ actorId: actor ? actor.id : null, contestId: contest.id, action: 'assignments.distributed', entityType: 'Contest', entityId: contest.id, details: { created: data.length, unfilled: p.unfilled, wiki: wiki || undefined, automatic: !actor || undefined } });
  return { created: data.length, unfilled: p.unfilled };
}

async function distribute(o: Loose): Promise<{ created: number; unfilled: number }> {
  return apply({ actor: o.actor, contest: o.contest, wiki: o.wiki || null, ids: o.ids || null, plan: await plan(o) });
}

// New entries go to reviewers right away when the event shares them out automatically.
async function autoAssign({ contest, settings, ids }: { contest: Loose; settings: Loose; ids: number[] }) {
  if (!ids.length || !settings.juryReviewEnabled || !['equal', 'fixed'].includes(settings.reviewAssignment)) return null;
  return distribute({ actor: null, contest, settings, wiki: null, ids });
}

// Automatic just turned on: the entries already waiting are handed out at once, as new ones will be.
async function handOutWaiting({ contest, settings }: { contest: Loose; settings: Loose }) {
  if (!['equal', 'fixed'].includes(settings.reviewAssignment)) return null;
  return distribute({ actor: null, contest, settings, wiki: null });
}

export { REVIEWABLE, dueDays, dueAt, overdue, busyOf, busyIds, pathOf, jurorsFor, plan, apply, distribute, autoAssign, handOutWaiting };
