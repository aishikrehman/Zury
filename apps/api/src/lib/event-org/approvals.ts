// An event made, imported or copied by someone who may not approve it waits, unpublished, and those who may
// approve it hear of it. Plain arguments:
// the caller says whether the actor may approve events of a wiki (admin/service canApproveWiki).
import { prisma } from '@zury/db';
import { notification } from '@zury/core';
import type { Loose } from '@zury/core';

const RIGHTS_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const WAITS = 'The event waits for approval before it can be published. Its wiki’s local admins and Zury’s administrators have been told.';

/** The wiki's local admins (with Zury accounts) and Zury's administrators hear of an event that waits. */
export async function notifyApprovers(contest: Loose): Promise<void> {
  const [locals, admins] = await Promise.all([
    prisma.userWikiRole.findMany({ where: { wiki: contest.primaryWiki, rightName: 'sysop', verifiedAt: { gte: new Date(Date.now() - RIGHTS_MAX_AGE_MS) }, user: { status: 'active' } }, select: { userId: true } }),
    prisma.userGlobalRole.findMany({ where: { role: { in: ['platform-admin', 'superuser'] } }, select: { userId: true } }),
  ]);
  const ids = [...new Set([...locals, ...admins].map((r) => r.userId))].filter((id) => id !== contest.createdById);
  for (const userId of ids.slice(0, 50)) {
    await notification.notify(userId, { kind: 'event.awaiting', message: 'A new event waits for approval: {event}.', params: { event: contest.title }, link: '/admin', contestId: contest.id }).catch(() => null);
  }
}

/** Holds the event for approval unless the actor may approve events of its wiki. True when it was held. */
export async function hold(contestId: number, mayApprove: (wiki: string) => boolean): Promise<boolean> {
  const c = await prisma.contest.findUnique({ where: { id: contestId }, select: { id: true, title: true, primaryWiki: true, createdById: true, approval: true } });
  if (!c || mayApprove(c.primaryWiki)) return false;
  await prisma.contest.update({ where: { id: c.id }, data: { approval: 'pending', status: 'draft', statusMode: 'manual' } });
  notifyApprovers(c).catch(() => null);
  return true;
}
