// Disqualifying by themselves, two event settings kept with the participation rules (both off unless set):
//   rules.wikiBlocked   'on': a participant blocked on the event's wiki (or globally) is disqualified;
//                       checked with the periodic sync (jobs.ts), a batch read first, then banCheck.wikimediaBans.
//   rules.rejectStreak  N: a participant whose last N decided entries were all rejected is disqualified;
//                       checked after a decision is saved (routes/review.ts) and with the periodic sync.
// Disqualified works as an event block by nobody (blockedById null): their roles end, their entries stay, they are
// told, and the history has it. Organizers undo it with "Unblock" on the People page; a block they lifted is
// not put back for the same reason (the wiki check), or only for rejections decided after it (the streak).
import { prisma } from '@zury/db';
import { audit, banCheck, membership, notification, participation, wikiApi } from '@zury/core';
import type { Loose } from '@zury/core';

export const WIKI_REASON = 'Blocked on the wiki (automatic)';
export const STREAK_REASON = 'Rejected entries in a row (automatic)';
const CLOSED = ['completed', 'archived', 'cancelled', 'draft'];

/** The automatic kind of a block, from its reason: 'wiki', 'streak' or ''. */
export const autoKind = (reason: string | null | undefined): '' | 'wiki' | 'streak' => (reason === WIKI_REASON ? 'wiki' : String(reason || '').startsWith(STREAK_REASON) ? 'streak' : '');

export function rulesOf(settings: Loose | null): { wikiBlocked: boolean; rejectStreak: number | null } {
  const r = participation.read(settings).rules;
  const n = Number(r.rejectStreak);
  return { wikiBlocked: r.wikiBlocked === 'on', rejectStreak: Number.isInteger(n) && n >= 2 ? n : null };
}

// Participants who hold no staff role here and are not blocked now; with the wiki they take part from.
async function candidates(contestId: number, userIds?: number[]) {
  const rows = await prisma.contestMembership.findMany({
    where: { contestId, role: 'participant', status: 'active', ...(userIds && { userId: { in: userIds } }), user: { eventBlocks: { none: { contestId, liftedAt: null } } } },
    select: { userId: true, wiki: true, user: { select: { id: true, username: true } } },
  });
  const staff = new Set((await prisma.contestMembership.findMany({ where: { contestId, status: 'active', role: { in: ['organizer', 'jury'] }, userId: { in: rows.map((r) => r.userId) } }, select: { userId: true } })).map((r) => r.userId));
  return rows.filter((r) => !staff.has(r.userId));
}

async function disqualify(contest: Loose, user: Loose, kind: 'wiki' | 'streak', n = 0): Promise<boolean> {
  try {
    await membership.block({ actorId: null, contest, user, reason: kind === 'wiki' ? WIKI_REASON : `${STREAK_REASON}: ${n}` });
  } catch {
    return false; // already blocked, or the event's only organizer
  }
  await notification.notify(user.id, {
    kind: 'event.disqualified',
    message: kind === 'wiki' ? 'You were disqualified from {event} because you are blocked on the wiki.' : 'You were disqualified from {event} after {n} rejected entries in a row.',
    params: { event: contest.title, n },
    link: contest.path || `/contest/${contest.id}`,
    contestId: contest.id,
  });
  await audit.record({ actorId: null, contestId: contest.id, action: 'eventBlock.auto', entityType: 'User', entityId: user.id, details: { username: user.username, kind, n: n || undefined } }).catch(() => null);
  return true;
}

// The people of a list blocked sitewide on a wiki, or globally: read 50 at a time.
async function blockedOn(wiki: string, names: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  for (let i = 0; i < names.length; i += 50) {
    const part = names.slice(i, i + 50).join('|');
    const [local, global] = await Promise.all([
      wikiApi.get(wiki, { action: 'query', list: 'blocks', bkusers: part, bkprop: 'user|flags', bklimit: '50' }).catch(() => null) as Promise<Loose>,
      wikiApi.get('metawiki', { action: 'query', list: 'globalblocks', bgtargets: part, bgprop: 'target', bglimit: '50' }).catch(() => null) as Promise<Loose>,
    ]);
    for (const b of local?.query?.blocks || []) if (!b.partial && b.user) out.add(String(b.user));
    for (const b of global?.query?.globalblocks || []) if (b.target) out.add(String(b.target));
  }
  return out;
}

/** The wiki check for one event: returns how many were disqualified. */
export async function checkWiki(contest: Loose, settings: Loose | null): Promise<number> {
  if (!rulesOf(settings).wikiBlocked || CLOSED.includes(contest.status)) return 0;
  const people = await candidates(contest.id);
  if (!people.length) return 0;
  // An organizer lifted an earlier one: theirs to decide, not put back.
  const lifted = new Set((await prisma.eventBlock.findMany({ where: { contestId: contest.id, liftedAt: { not: null }, reason: WIKI_REASON }, select: { userId: true } })).map((b) => b.userId));
  const byWiki = new Map<string, typeof people>();
  for (const p of people) {
    if (lifted.has(p.userId)) continue;
    const w = p.wiki || contest.primaryWiki;
    if (!w) continue;
    byWiki.set(w, [...(byWiki.get(w) || []), p]);
  }
  let n = 0;
  for (const [wiki, list] of byWiki) {
    const hit = await blockedOn(wiki, list.map((p) => p.user.username));
    for (const p of list) {
      if (!hit.has(p.user.username)) continue;
      // Asked again one by one, as joining does, before anything is done.
      if (!(await banCheck.wikimediaBans(p.user, wiki)).length) continue;
      if (await disqualify(contest, p.user, 'wiki')) n += 1;
    }
  }
  return n;
}

/** The rejection streak for one event (some participants, or all): returns how many were disqualified. */
export async function checkStreak(contest: Loose, settings: Loose | null, userIds?: number[]): Promise<number> {
  const N = rulesOf(settings).rejectStreak;
  if (!N || CLOSED.includes(contest.status)) return 0;
  const people = await candidates(contest.id, userIds);
  let n = 0;
  for (const p of people) {
    const last = await prisma.eventBlock.findFirst({ where: { contestId: contest.id, userId: p.userId, liftedAt: { not: null }, reason: { startsWith: STREAK_REASON } }, orderBy: { liftedAt: 'desc' }, select: { liftedAt: true } });
    const decided = await prisma.submission.findMany({
      where: { contestId: contest.id, participantId: p.userId, status: { in: ['approved', 'rejected'] } },
      orderBy: [{ submittedAt: 'desc' }, { id: 'desc' }], take: N, select: { status: true, updatedAt: true },
    });
    if (decided.length < N || decided.some((s) => s.status !== 'rejected')) continue;
    // After an organizer lifted an earlier one, only rejections decided since count.
    if (last?.liftedAt && decided.some((s) => s.updatedAt <= last.liftedAt!)) continue;
    if (await disqualify(contest, p.user, 'streak', N)) n += 1;
  }
  return n;
}

/** After decisions on these entries are saved: the streak check for their participants (in the background). */
export function afterDecision(contestId: number, submissionIds: unknown): void {
  const sids = ([] as unknown[]).concat(submissionIds ?? []).flatMap((x) => String(x).split(',')).map(Number).filter((x) => Number.isInteger(x) && x > 0).slice(0, 5000);
  if (!sids.length) return;
  void (async () => {
    const settings = await prisma.contestSettings.findUnique({ where: { contestId } });
    if (!rulesOf(settings).rejectStreak) return;
    const contest = await prisma.contest.findUnique({ where: { id: contestId } });
    const ids = [...new Set((await prisma.submission.findMany({ where: { id: { in: sids }, contestId }, select: { participantId: true } })).map((s) => s.participantId))];
    if (contest && ids.length) await checkStreak(contest, settings, ids);
  })().catch((err) => console.error('Rejection streak check failed:', (err as Error).message));
}

/** The periodic run (jobs.ts): every event with either setting on. */
export async function sweep(): Promise<number> {
  const rows = await prisma.contestSettings.findMany({ where: { OR: [{ participation: { contains: '"wikiBlocked":"on"' } }, { participation: { contains: '"rejectStreak":' } }] } });
  let n = 0;
  for (const settings of rows) {
    const r = rulesOf(settings);
    if (!r.wikiBlocked && !r.rejectStreak) continue;
    const contest = await prisma.contest.findUnique({ where: { id: settings.contestId } });
    if (!contest || CLOSED.includes(contest.status)) continue;
    n += await checkWiki(contest, settings).catch((err) => { console.error(`Wiki block check "${contest.title}": ${(err as Error).message}`); return 0; });
    n += await checkStreak(contest, settings).catch((err) => { console.error(`Rejection streak check "${contest.title}": ${(err as Error).message}`); return 0; });
  }
  return n;
}
