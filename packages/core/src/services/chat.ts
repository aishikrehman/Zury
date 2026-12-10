// Chat rooms: an event's ("e<id>"), its reviewers' and organizers' ("j<id>"), a series' ("s<id>"), an
// edition's ("x<id>"), and two people's ("d<low>.<high>"). New messages reach open pages at once (live.ts).
// Against spam: signed-in only, a few messages a minute, no repeats, few links, short messages; blocked
// people cannot write; superusers can hide a message; anyone can delete their own.
import { prisma, Prisma } from '@zury/db';
import type { Loose } from '../types';
import * as notifications from './notification';
import * as live from './live';
import * as permission from './permission';
import * as rounds from './rounds';
import * as ec from '../events/context';
import type { Subject } from './permission';

export const MAX_LEN = 1000;
const MAX_LINKS = 2;
const STAFF_ROLES = ['jury', 'organizer'];
const OLD_DAYS = 90; // events that ended longer ago leave the chat lists
export const DIRECT_DAYS = 90; // messages between two people are kept this long
// Pinned at the top of everyone's chat list.
export const PINNED = 'Aishik Rehman';

/** The site's switches this needs (apps/api/src/features.ts). */
export type Features = Record<string, boolean | number>;

export class ChatError extends Error {}

export type Parsed = { kind: 'direct'; users: [number, number] } | { kind: 'event' | 'jury' | 'series' | 'edition'; id: number; contestId: number };
export function parseChannel(c: unknown): Parsed | null {
  const s = String(c || '');
  const d = s.match(/^d(\d+)\.(\d+)$/);
  if (d && Number(d[1]) < Number(d[2])) return { kind: 'direct', users: [Number(d[1]), Number(d[2])] };
  const m = s.match(/^([ejsx])(\d+)$/);
  if (!m) return null;
  const kind = ({ e: 'event', j: 'jury', s: 'series', x: 'edition' } as const)[m[1] as 'e' | 'j' | 's' | 'x'];
  return { kind, id: Number(m[2]), contestId: Number(m[2]) };
}
export const directChannel = (a: number, b: number) => `d${Math.min(a, b)}.${Math.max(a, b)}`;

// Spam rules: at most 5 messages in 15 seconds and 30 in 10 minutes; the same text not twice in a minute.
const recent = new Map<number, { at: number; body: string }[]>();
function checkPace(userId: number, body: string) {
  const now = Date.now();
  const list = (recent.get(userId) || []).filter((x) => now - x.at < 10 * 60000);
  if (list.filter((x) => now - x.at < 15000).length >= 5 || list.length >= 30) throw new ChatError('You are writing too fast. Wait a little.');
  if (list.some((x) => now - x.at < 60000 && x.body === body)) throw new ChatError('You just sent that.');
  if (list.filter((x) => now - x.at < 10 * 60000 && x.body.length > 20 && x.body === body).length >= 2) throw new ChatError('You just sent that.');
  list.push({ at: now, body });
  recent.set(userId, list);
}

export function clean(input: unknown): string {
  const body = String(input || '')
    // Hidden characters that disguise text or flip its direction (spoofed links, fake names) go.
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')
    .replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    // The same character over and over (a flood) is cut to a few.
    .replace(/(.)\1{15,}/gu, '$1$1$1$1$1$1$1$1')
    .trim();
  if (!body) throw new ChatError('Write a message.');
  if (body.length > MAX_LEN) throw new ChatError('At most 1000 characters.');
  if (body.split('\n').length > 25) throw new ChatError('Too many lines in one message.');
  if ((body.match(/https?:\/\/|www\./gi) || []).length > MAX_LINKS) throw new ChatError('At most two links in a message.');
  if ((body.match(/(^|\s)@[^\s@]{2,}/g) || []).length > 5) throw new ChatError('At most five people named in one message.');
  return body;
}

type Row = { id: number; channel: string; userId: number; body: string; hiddenAt: Date | null; hiddenById: number | null; createdAt: Date };
type Person = { id: number; username: string; avatarUrl: string | null };
export type Item = { id: number; userId: number; body: string; createdAt: Date; hidden: boolean; user: Person };

async function people(ids: number[]): Promise<Map<number, Person>> {
  const list = [...new Set(ids)];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, username: true, avatarUrl: true } }) : [];
  return new Map(users.map((u) => [u.id, u]));
}
/** A message as pages get it. A hidden one keeps its place without its text (moderators see the text). */
export function item(r: Row, by: Map<number, Person>, showHidden = false): Item {
  const u = by.get(r.userId);
  return { id: r.id, userId: r.userId, body: r.hiddenAt && !showHidden ? '' : r.body, createdAt: r.createdAt, hidden: !!r.hiddenAt, user: u ? { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null } : { id: r.userId, username: '?', avatarUrl: null } };
}

/** The latest messages (or those before or after an id), oldest first; more: older ones are left. */
export async function list(channel: string, { before = null, after = null, take = 50, moderator = false }: { before?: number | null; after?: number | null; take?: number; moderator?: boolean } = {}): Promise<{ items: Item[]; more: boolean }> {
  take = Math.max(1, Math.min(100, Math.floor(take) || 50));
  const rows = (await prisma.chatMessage.findMany({
    where: { channel, ...(before ? { id: { lt: before } } : {}), ...(after ? { id: { gt: after } } : {}) },
    orderBy: { id: after ? 'asc' : 'desc' },
    take: take + 1,
  })) as Row[];
  const more = rows.length > take;
  const page = rows.slice(0, take);
  const ordered = after ? page : page.reverse();
  const by = await people(ordered.map((r) => r.userId));
  // After an id: "more" means newer ones are left; before (or the latest): older ones.
  return { items: ordered.map((r) => item(r, by, moderator)), more };
}

// An @name as written ("@Yahya_(WMBD)", "@Some.user."): a closing full stop or an unpaired ")" is the sentence's, not the name's.
export function mentionName(n: string): string {
  let s = String(n);
  for (;;) {
    if (/\.$/.test(s)) s = s.slice(0, -1);
    else if (/\)$/.test(s) && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
    else break;
  }
  return s;
}

// A conversation's address on the site, by name: @User_name for two people, the place's own path for its room
// (fnf/2026/as), and that path with /reviewers for its reviewers' room. The channel ids (d1.5, e12) still work.
export const REVIEWERS = 'reviewers';
export function addressOf(r: { room: string; path: string; person?: { username: string } }): string {
  if (r.room === 'direct' && r.person) return '@' + r.person.username.replace(/ /g, '_');
  const p = r.path.replace(/^\/(series\/)?/, '');
  return r.room === 'jury' ? `${p}/${REVIEWERS}` : p;
}
/** The channel at an address (see addressOf), or null. Who may read it is checked when it opens. */
export async function channelAt(address: unknown, me: number): Promise<string | null> {
  const a = String(address || '').trim().replace(/^\/+|\/+$/g, '').slice(0, 300);
  if (!a) return null;
  if (parseChannel(a)) return a;
  if (a.startsWith('@')) {
    const u = await prisma.user.findFirst({ where: { username: a.slice(1).replace(/_/g, ' '), status: 'active' }, select: { id: true } });
    return u && u.id !== me ? directChannel(u.id, me) : null;
  }
  const jury = a.endsWith(`/${REVIEWERS}`);
  const path = jury ? a.slice(0, -REVIEWERS.length - 1) : a;
  const c = await prisma.contest.findFirst({ where: { path: `/${path}`, deletedAt: null }, select: { id: true } });
  if (c) return `${jury ? 'j' : 'e'}${c.id}`;
  if (jury) return null;
  const [sSlug, eSlug, more] = path.split('/');
  if (more !== undefined) return null;
  const series = await prisma.eventSeries.findFirst({ where: { slug: sSlug, deletedAt: null }, select: { id: true } });
  if (!series) return null;
  if (!eSlug) return `s${series.id}`;
  const x = await prisma.edition.findFirst({ where: { seriesId: series.id, slug: eSlug, deletedAt: null }, select: { id: true } });
  return x ? `x${x.id}` : null;
}

/** A chat's address (/chat/<channel>), for notification links. (Old /inbox/… links still lead there.) */
export function chatHref(channel: string | null): string {
  return channel && parseChannel(channel) ? `/chat/${channel}` : '/chat';
}

// The other person in a conversation, and people named with @, hear of it on their devices (push): who wrote and
// what (the start), leading to the chat; one note per chat on a device, replaced by the next (at most one a minute).
const told = new Map<string, number>();
async function tell({ user, channel, body, contest, link: given }: { user: Loose; channel: string; body: string; contest: Loose | null; link: string }) {
  const targets: number[] = [];
  const dmp = parseChannel(channel);
  if (dmp && dmp.kind === 'direct') targets.push(dmp.users.find((id) => id !== user.id)!);
  const names = [...body.matchAll(/(?:^|[\s(])@([^\s@,:;!?<>&"']{2,85})/g)].map((m) => mentionName(m[1]).replace(/_/g, ' ')).filter((n) => n.length >= 2);
  if (names.length) {
    const found = await prisma.user.findMany({ where: { username: { in: names.slice(0, 5) } }, select: { id: true } });
    targets.push(...found.map((u) => u.id));
  }
  const now = Date.now();
  const fresh = [...new Set(targets)].filter((id) => id && id !== user.id && now - (told.get(`${id}:${channel}`) || 0) > 60000);
  if (!fresh.length) return;
  fresh.forEach((id) => told.set(`${id}:${channel}`, now));
  const text = body.replace(/\s+/g, ' ').trim().slice(0, 140);
  await notifications.notify(fresh, { kind: 'chat.message', message: dmp && dmp.kind === 'direct' ? '{name}: {text}' : '{name} mentioned you in a chat: {text}', params: { name: user.username, text }, link: given || chatHref(channel), contestId: contest ? contest.id : null });
}

/** A new message. contest: the event, for an event's rooms (its blocks, its link); link: where a notification leads. */
export async function post({ user, channel, body, contest = null, link = '' }: { user: Loose | null; channel: string | null; body: unknown; contest?: Loose | null; link?: string }): Promise<Item> {
  if (!user || user.status === 'blocked') throw new ChatError('You cannot write here.');
  const text = clean(body);
  const ch = parseChannel(channel);
  if (!ch || !channel) throw new ChatError('Unknown chat.');
  if (contest && (await prisma.eventBlock.count({ where: { contestId: contest.id, userId: user.id, liftedAt: null } }))) throw new ChatError('You cannot write here.');
  checkPace(user.id, text);
  const msg = (await prisma.chatMessage.create({ data: { channel, userId: user.id, body: text } })) as Row;
  const full = item(msg, await people([msg.userId]));
  await live.publish({ type: 'message', channel, item: full as unknown as Record<string, unknown> });
  await tell({ user, channel, body: text, contest, link }).catch(() => null);
  return full;
}

/** Hidden by a moderator, or deleted by its writer (own). null: no such message in this chat. */
export async function hide({ actor, id, channel, own }: { actor: Loose; id: number; channel: string; own: boolean }) {
  const m = await prisma.chatMessage.findFirst({ where: { id, channel } });
  if (!m) return null;
  if (own && m.userId !== actor.id) throw new ChatError("You don't have permission to do that.");
  await prisma.chatMessage.update({ where: { id }, data: { hiddenAt: new Date(), hiddenById: actor.id } });
  await live.publish({ type: 'hide', channel, id });
  return m;
}

export async function markRead(userId: number, channel: string, lastId: number) {
  if (!userId || !lastId) return;
  unreadCache.delete(userId);
  await prisma.chatRead.upsert({ where: { userId_channel: { userId, channel } }, update: { lastId }, create: { userId, channel, lastId } }).catch(() => null);
  await live.publish({ type: 'read', channel, userId, lastId });
}

/** The other side's last read message in a direct conversation (for "seen"). */
export async function readUpTo(channel: string, userId: number): Promise<number | null> {
  const p = parseChannel(channel);
  if (!p || p.kind !== 'direct') return null;
  const other = p.users.find((id) => id !== userId)!;
  const r = await prisma.chatRead.findUnique({ where: { userId_channel: { userId: other, channel } } });
  return r ? r.lastId : null;
}

// Chats are kept until their event, series or edition is archived (results final); then deleted.
export async function prune(directDays = DIRECT_DAYS): Promise<number> {
  let count = await pruneArchived();
  count += (await prisma.chatMessage.deleteMany({ where: { channel: { startsWith: 'd' }, createdAt: { lt: new Date(Date.now() - directDays * 86400000) } } })).count;
  if (count) await prisma.$executeRawUnsafe('DELETE r FROM ChatRead r LEFT JOIN ChatMessage m ON m.channel = r.channel WHERE m.id IS NULL');
  return count;
}

// The chats of archived (or deleted) events, series and editions are deleted.
export async function pruneArchived(): Promise<number> {
  const [events, series, editions] = await Promise.all([
    prisma.contest.findMany({ where: { OR: [{ status: 'archived' }, { deletedAt: { not: null } }] }, select: { id: true } }),
    prisma.eventSeries.findMany({ where: { OR: [{ status: 'archived' }, { deletedAt: { not: null } }] }, select: { id: true } }),
    prisma.edition.findMany({ where: { OR: [{ status: 'archived' }, { deletedAt: { not: null } }] }, select: { id: true } }),
  ]);
  const channels = [...events.flatMap((e) => [`e${e.id}`, `j${e.id}`]), ...series.map((s) => `s${s.id}`), ...editions.map((e) => `x${e.id}`)];
  if (!channels.length) return 0;
  const { count } = await prisma.chatMessage.deleteMany({ where: { channel: { in: channels } } });
  await prisma.chatRead.deleteMany({ where: { channel: { in: channels } } });
  return count;
}

// Two people may write to each other: anyone with an active account (no shared event needed).
export async function mayWrite(a: number, b: number): Promise<boolean> {
  if (!a || !b || a === b) return false;
  return (await prisma.user.count({ where: { id: { in: [a, b] }, status: 'active' } })) === 2;
}

// May this person be in this series' or edition's room? Only if they take part in one of its events or hold a role on it.
export async function inLevel(userId: number | null | undefined, kind: 'series' | 'edition', id: number): Promise<boolean> {
  if (!userId) return false;
  const k = kind === 'series' ? 'seriesId' : 'editionId';
  const [m, r] = await Promise.all([
    prisma.contestMembership.count({ where: { userId, status: 'active', contest: { deletedAt: null, [k]: id } } }),
    prisma.scopeRole.count({ where: { userId, [k]: id } }),
  ]);
  return m + r > 0;
}

export const isSuperuser = (subject: Subject | null | undefined) => ((subject && subject.user && subject.user.globalRoles) || []).some((r: Loose) => r.role === 'superuser');

function extras(settings: Loose | null | undefined) {
  let x: Loose = {};
  try { x = JSON.parse((settings && settings.extras) || '{}') || {}; } catch { x = {}; }
  return { chat: x.chat !== false, juryChat: x.juryChat !== false };
}
const eventLogo = (c: Loose) => c.logoUrl || c.editionOf?.logoUrl || c.editionOf?.series?.logoUrl || c.series?.logoUrl || null;

export interface Access {
  channel: string;
  kind: 'direct' | 'event' | 'jury' | 'series' | 'edition';
  read: boolean;
  write: boolean;
  moderate: boolean;
  /** For an event's rooms: the event (its blocks, notification link). */
  contest: Loose | null;
  /** Where a notification leads. */
  link: string;
  title: string;
  sub?: string;
  href?: string;
  avatarUrl?: string | null;
  peer?: Person;
}
export type AccessResult = Access | { status: 403 | 404 };

/**
 * Who may read, write and moderate a chat. 404: no such chat;
 * 403: there is one, not for this person.
 */
export async function access(subject: Subject, channel: string, F: Features): Promise<AccessResult> {
  const ch = parseChannel(channel);
  const me = subject.user;
  if (!ch || !me) return { status: 404 };
  const su = isSuperuser(subject);
  if (ch.kind === 'direct') {
    if (!F.directMessages || !ch.users.includes(me.id)) return { status: 403 };
    const other = ch.users.find((id) => id !== me.id)!;
    const peer = (await prisma.user.findUnique({ where: { id: other }, select: { id: true, username: true, avatarUrl: true } })) || { id: other, username: '?', avatarUrl: null };
    // An account that is gone: the conversation can be read, not written to.
    return { channel, kind: 'direct', read: true, write: await mayWrite(me.id, peer.id), moderate: false, contest: null, link: chatHref(channel), title: peer.username, href: `/users/${encodeURIComponent(peer.username)}`, avatarUrl: peer.avatarUrl ?? null, peer: { id: peer.id, username: peer.username, avatarUrl: peer.avatarUrl ?? null } };
  }
  if (ch.kind === 'event' || ch.kind === 'jury') {
    const contest = await prisma.contest.findFirst({ where: { id: ch.id, deletedAt: null }, include: { settings: true, wikis: true, series: true, editionOf: { include: { series: true } } } });
    if (!contest) return { status: 404 };
    const { settings: raw, wikis, series, editionOf, ...rest } = contest as Loose;
    const settings = rounds.overlay(rest, raw || { contestId: rest.id, ...ec.defaultSettings(rest.type) });
    const participating = (wikis as Loose[]).filter((w) => w.status !== 'pending');
    const scope = await permission.contestScope(subject, rest, { settings, wikis: participating.map((w) => w.wiki) });
    if (!ec.isVisible(rest, scope)) return { status: 404 };
    // An archived event has no chat any more; nor one linked to Feather or Fountain (it is run there).
    if (rest.status === 'archived' || ec.linkedFrom(participating)) return { status: 403 };
    const p = scope.permissions;
    const staff = p.has('reviewAppeal') || p.has('manageAppeals') || p.has('manageEvent') || (scope.eventRoles || []).includes('jury');
    // Only the event's own people (participants, reviewers, organizers) see and write in its chat.
    const member = (scope.eventRoles || []).length > 0 || staff || su;
    const x = extras(settings);
    const open = member && (ch.kind === 'event' ? !!F.chat && x.chat : !!F.juryChat && staff && x.juryChat);
    if (!open) return { status: 403 };
    const blocked = (await prisma.eventBlock.count({ where: { contestId: rest.id, userId: me.id, liftedAt: null } })) > 0;
    const path = rest.path || `/contest/${rest.id}`;
    return { channel, kind: ch.kind, read: true, write: !blocked, moderate: su, contest: rest, link: '', title: rest.title, sub: ch.kind === 'jury' ? 'Reviewers and organizers' : undefined, href: path, avatarUrl: eventLogo({ ...rest, series, editionOf }) };
  }
  // A series' or an edition's room.
  const row: Loose | null = ch.kind === 'series'
    ? await prisma.eventSeries.findFirst({ where: { id: ch.id, deletedAt: null }, select: { title: true, slug: true, status: true, visibility: true, logoUrl: true } })
    : await prisma.edition.findFirst({ where: { id: ch.id, deletedAt: null }, select: { title: true, slug: true, status: true, visibility: true, logoUrl: true, series: { select: { slug: true, logoUrl: true } } } });
  // The switch, then whether this person is in it, then the room itself.
  if (!F.levelChat) return { status: 403 };
  if (!su && !(await inLevel(me.id, ch.kind, ch.id))) return { status: 403 };
  if (!row) return { status: 404 };
  if (row.visibility === 'private' || ['draft', 'archived'].includes(row.status)) return { status: 403 };
  const path = ch.kind === 'series' ? `/${row.slug}` : `/series/${row.series.slug}/${row.slug}`;
  return { channel, kind: ch.kind, read: true, write: true, moderate: su, contest: null, link: chatHref(channel), title: row.title, href: path, avatarUrl: row.logoUrl || row.series?.logoUrl || null };
}
export const denied = (a: AccessResult): a is { status: 403 | 404 } => 'status' in a;

/**
 * Two people who may not write to each other (an account gone or blocked)
 * get "Unknown chat." after the text is checked.
 */
export async function send(user: Loose, a: Access, body: unknown): Promise<Item> {
  if (a.kind === 'direct' && !a.write) return post({ user, channel: null, body });
  return post({ user, channel: a.channel, body, contest: a.contest, link: a.link });
}

// ── The list of rooms ──
export interface Room {
  channel: string;
  room: 'direct' | 'event' | 'jury' | 'series' | 'edition';
  title: string;
  path: string;
  logo?: string | null;
  editionId?: number | null;
  old?: boolean;
  group?: string;
  topic?: string;
  person?: Person;
  pinned?: boolean;
  lastAt?: Date | null;
  lastId?: number | null;
}

/**
 * The chat rooms a person belongs to: their events' rooms (the reviewers' room for reviewers and organizers),
 * the series and edition rooms of their events and roles, and their conversations. Newest activity first.
 */
export async function myRooms(userId: number, F: Features): Promise<Room[]> {
  if (!F.chat && !F.juryChat && !F.levelChat && !F.directMessages) return [];
  const OLD = Number(F.oldEventDays) || OLD_DAYS;
  const ms = await prisma.contestMembership.findMany({
    where: { userId, status: 'active', contest: { deletedAt: null, status: { notIn: ['draft', 'archived', 'cancelled'] } } },
    select: { role: true, contest: { select: { id: true, title: true, path: true, logoUrl: true, endDate: true, seriesId: true, editionId: true, series: { select: { logoUrl: true } }, editionOf: { select: { logoUrl: true, series: { select: { logoUrl: true } } } }, settings: { select: { extras: true } }, wikis: { select: ec.LINK_FIELDS } } } },
  });
  const rooms = new Map<string, Room>();
  const oldBefore = Date.now() - OLD * 86400000;
  const isOld = (end: Date | null | undefined) => !!end && new Date(end).getTime() < oldBefore;
  for (const m of ms) {
    const c = m.contest as Loose;
    const x = extras(c.settings);
    const path = c.path || `/contest/${c.id}`;
    if (ec.linkedFrom(c.wikis)) continue;
    const logo = eventLogo(c);
    if (F.chat && x.chat) rooms.set(`e${c.id}`, { channel: `e${c.id}`, title: c.title, path, room: 'event', logo, editionId: c.editionId, old: isOld(c.endDate) });
    if (F.juryChat && x.juryChat && STAFF_ROLES.includes(m.role)) rooms.set(`j${c.id}`, { channel: `j${c.id}`, title: c.title, path, room: 'jury', logo, editionId: c.editionId, old: isOld(c.endDate) });
  }
  const held = !F.levelChat ? [] : await prisma.scopeRole.findMany({ where: { userId }, select: { seriesId: true, editionId: true } });
  const sIds = !F.levelChat ? [] : [...new Set([...ms.map((m) => m.contest.seriesId), ...held.map((r) => r.seriesId)].filter((v): v is number => !!v))];
  const xIds = !F.levelChat ? [] : [...new Set([...ms.map((m) => m.contest.editionId), ...held.map((r) => r.editionId)].filter((v): v is number => !!v))];
  const [series, eds] = await Promise.all([
    sIds.length ? prisma.eventSeries.findMany({ where: { id: { in: sIds }, deletedAt: null, status: { not: 'archived' } }, select: { id: true, title: true, slug: true, logoUrl: true } }) : [],
    xIds.length ? prisma.edition.findMany({ where: { id: { in: xIds }, deletedAt: null, status: { not: 'archived' } }, select: { id: true, title: true, slug: true, endDate: true, logoUrl: true, series: { select: { slug: true, logoUrl: true } } } }) : [],
  ]);
  for (const s of series) rooms.set(`s${s.id}`, { channel: `s${s.id}`, title: s.title, path: `/${s.slug}`, room: 'series', logo: s.logoUrl || null });
  // An edition with no end date of its own ends with its last event.
  const noEnd = (eds as Loose[]).filter((e) => !e.endDate).map((e) => e.id);
  const lastEnd = noEnd.length ? await prisma.contest.groupBy({ by: ['editionId'], where: { editionId: { in: noEnd }, deletedAt: null }, _max: { endDate: true } }) : [];
  for (const l of lastEnd) { const e = (eds as Loose[]).find((x) => x.id === l.editionId); if (e) e.endDate = l._max.endDate; }
  for (const e of eds as Loose[]) rooms.set(`x${e.id}`, { channel: `x${e.id}`, title: e.title, path: `/series/${e.series.slug}/${e.slug}`, room: 'edition', group: `x${e.id}`, logo: e.logoUrl || e.series.logoUrl || null, old: isOld(e.endDate) });
  // An edition is a group with topics: its own room first, then each of its events (by the event's wiki code).
  for (const r of rooms.values()) {
    if (!['event', 'jury'].includes(r.room) || !r.editionId || !rooms.has(`x${r.editionId}`)) continue;
    r.group = `x${r.editionId}`;
    r.topic = (r.path.match(/\/([a-z][a-z0-9-]{1,15})$/) || [])[1] || r.title;
  }
  // Conversations between two people.
  const dms = !F.directMessages ? [] : await prisma.$queryRawUnsafe<{ channel: string }[]>('SELECT DISTINCT channel FROM ChatMessage WHERE channel LIKE ? OR channel LIKE ? LIMIT 100', `d${userId}.%`, `d%.${userId}`);
  const pairs = dms.map((r) => [r.channel, parseChannel(r.channel)] as const).filter((x): x is readonly [string, { kind: 'direct'; users: [number, number] }] => !!x[1] && x[1].kind === 'direct' && x[1].users.includes(userId));
  if (pairs.length) {
    const others = await prisma.user.findMany({ where: { id: { in: pairs.map(([, p]) => p.users.find((id) => id !== userId)!) } }, select: { id: true, username: true, avatarUrl: true } });
    for (const [c, p] of pairs) {
      const o = others.find((u) => u.id === p.users.find((id) => id !== userId));
      if (o) rooms.set(c, { channel: c, title: o.username, path: `/users/${encodeURIComponent(o.username)}`, room: 'direct', person: { id: o.id, username: o.username, avatarUrl: o.avatarUrl ?? null } });
    }
  }
  return [...rooms.values()];
}

export interface RoomView {
  channel: string;
  kind: Room['room'];
  title: string;
  sub?: string;
  href?: string;
  avatarUrl?: string | null;
  peer?: Person;
  last?: { id: number; body: string; at: Date; userId: number; username: string };
  unread: number;
  old?: boolean;
  group?: string;
  topic?: string;
  pinned?: boolean;
  // Its address (addressOf).
  addr: string;
}

/** Messages by others after one's last read mark, per chat. */
async function unreadCounts(userId: number, channels: string[]): Promise<Map<string, number>> {
  if (!channels.length) return new Map();
  const rows = await prisma.$queryRaw<{ channel: string; n: bigint }[]>`
    SELECT m.channel, COUNT(*) AS n FROM ChatMessage m LEFT JOIN ChatRead r ON r.userId = ${userId} AND r.channel = m.channel
    WHERE m.channel IN (${Prisma.join(channels)}) AND m.id > COALESCE(r.lastId, 0) AND m.userId <> ${userId} AND m.hiddenAt IS NULL
    GROUP BY m.channel`;
  return new Map(rows.map((r) => [r.channel, Number(r.n)]));
}

/** The chat page's list: rooms and people, Zury's maker pinned first, then by latest message. */
export async function rooms(userId: number, F: Features): Promise<RoomView[]> {
  const list = await myRooms(userId, F);
  if (F.directMessages) {
    const pin = await prisma.user.findFirst({ where: { username: PINNED, status: 'active' }, select: { id: true, username: true, avatarUrl: true } });
    if (pin && pin.id !== userId) {
      const channel = directChannel(pin.id, userId);
      const had = list.find((r) => r.channel === channel);
      if (had) had.pinned = true;
      else list.push({ channel, room: 'direct', title: pin.username, path: `/users/${encodeURIComponent(pin.username)}`, person: { id: pin.id, username: pin.username, avatarUrl: pin.avatarUrl ?? null }, pinned: true });
    }
  }
  if (!list.length) return [];
  const chans = list.map((r) => r.channel);
  const [lasts, unread] = await Promise.all([
    prisma.chatMessage.groupBy({ by: ['channel'], where: { channel: { in: chans } }, _max: { id: true } }),
    unreadCounts(userId, chans),
  ]);
  const lastIds = lasts.map((l) => l._max.id).filter((v): v is number => !!v);
  const msgs = lastIds.length ? ((await prisma.chatMessage.findMany({ where: { id: { in: lastIds } } })) as Row[]) : [];
  const by = await people(msgs.map((m) => m.userId));
  const byChannel = new Map(msgs.map((m) => [m.channel, m]));
  const out: RoomView[] = list.map((r) => {
    const m = byChannel.get(r.channel);
    const v: RoomView = { channel: r.channel, addr: addressOf(r), kind: r.room, title: r.title, href: r.path, avatarUrl: r.room === 'direct' ? r.person?.avatarUrl ?? null : r.logo ?? null, unread: unread.get(r.channel) || 0 };
    if (r.room === 'jury') v.sub = 'Reviewers and organizers';
    if (r.person) v.peer = r.person;
    if (m) v.last = { id: m.id, body: m.hiddenAt ? '' : m.body.slice(0, 160), at: m.createdAt, userId: m.userId, username: by.get(m.userId)?.username || '?' };
    if (r.old) v.old = true;
    if (r.group) v.group = r.group;
    if (r.topic) v.topic = r.topic;
    if (r.pinned) v.pinned = true;
    return v;
  });
  const at = (v: RoomView) => (v.last ? +v.last.at : 0);
  return out.sort((a, b) => (b.pinned ? 1 : 0) - (a.pinned ? 1 : 0) || at(b) - at(a));
}

// How many messages a person has not seen yet, in all their rooms (kept a minute, for the header's chat badge).
const unreadCache = new Map<number, { at: number; n: number }>();
export async function unreadRooms(userId: number, F: Features): Promise<number> {
  const hit = unreadCache.get(userId);
  if (hit && Date.now() - hit.at < 60000) return hit.n;
  const list = (await myRooms(userId, F)).filter((r) => !r.old);
  const n = [...(await unreadCounts(userId, list.map((r) => r.channel))).values()].reduce((sum, x) => sum + Math.max(0, x), 0);
  unreadCache.set(userId, { at: Date.now(), n });
  return n;
}

/** People one may start a conversation with (an active account), by the start of their name. */
export async function findPeople(userId: number, q: unknown) {
  const term = String(q || '').replace(/^(User|ব্যবহারকারী):/i, '').replace(/_/g, ' ').trim().slice(0, 85);
  if (!term) return [];
  return prisma.user.findMany({ where: { username: { startsWith: term }, status: 'active', NOT: { id: userId } }, select: { id: true, username: true, avatarUrl: true }, orderBy: { lastLoginAt: 'desc' }, take: 8 });
}

const ROLE_ORDER = ['organizer', 'jury', 'participant'];
/** Who is in a chat: the two people, or those who may write in a room (the first 100), and how many. */
export async function info(a: Access) {
  const ch = parseChannel(a.channel)!;
  let members: (Person & { role?: string })[] = [];
  let total = 0;
  const CAP = 100;
  if (ch.kind === 'direct') {
    const by = await people(ch.users);
    members = ch.users.map((id) => by.get(id)).filter((u): u is Person => !!u).map((u) => ({ id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null }));
    total = members.length;
  } else {
    const roles = new Map<number, string>();
    const add = (id: number, role: string) => { const had = roles.get(id); if (!had || ROLE_ORDER.indexOf(role) < ROLE_ORDER.indexOf(had)) roles.set(id, role); };
    if (ch.kind === 'event' || ch.kind === 'jury') {
      const ms = await prisma.contestMembership.findMany({ where: { contestId: ch.id, status: 'active', ...(ch.kind === 'jury' ? { role: { in: STAFF_ROLES } } : {}), user: { status: 'active' } }, select: { userId: true, role: true } });
      for (const m of ms) add(m.userId, m.role);
    } else {
      const k = ch.kind === 'series' ? 'seriesId' : 'editionId';
      const [ms, sr] = await Promise.all([
        prisma.contestMembership.findMany({ where: { status: 'active', contest: { deletedAt: null, [k]: ch.id }, user: { status: 'active' } }, select: { userId: true, role: true } }),
        prisma.scopeRole.findMany({ where: { [k]: ch.id }, select: { userId: true, role: true } }),
      ]);
      for (const r of sr) add(r.userId, r.role);
      for (const m of ms) add(m.userId, m.role);
    }
    total = roles.size;
    const rank = (r: string) => { const i = ROLE_ORDER.indexOf(r); return i < 0 ? -1 : i; };
    const ids = [...roles.entries()].sort((x, y) => rank(x[1]) - rank(y[1]) || x[0] - y[0]).slice(0, CAP).map(([id]) => id);
    const by = await people(ids);
    members = ids.map((id) => by.get(id)).filter((u): u is Person => !!u).map((u) => ({ id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null, role: roles.get(u.id) }));
  }
  const messages = await prisma.chatMessage.count({ where: { channel: a.channel, hiddenAt: null } });
  return { channel: a.channel, kind: a.kind, title: a.title, ...(a.sub ? { sub: a.sub } : {}), ...(a.href ? { href: a.href } : {}), avatarUrl: a.avatarUrl ?? null, members, counts: { messages, members: total } };
}

// ── One live stream per open tab ──
const openStreams = new Map<number, number>();
export const MAX_STREAMS = 12;
export type StreamWrite = (event: string, data: unknown, id?: number) => void;

/**
 * Starts a person's live stream: what they may see of every live event goes to write(). Answers null
 * when they have too many open, else the function that ends it (call it when the
 * connection closes: it lets go of everything). since: Last-Event-ID, to send what was missed first.
 */
export async function openStream(subject: Subject, F: Features, write: StreamWrite, since = 0): Promise<(() => void) | null> {
  const me = subject.user!.id as number;
  if ((openStreams.get(me) || 0) >= MAX_STREAMS) return null;
  openStreams.set(me, (openStreams.get(me) || 0) + 1);
  const su = isSuperuser(subject);
  let allowed = new Set<string>();
  let loadedAt = 0;
  const checked = new Map<string, { ok: boolean; at: number }>();
  const refresh = async () => {
    allowed = new Set((await myRooms(me, F).catch(() => [] as Room[])).filter((r) => r.room !== 'direct').map((r) => r.channel));
    loadedAt = Date.now();
    checked.clear();
  };
  await refresh();
  // A direct conversation of one's own; a room of one's own; or (superusers, or rooms not in the list) asked once a while.
  const sees = async (channel: string): Promise<boolean> => {
    if (Date.now() - loadedAt > 2 * 60000) await refresh();
    const p = parseChannel(channel);
    if (!p) return false;
    if (p.kind === 'direct') return !!F.directMessages && p.users.includes(me);
    if (allowed.has(channel)) return true;
    if (!su) return false;
    const hit = checked.get(channel);
    if (hit && Date.now() - hit.at < 2 * 60000) return hit.ok;
    const a = await access(subject, channel, F).catch(() => ({ status: 403 as const }));
    const ok = !denied(a);
    checked.set(channel, { ok, at: Date.now() });
    return ok;
  };
  let open = true;
  // Events are written in order, one after another (access checks may wait on the database).
  let queue: Promise<void> = Promise.resolve();
  const onEvent = (ev: live.LiveEvent) => {
    queue = queue.then(async () => {
      if (!open) return;
      if (ev.type === 'allow') { if (ev.userId === me) allowed.add(ev.channel); return; }
      if (ev.type === 'presence') { if (ev.to.includes(me)) write('presence', { userId: ev.userId, online: ev.online, lastSeen: ev.lastSeen }); return; }
      if (ev.type === 'read') {
        const p = parseChannel(ev.channel);
        if (ev.userId === me || (p && p.kind === 'direct' && p.users.includes(me))) write('read', { channel: ev.channel, userId: ev.userId, lastId: ev.lastId });
        return;
      }
      if (!(await sees(ev.channel))) return;
      if (!open) return;
      if (ev.type === 'message') {
        const it = ev.item as Loose;
        write('message', { channel: ev.channel, item: it }, Number(it.id));
        if (it.userId !== me) unreadCache.delete(me);
      } else if (ev.type === 'hide') write('hide', { channel: ev.channel, id: ev.id });
    }).catch(() => undefined);
  };
  const stop = live.listen(onEvent);
  // Missed while away (after Last-Event-ID): the messages of one's chats, oldest first.
  if (since > 0) {
    const dms = F.directMessages ? await prisma.$queryRawUnsafe<{ channel: string }[]>('SELECT DISTINCT channel FROM ChatMessage WHERE id > ? AND (channel LIKE ? OR channel LIKE ?) LIMIT 100', since, `d${me}.%`, `d%.${me}`) : [];
    const chans = [...allowed, ...dms.map((d) => d.channel).filter((c) => { const p = parseChannel(c); return p && p.kind === 'direct' && p.users.includes(me); })];
    if (chans.length) {
      const rows = (await prisma.chatMessage.findMany({ where: { channel: { in: chans }, id: { gt: since }, hiddenAt: null }, orderBy: { id: 'asc' }, take: 100 })) as Row[];
      const by = await people(rows.map((r) => r.userId));
      for (const r of rows) if (open) write('message', { channel: r.channel, item: item(r, by) }, r.id);
    }
  }
  return () => {
    if (!open) return;
    open = false;
    stop();
    const n = (openStreams.get(me) || 1) - 1;
    if (n > 0) openStreams.set(me, n); else openStreams.delete(me);
  };
}
export const openStreamCount = (userId?: number) => (userId ? openStreams.get(userId) || 0 : [...openStreams.values()].reduce((a, b) => a + b, 0));
