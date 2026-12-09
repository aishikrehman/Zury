// Zury's own notifications (the bell in the header). Each is a message key with values, so it
// shows in the reader's language. Sending never fails the action that caused it.
import { prisma } from '@zury/db';
import type { Loose } from '../types';
import type { Db } from './audit';

export interface PushMessage { message: string; params: Loose; link: string }
// Web Push is sent by whoever sets this (it needs the translations).
let pushSender: ((ids: number[], msg: PushMessage) => Promise<void>) | null = null;
export function setPushSender(fn: typeof pushSender) {
  pushSender = fn;
}

const KEEP_DAYS = 90;

// One person or several; client: a transaction, when the cause is part of one.
export interface NotifyInput { kind: string; message: string; params?: Loose; link?: string; contestId?: number | null }
export async function notify(userIds: number | number[] | null | undefined, { kind, message, params = {}, link = '', contestId = null }: NotifyInput, client: Db = prisma) {
  const ids = [...new Set(([] as (number | null | undefined)[]).concat(userIds).filter((x): x is number => !!x))];
  if (!ids.length) return;
  try {
    await client.notification.createMany({ data: ids.map((userId) => ({ userId, kind, message, params: JSON.stringify(params), link: String(link).slice(0, 1000), contestId })) });
    const send = pushSender;
    if (send) setImmediate(() => send(ids, { message, params, link }).catch((err) => console.error('push not sent:', err.message)));
  } catch (err) {
    console.error('notification not saved:', (err as Error).message);
  }
}

// Chat messages are shown by the chat icon, not here.
const NOT_CHAT = { kind: { not: 'chat.message' } };
export const unreadCount = (userId: number) => prisma.notification.count({ where: { userId, readAt: null, ...NOT_CHAT } });

export function latest(userId: number, take = 8) {
  return prisma.notification.findMany({ where: { userId, ...NOT_CHAT }, orderBy: { id: 'desc' }, take });
}

export async function page(userId: number, { page: n = 1, perPage = 30 }: { page?: number; perPage?: number } = {}) {
  const [items, total] = await Promise.all([
    prisma.notification.findMany({ where: { userId, ...NOT_CHAT }, orderBy: { id: 'desc' }, skip: (n - 1) * perPage, take: perPage }),
    prisma.notification.count({ where: { userId, ...NOT_CHAT } }),
  ]);
  return { items, total, page: n, perPage };
}

// Opening one marks it read and gives where it leads.
export async function open(userId: number, id: number) {
  const n = await prisma.notification.findFirst({ where: { id, userId } });
  if (!n) return null;
  if (!n.readAt) await prisma.notification.update({ where: { id: n.id }, data: { readAt: new Date() } });
  return n;
}

export const markAllRead = (userId: number) => prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });

// Old read notifications are dropped (called from the daily maintenance).
export const prune = () => prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 864e5) } } });

// The text in the reader's language.
export function text(t: (key: string, params: Loose) => string, n: { message: string; params: string | null }): string {
  let params: Loose = {};
  try {
    params = JSON.parse(n.params || '{}');
  } catch {
    /* shown without values */
  }
  return t(n.message, params);
}

