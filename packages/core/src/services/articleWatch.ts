import { prisma } from '@zury/db';
import type { Loose } from '../types';
import * as participation from './participation';
import { resultsFinal } from '../events/context';

const parse = (s: unknown): Loose => { try { return JSON.parse(String(s || '{}')) || {}; } catch { return {}; } };

export async function markSeen(submission: Loose, kind: string): Promise<void> {
  const m = parse(submission.metadata);
  const watch = { ...(m.watch || {}) };
  if (kind === 'shrunk') { watch.shrinkSeen = true; delete watch.shrunk; } else if (kind === 'split' || kind === 'synced') { watch.seen = { ...(watch.seen || {}), [kind]: new Date().toISOString() }; } else if (kind === 'grew') { watch.seen = { ...(watch.seen || {}), grew: new Date().toISOString() }; } else { watch.seen = { ...(watch.seen || {}), [watch.state]: new Date().toISOString() }; }
  await prisma.submission.update({ where: { id: submission.id }, data: { metadata: JSON.stringify({ ...m, watch }) } });
}

const WORDS_AT = ['deadline', 'event', 'reviews', 'review', 'submit', 'always'];
const DECIDED = ['approved', 'rejected', 'disqualified'];
function ruleOf(settings: Loose | null) {
  const r = participation.read(settings).rules;
  return { revision: 'live', ownWords: r.ownWords === 'on', wordsAt: WORDS_AT.includes(r.wordsAt) ? r.wordsAt : 'reviews' };
}
function pinTime(contest: Loose, wordsAt: string): Date | null {
  const t = wordsAt === 'deadline' ? contest.submissionDeadline || contest.endDate : wordsAt === 'event' ? contest.endDate : null;
  return t ? new Date(t) : null;
}
export function wordsFollow(contest: Loose, settings: Loose | null, status: string, { force = false, reviewsLeft = true, now = Date.now() }: { force?: boolean; reviewsLeft?: boolean; now?: number } = {}): boolean {
  if (resultsFinal(contest, settings)) return false;
  if (force) return true;
  const { wordsAt } = ruleOf(settings);
  if (wordsAt === 'always') return true;
  if (wordsAt === 'reviews') return reviewsLeft;
  if (wordsAt === 'review') return !DECIDED.includes(status);
  if (wordsAt === 'submit') return false;
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  const pin = pinTime(contest, wordsAt);
  return !pin || pin.getTime() >= now;
}
export function running(contest: Loose, now = Date.now()): boolean {
  if (['completed', 'archived', 'cancelled'].includes(contest.status)) return false;
  return !contest.endDate || new Date(contest.endDate).getTime() >= now;
}
