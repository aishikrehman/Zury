import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';

const parse = (s: string | null | undefined): Loose => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export const erasePersonalData = (userId: number) => prisma.$transaction((tx) => eraseWith(tx, userId));

export async function eraseWith(tx: Tx, userId: number) {
  const u = await tx.user.findUnique({ where: { id: userId }, select: { id: true, username: true, uiPrefs: true } });
  if (!u) return null;
  const noMass = !!parse(u.uiPrefs).noMass;
  await tx.user.update({ where: { id: userId }, data: {
    avatarUrl: null, preferredLanguage: null, timezone: null, uiLayout: null, uiWide: false, uiTextLarge: false, uiSidebarCollapsed: false,
    uiPrefs: JSON.stringify(noMass ? { noMass: true } : {}), profile: '{}',
  } });
  const details = await tx.contestMembership.updateMany({ where: { userId, NOT: { details: '{}' } }, data: { details: '{}' } });
  const certs = await tx.certificateIssue.findMany({ where: { userId }, select: { id: true, facts: true } });
  let certificates = 0;
  for (const c of certs) {
    const f = parse(c.facts);
    if (!('legalName' in f) && !('nameEn' in f)) continue;
    delete f.legalName; delete f.nameEn;
    await tx.certificateIssue.update({ where: { id: c.id }, data: { facts: JSON.stringify(f) } });
    certificates += 1;
  }
  const notifications = await tx.notification.deleteMany({ where: { userId } });
  const chat = await tx.chatMessage.deleteMany({ where: { userId } });
  await tx.chatRead.deleteMany({ where: { userId } });
  const faves = await tx.fave.deleteMany({ where: { userId } });
  const sessions = await tx.$executeRaw`DELETE FROM Session WHERE data LIKE ${`%"userId":${userId},%`} OR data LIKE ${`%"userId":${userId}}%`}`;
  const counts = { memberships: details.count, certificates, notifications: notifications.count, chat: chat.count, faves: faves.count, sessions: Number(sessions) || 0 };
  await audit.record({ actorId: userId, action: 'user.erased', entityType: 'User', entityId: userId, details: { username: u.username, self: true, ...counts } }, tx);
  return { username: u.username, ...counts };
}
