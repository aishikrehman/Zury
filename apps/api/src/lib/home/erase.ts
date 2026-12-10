// "Delete my data": a person erases what they gave Zury about themselves. The account (the Wikimedia
// username) stays, with its entries, reviews, results, roles and the activity log, because those are
// part of the events' public records on the wikis; the next login starts it again with empty details.
import { prisma } from '@zury/db';
import { audit } from '@zury/core';
import type { Loose } from '@zury/core';

const parse = (s: string | null | undefined): Loose => { try { return JSON.parse(s || '{}') || {}; } catch { return {}; } };

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Erases one person's own data in one transaction; how many rows of each kind were touched (no values). */
export const erasePersonalData = (userId: number) => prisma.$transaction((tx) => eraseWith(tx, userId));

/** The same, inside a transaction the caller holds. */
export async function eraseWith(tx: Tx, userId: number) {
  const u = await tx.user.findUnique({ where: { id: userId }, select: { id: true, username: true, uiPrefs: true } });
  if (!u) return null;
  // The one choice kept: an opt-out of mass messages stays an opt-out.
  const noMass = !!parse(u.uiPrefs).noMass;
  await tx.user.update({ where: { id: userId }, data: {
    avatarUrl: null, preferredLanguage: null, timezone: null, uiLayout: null, uiWide: false, uiTextLarge: false, uiSidebarCollapsed: false,
    uiPrefs: JSON.stringify(noMass ? { noMass: true } : {}), profile: '{}',
  } });
  // Answers given when joining events (email, phone, legal and English names).
  const details = await tx.contestMembership.updateMany({ where: { userId, NOT: { details: '{}' } }, data: { details: '{}' } });
  // Names printed on certificates (they fall back to the username).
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
  // Signed out everywhere (sessions keep the Wikimedia login token).
  const sessions = await tx.$executeRaw`DELETE FROM Session WHERE data LIKE ${`%"userId":${userId},%`} OR data LIKE ${`%"userId":${userId}}%`}`;
  const counts = { memberships: details.count, certificates, notifications: notifications.count, chat: chat.count, faves: faves.count, sessions: Number(sessions) || 0 };
  await audit.record({ actorId: userId, action: 'user.erased', entityType: 'User', entityId: userId, details: { username: u.username, self: true, ...counts } }, tx);
  return { username: u.username, ...counts };
}
