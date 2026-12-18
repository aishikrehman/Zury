import { prisma } from '@zury/db';
import type { Loose } from '../types';
import type { Db } from './audit';

export interface PushMessage { message: string; params: Loose; link: string }
let pushSender: ((ids: number[], msg: PushMessage) => Promise<void>) | null = null;
export function setPushSender(fn: typeof pushSender) {
  pushSender = fn;
}

const KEEP_DAYS = 90;

export const MUTE_GROUPS: Record<string, string[]> = {
  entries: ['entry.accepted', 'entry.rejected', 'entry.needs_fix', 'appeal.resolved', 'certificate.ready', 'event.disqualified'],
  review: ['review.assigned', 'review.late', 'review.handover', 'review.resubmitted', 'review.split', 'review.stale', 'appeal.created', 'entry.flagged', 'conflict.declared'],
  events: ['event.announcement', 'event.invite', 'edition.invite', 'role.given', 'settings.update', 'event.approval', 'event.awaiting', 'event.deadline'],
  chat: ['chat.message', 'entry.discussion'],
};
export const MUTE_KEYS = Object.values(MUTE_GROUPS).flat();
const keyOf = (kind: string, params: Record<string, unknown>) => (kind === 'entry.decided' ? (params.decision === 'rejected' ? 'entry.rejected' : 'entry.accepted') : kind);
const groupOf = (key: string) => Object.keys(MUTE_GROUPS).find((g) => MUTE_GROUPS[g].includes(key)) || '';
async function unmuted(ids: number[], kind: string, params: Record<string, unknown>, client: Db): Promise<number[]> {
  const key = keyOf(kind, params);
  const g = groupOf(key);
  if (!g) return ids;
  const rows = await client.user.findMany({ where: { id: { in: ids }, uiPrefs: { contains: '"mute"' } }, select: { id: true, uiPrefs: true } });
  const off = new Set(rows.filter((u) => { try { const m: string[] = JSON.parse(u.uiPrefs || '{}').mute || []; return m.includes(g) || m.includes(key); } catch { return false; } }).map((u) => u.id));
  return ids.filter((id) => !off.has(id));
}
export interface NotifyInput { kind: string; message: string; params?: Loose; link?: string; contestId?: number | null }
export async function notify(userIds: number | number[] | null | undefined, { kind, message, params = {}, link = '', contestId = null }: NotifyInput, client: Db = prisma) {
  let ids = [...new Set(([] as (number | null | undefined)[]).concat(userIds).filter((x): x is number => !!x))];
  if (!ids.length) return;
  try {
    ids = await unmuted(ids, kind, params as Record<string, unknown>, client);
    if (!ids.length) return;
    await client.notification.createMany({ data: ids.map((userId) => ({ userId, kind, message, params: JSON.stringify(params), link: String(link).slice(0, 1000), contestId })) });
    const send = pushSender;
    if (send) setImmediate(() => send(ids, { message, params, link }).catch((err) => console.error('push not sent:', err.message)));
  } catch (err) {
    console.error('notification not saved:', (err as Error).message);
  }
}

const NOT_CHAT = { kind: { not: 'chat.message' } };
export const unreadCount = (userId: number) => prisma.notification.count({ where: { userId, readAt: null, ...NOT_CHAT } });

export async function latest(userId: number, take = 8) {
  const [fresh, seen] = await Promise.all([
    prisma.notification.findMany({ where: { userId, readAt: null, ...NOT_CHAT }, orderBy: { id: 'desc' }, take: 20 }),
    prisma.notification.findMany({ where: { userId, readAt: { not: null }, ...NOT_CHAT }, orderBy: { id: 'desc' }, take: 3 }),
  ]);
  return [...fresh, ...seen.slice(0, Math.max(0, Math.min(3, take - fresh.length + 3)))];
}

export async function page(userId: number, { page: n = 1, perPage = 30 }: { page?: number; perPage?: number } = {}) {
  const [items, total] = await Promise.all([
    prisma.notification.findMany({ where: { userId, ...NOT_CHAT }, orderBy: { id: 'desc' }, skip: (n - 1) * perPage, take: perPage }),
    prisma.notification.count({ where: { userId, ...NOT_CHAT } }),
  ]);
  return { items, total, page: n, perPage };
}

export async function open(userId: number, id: number) {
  const n = await prisma.notification.findFirst({ where: { id, userId } });
  if (!n) return null;
  if (!n.readAt) await prisma.notification.update({ where: { id: n.id }, data: { readAt: new Date() } });
  return n;
}

export const markAllRead = (userId: number) => prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });

export const prune = () => prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 864e5) } } });

export function text(t: (key: string, params: Loose) => string, n: { message: string; params: string | null }): string {
  let params: Loose = {};
  try {
    params = JSON.parse(n.params || '{}');
  } catch {
  }
  return t(n.message, params);
}

