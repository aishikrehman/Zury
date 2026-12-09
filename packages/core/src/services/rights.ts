// Wikimedia rights (stewards, global sysops, local admins), checked on Meta.
import { prisma } from '@zury/db';
import * as wikimediaApi from './wikimediaApi';
import type { GlobalUser } from './wikimediaApi';
import * as audit from './audit';
import { GLOBAL_GROUP_ROLES, LOCAL_GROUP_ROLES } from '../permissions/registry';
import type { Loose } from '../types';

export interface TrackedRight { wiki: string; rightName: string }

const REFRESH_AFTER_MS = 24 * 60 * 60 * 1000;

function extractTrackedRights(info: Pick<GlobalUser, 'globalGroups' | 'localGroups'>): TrackedRight[] {
  const rights: TrackedRight[] = info.globalGroups
    .filter((g) => GLOBAL_GROUP_ROLES[g])
    .map((g) => ({ wiki: '*', rightName: g }));
  for (const { wiki, groups } of info.localGroups) {
    for (const g of groups) if (LOCAL_GROUP_ROLES[g]) rights.push({ wiki, rightName: g });
  }
  return rights;
}

const rightKey = (r: TrackedRight) => `${r.wiki}:${r.rightName}`;

async function replaceVerifiedRights(userId: number, rights: TrackedRight[], { source = 'globaluserinfo', editCount }: { source?: string; editCount?: number | null } = {}) {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const before = await tx.userWikiRole.findMany({ where: { userId } });
    await tx.userWikiRole.deleteMany({ where: { userId } });
    if (rights.length) {
      await tx.userWikiRole.createMany({
        data: rights.map((r) => ({ userId, ...r, verifiedAt: now, verificationSource: source })),
      });
    }
    await tx.user.update({
      where: { id: userId },
      data: { rightsCheckedAt: now, ...(Number.isInteger(editCount) && { globalEditCount: editCount }) },
    });

    const beforeKeys = new Set(before.map(rightKey));
    const afterKeys = new Set(rights.map(rightKey));
    const added = [...afterKeys].filter((k) => !beforeKeys.has(k));
    const removed = [...beforeKeys].filter((k) => !afterKeys.has(k));
    if (added.length || removed.length) {
      await audit.record(
        { actorId: userId, action: 'wikiRights.verified', entityType: 'User', entityId: userId, details: { added, removed, source } },
        tx,
      );
    }
  });
}

async function refreshFromWikimedia(user: Loose) {
  const info = await wikimediaApi.fetchGlobalUserInfo(user.wikimediaId);
  if (!info) return null;
  await replaceVerifiedRights(user.id, extractTrackedRights(info), { editCount: info.editCount });
  return info;
}

function needsRefresh(user: Loose, now = new Date()): boolean {
  return !user.rightsCheckedAt || now.getTime() - user.rightsCheckedAt > REFRESH_AFTER_MS;
}

export { extractTrackedRights, replaceVerifiedRights, refreshFromWikimedia, needsRefresh };
