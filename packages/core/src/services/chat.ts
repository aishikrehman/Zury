import fs from 'fs';
import os from 'os';
import path from 'path';
import crypto from 'crypto';
import { prisma, Prisma } from '@zury/db';
import type { Loose } from '../types';
import * as notifications from './notification';
import * as live from './live';
import * as permission from './permission';
import * as rounds from './rounds';
import * as ec from '../events/context';
import { screen } from './chatFilter';
import { read as readParticipation } from './participation';
import type { Subject } from './permission';

export const MAX_LEN = 1000;
const MAX_LINKS = 2;
const STAFF_ROLES = ['jury', 'organizer'];
const OLD_DAYS = 90;
export const PINNED = 'Aishik Rehman';

export type Features = Record<string, boolean | number>;

export class ChatError extends Error {}

export type Parsed = { kind: 'direct'; users: [number, number] } | { kind: 'event' | 'jury' | 'series' | 'edition' | 'entry'; id: number; contestId: number };
export function parseChannel(c: unknown): Parsed | null {
  const s = String(c || '');
  const d = s.match(/^d(\d+)\.(\d+)$/);
  if (d && Number(d[1]) < Number(d[2])) return { kind: 'direct', users: [Number(d[1]), Number(d[2])] };
  const m = s.match(/^([ejsxn])(\d+)$/);
  if (!m) return null;
  const kind = ({ e: 'event', j: 'jury', s: 'series', x: 'edition', n: 'entry' } as const)[m[1] as 'e' | 'j' | 's' | 'x' | 'n'];
  return { kind, id: Number(m[2]), contestId: Number(m[2]) };
}
export const directChannel = (a: number, b: number) => `d${Math.min(a, b)}.${Math.max(a, b)}`;
export const entryChannel = (entryId: number) => `n${entryId}`;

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
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁠-⁤⁦-⁩﻿]/g, '')
    .replace(/\r/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n')
    .replace(/(.)\1{15,}/gu, '$1$1$1$1$1$1$1$1')
    .trim();
  if (!body) throw new ChatError('Write a message.');
  if (body.length > MAX_LEN) throw new ChatError('At most 1000 characters.');
  if (body.split('\n').length > 25) throw new ChatError('Too many lines in one message.');
  if ((body.match(/https?:\/\/|www\./gi) || []).length > MAX_LINKS) throw new ChatError('At most two links in a message.');
  if ((body.match(/(^|\s)@[^\s@]{2,}/g) || []).length > 5) throw new ChatError('At most five people named in one message.');
  return body;
}

type Row = { id: number; channel: string; userId: number; body: string; replyToId?: number | null; editedAt?: Date | null; pinnedAt?: Date | null; pinnedById?: number | null; image?: string | null; imageUntil?: Date | null; hiddenAt: Date | null; hiddenById: number | null; createdAt: Date };
export type Reaction = { e: string; users: number[] };
export type Card = { id: number; title: string; event: string; words: number | null; status: string | null; href: string };
export type Photo = { url: string | null; until: Date | null };
export type Quote = { id: number; userId: number; username: string; body: string; hidden: boolean; masked?: string };
type Person = { id: number; username: string; avatarUrl: string | null; masked?: string };
export type Item = { id: number; userId: number; body: string; createdAt: Date; hidden: boolean; user: Person; reply?: Quote | null; editedAt?: Date | null; pinned?: boolean; photo?: Photo | null; reactions?: Reaction[]; cards?: Card[] };
export const EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
export const EDIT_MINUTES = 15;
export const PHOTO_DAYS = 7;
export const PHOTO_DAILY = 10;
const PHOTO_MAX = 450 * 1024;
export function photoDir(): string {
  const base = process.env.ZURY_FILES_DIR || (process.env.TOOL_DATA_DIR ? path.join(process.env.TOOL_DATA_DIR, 'files') : path.join(os.homedir(), '.zury-files'));
  return path.join(base, 'chat-photos');
}
const photoUrl = (r: Row): string | null => (r.image && r.image.startsWith('tmp:') && r.imageUntil && r.imageUntil.getTime() > Date.now() ? `/api/chat/c/${encodeURIComponent(r.channel)}/photo/${r.id}` : null);

async function people(ids: number[]): Promise<Map<number, Person>> {
  const list = [...new Set(ids)];
  const users = list.length ? await prisma.user.findMany({ where: { id: { in: list } }, select: { id: true, username: true, avatarUrl: true } }) : [];
  return new Map(users.map((u) => [u.id, u]));
}
async function quotes(rows: Row[]): Promise<Map<number, Row>> {
  const ids = [...new Set(rows.map((r) => r.replyToId).filter((x): x is number => !!x))];
  const got = ids.length ? ((await prisma.chatMessage.findMany({ where: { id: { in: ids } } })) as Row[]) : [];
  return new Map(got.map((r) => [r.id, r]));
}
function quoteOf(r: Row, q: Map<number, Row>, by: Map<number, Person>): Quote | null {
  if (!r.replyToId) return null;
  const p = q.get(r.replyToId);
  if (!p || p.channel !== r.channel) return { id: r.replyToId, userId: 0, username: '', body: '', hidden: true };
  return { id: p.id, userId: p.userId, username: by.get(p.userId)?.username || '?', body: p.hiddenAt ? '' : p.body.slice(0, 200), hidden: !!p.hiddenAt };
}
type Extra = { reactions?: Map<number, Reaction[]>; cards?: Map<number, Card[]> };
export function item(r: Row, by: Map<number, Person>, showHidden = false, q: Map<number, Row> = new Map(), x: Extra = {}): Item {
  const u = by.get(r.userId);
  const gone = !!r.hiddenAt && !showHidden;
  return { reply: quoteOf(r, q, by), editedAt: r.editedAt || null, pinned: !!r.pinnedAt && !r.hiddenAt, photo: r.image && !gone ? { url: photoUrl(r), until: r.imageUntil || null } : null, reactions: gone ? [] : x.reactions?.get(r.id) || [], cards: gone ? [] : x.cards?.get(r.id) || [], id: r.id, userId: r.userId, body: r.hiddenAt && !showHidden ? '' : r.body, createdAt: r.createdAt, hidden: !!r.hiddenAt, user: u ? { id: u.id, username: u.username, avatarUrl: u.avatarUrl ?? null } : { id: r.userId, username: '?', avatarUrl: null } };
}

async function reactionsOf(ids: number[]): Promise<Map<number, Reaction[]>> {
  const out = new Map<number, Reaction[]>();
  if (!ids.length) return out;
  const rows = await prisma.chatReaction.findMany({ where: { messageId: { in: ids } }, orderBy: { createdAt: 'asc' } });
  for (const r of rows) {
    const list = out.get(r.messageId) || [];
    let e = list.find((x) => x.e === r.emoji);
    if (!e) { e = { e: r.emoji, users: [] }; list.push(e); }
    e.users.push(r.userId);
    out.set(r.messageId, list);
  }
  return out;
}
const ENTRY_LINK = /\/submissions\/(\d{1,9})(?!\d)/g;
async function cardsOf(rows: Row[]): Promise<Map<number, Card[]>> {
  const want = new Map<number, number[]>();
  for (const r of rows) {
    if (r.hiddenAt) continue;
    const ids = [...new Set([...r.body.matchAll(ENTRY_LINK)].map((m) => Number(m[1])))].slice(0, 2);
    if (ids.length) want.set(r.id, ids);
  }
  const out = new Map<number, Card[]>();
  const all = [...new Set([...want.values()].flat())];
  if (!all.length) return out;
  const subs = await prisma.submission.findMany({ where: { id: { in: all } }, select: { id: true, title: true, wordCount: true, status: true, contest: { select: { id: true, title: true, path: true, visibility: true, status: true, resultsPublishedAt: true, settings: true } } } });
  const byId = new Map<number, Card>();
  for (const s of subs as Loose[]) {
    const c = s.contest;
    if (!c || !['public', 'unlisted'].includes(c.visibility) || c.status === 'draft') continue;
    const secret = ec.hiddenMode(c.settings) && !c.resultsPublishedAt;
    byId.set(s.id, { id: s.id, title: s.title, event: c.title, words: s.wordCount ?? null, status: secret ? null : s.status, href: `${c.path || `/contest/${c.id}`}/submissions/${s.id}` });
  }
  for (const [mid, ids] of want) {
    const cards = ids.map((i) => byId.get(i)).filter((x): x is Card => !!x);
    if (cards.length) out.set(mid, cards);
  }
  return out;
}
async function build(rows: Row[], moderator = false): Promise<Item[]> {
  const [q, reactions, cards] = await Promise.all([quotes(rows), reactionsOf(rows.map((r) => r.id)), cardsOf(rows)]);
  const by = await people([...rows.map((r) => r.userId), ...[...q.values()].map((r) => r.userId)]);
  return rows.map((r) => item(r, by, moderator, q, { reactions, cards }));
}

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
  return { items: await build(ordered, moderator), more };
}

export function mentionName(n: string): string {
  let s = String(n);
  for (;;) {
    if (/\.$/.test(s)) s = s.slice(0, -1);
    else if (/\)$/.test(s) && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
    else break;
  }
  return s;
}

export const REVIEWERS = 'reviewers';
export function addressOf(r: { room: string; path: string; person?: { username: string } }): string {
  if (r.room === 'direct' && r.person) return '@' + r.person.username.replace(/ /g, '_');
  const p = r.path.replace(/^\/(series\/)?/, '');
  return r.room === 'jury' ? `${p}/${REVIEWERS}` : p;
}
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

export function chatHref(channel: string | null): string {
  return channel && parseChannel(channel) ? `/chat/${channel}` : '/chat';
}

const told = new Map<string, number>();
async function tell({ user, channel, body, contest, link: given, to = 0 }: { user: Loose; channel: string; body: string; contest: Loose | null; link: string; to?: number }) {
  const targets: number[] = to ? [to] : [];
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

async function eventOf(contestId: number) {
  const contest = await prisma.contest.findFirst({ where: { id: contestId, deletedAt: null }, include: { settings: true, wikis: true, series: true, editionOf: { include: { series: true } } } });
  if (!contest) return null;
  const { settings: raw, wikis, series, editionOf, ...rest } = contest as Loose;
  const settings = rounds.overlay(rest, raw || { contestId: rest.id, ...ec.defaultSettings(rest.type) });
  return { rest, settings, wikis: (wikis as Loose[]).filter((w) => w.status !== 'pending'), series, editionOf };
}
const namesHidden = (settings: Loose) => ec.hiddenMode(settings) || readParticipation(settings).rules.reviewerNames === 'no';

async function tellEntry({ user, channel, entryId, body }: { user: Loose; channel: string; entryId: number; body: string }) {
  const s = await prisma.submission.findUnique({ where: { id: entryId }, select: { id: true, title: true, contestId: true, participantId: true } });
  if (!s) return;
  const ev = await eventOf(s.contestId);
  if (!ev) return;
  const base = ev.rest.path || `/contest/${ev.rest.id}`;
  const text = body.replace(/\s+/g, ' ').trim().slice(0, 140);
  let targets: number[];
  let message: string;
  let link: string;
  if (user.id === s.participantId) {
    const [asg, rev, posted] = await Promise.all([
      prisma.reviewAssignment.findMany({ where: { submissionId: s.id }, select: { jurorId: true } }),
      prisma.review.findMany({ where: { submissionId: s.id }, select: { jurorId: true } }),
      prisma.chatMessage.findMany({ where: { channel, userId: { not: user.id } }, distinct: ['userId'], select: { userId: true }, take: 20 }),
    ]);
    const jurors = [...new Set([...asg, ...rev].map((r) => r.jurorId))];
    const staff = jurors.length ? (await prisma.contestMembership.findMany({ where: { contestId: s.contestId, userId: { in: jurors }, status: 'active', role: { in: STAFF_ROLES } }, select: { userId: true } })).map((m) => m.userId) : [];
    targets = [...new Set([...staff, ...posted.map((p) => p.userId)])];
    if (!targets.length) targets = (await prisma.contestMembership.findMany({ where: { contestId: s.contestId, role: 'organizer', status: 'active' }, select: { userId: true }, take: 20 })).map((m) => m.userId);
    const blind = ec.blindOn(ev.rest, ev.settings) && !ev.rest.resultsPublishedAt;
    message = blind ? 'A participant wrote about the entry “{title}”: {text}' : '{name} wrote about the entry “{title}”: {text}';
    link = `${base}/review?entry=${s.id}&talk=${s.id}`;
  } else {
    targets = [s.participantId];
    message = namesHidden(ev.settings) ? 'The event team wrote about your entry “{title}”: {text}' : '{name} wrote about your entry “{title}”: {text}';
    link = `${base}/submissions?${new URLSearchParams({ view: 'list', once: '1', mine: '1', q: s.title.slice(0, 100), talk: String(s.id) }).toString()}`;
  }
  const now = Date.now();
  const fresh = targets.filter((id) => id && id !== user.id && now - (told.get(`${id}:${channel}`) || 0) > 60000);
  if (!fresh.length) return;
  fresh.forEach((id) => told.set(`${id}:${channel}`, now));
  await notifications.notify(fresh, { kind: 'entry.discussion', message, params: { ...(message.includes('{name}') ? { name: user.username } : {}), title: s.title, text }, link, contestId: s.contestId });
}

export async function post({ user, channel, body, contest = null, link = '', replyTo = null, photo = null }: { user: Loose | null; channel: string | null; body: unknown; contest?: Loose | null; link?: string; replyTo?: unknown; photo?: string | null }): Promise<Item> {
  if (!user || user.status === 'blocked') throw new ChatError('You cannot write here.');
  const text = photo && !String(body || '').trim() ? '' : clean(body);
  const ch = parseChannel(channel);
  if (!ch || !channel) throw new ChatError('Unknown chat.');
  if (contest && (await prisma.eventBlock.count({ where: { contestId: contest.id, userId: user.id, liftedAt: null } }))) throw new ChatError('You cannot write here.');
  const blocked = text ? screen(text) : null;
  if (blocked) {
    await prisma.auditLog.create({ data: { actorId: user.id, contestId: contest ? contest.id : null, action: 'chat.blocked', entityType: 'ChatMessage', entityId: null, details: JSON.stringify({ channel, reason: blocked.reason }) } }).catch(() => null);
    throw new ChatError(blocked.message);
  }
  checkPace(user.id, text || `photo:${photo}`);
  const rid = Number(replyTo) || 0;
  const parent = rid > 0 ? ((await prisma.chatMessage.findUnique({ where: { id: rid } })) as Row | null) : null;
  const answers = parent && parent.channel === channel && !parent.hiddenAt ? parent : null;
  const msg = (await prisma.chatMessage.create({ data: { channel, userId: user.id, body: text, replyToId: answers ? answers.id : null, ...(photo ? { image: `tmp:${photo}`, imageUntil: new Date(Date.now() + PHOTO_DAYS * 864e5) } : {}) } })) as Row;
  const [full] = await build([msg]);
  await live.publish({ type: 'message', channel, item: full as unknown as Record<string, unknown> });
  if (ch.kind === 'entry') await tellEntry({ user, channel, entryId: ch.id, body: text || '📷' }).catch(() => null);
  else await tell({ user, channel, body: text || '📷', contest, link, to: answers ? answers.userId : 0 }).catch(() => null);
  return full;
}

export async function hide({ actor, id, channel, own }: { actor: Loose; id: number; channel: string; own: boolean }) {
  const m = await prisma.chatMessage.findFirst({ where: { id, channel } });
  if (!m) return null;
  if (own && m.userId !== actor.id) throw new ChatError("You don't have permission to do that.");
  await prisma.chatMessage.update({ where: { id }, data: { hiddenAt: new Date(), hiddenById: actor.id, ...(m.image && m.image.startsWith('tmp:') ? { image: 'gone', imageUntil: null, pinnedAt: null } : { pinnedAt: null }) } });
  if (m.image && m.image.startsWith('tmp:')) fs.promises.unlink(path.join(photoDir(), m.image.slice(4))).catch(() => null);
  await live.publish({ type: 'hide', channel, id });
  return m;
}

export async function markRead(userId: number, channel: string, lastId: number) {
  if (!userId || !lastId) return;
  unreadCache.delete(userId);
  await prisma.chatRead.upsert({ where: { userId_channel: { userId, channel } }, update: { lastId }, create: { userId, channel, lastId } }).catch(() => null);
  await live.publish({ type: 'read', channel, userId, lastId });
}

export async function readUpTo(channel: string, userId: number): Promise<number | null> {
  const p = parseChannel(channel);
  if (!p || p.kind !== 'direct') return null;
  const other = p.users.find((id) => id !== userId)!;
  const r = await prisma.chatRead.findUnique({ where: { userId_channel: { userId: other, channel } } });
  return r ? r.lastId : null;
}

// Messages are never deleted on their own: unsend, hide and delete only hide them.
export async function mayWrite(a: number, b: number): Promise<boolean> {
  if (!a || !b || a === b) return false;
  return (await prisma.user.count({ where: { id: { in: [a, b] }, status: 'active' } })) === 2;
}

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
  kind: 'direct' | 'event' | 'jury' | 'series' | 'edition' | 'entry';
  mask?: (userId: number) => string | null;
  read: boolean;
  write: boolean;
  moderate: boolean;
  contest: Loose | null;
  link: string;
  title: string;
  sub?: string;
  href?: string;
  avatarUrl?: string | null;
  peer?: Person;
  mute?: Mute;
}
export type AccessResult = Access | { status: 403 | 404 };

export const MOD_TIMES: Record<string, number> = { '15m': 15 * 60000, '1h': 3600000, '24h': 864e5, '7d': 7 * 864e5 };
const MOD_ACTIONS = ['chat.warn', 'chat.timeout', 'chat.ban', 'chat.unban'];
export type Mute = { action: 'timeout' | 'ban'; until: string | null; reason: string; scope: 'room' | 'event' };
type ModRow = { id: number; actorId: number | null; contestId: number | null; action: string; entityId: string | null; details: string | null; createdAt: Date };
const modDetails = (r: ModRow): Loose => { try { return JSON.parse(r.details || '{}') || {}; } catch { return {}; } };
function muteFrom(rows: ModRow[], channel: string, contestId: number | null): Mute | null {
  let room: ModRow | null = null;
  let ev: ModRow | null = null;
  for (const r of rows) {
    if (r.action === 'chat.warn') continue;
    const d = modDetails(r);
    if (d.scope === 'event') { if (!ev && contestId && r.contestId === contestId) ev = r; } else if (!room && d.channel === channel) room = r;
  }
  const live = (r: ModRow | null): Mute | null => {
    if (!r || r.action === 'chat.unban') return null;
    const d = modDetails(r);
    if (r.action === 'chat.timeout' && (!d.until || Date.parse(d.until) <= Date.now())) return null;
    return { action: r.action === 'chat.ban' ? 'ban' : 'timeout', until: r.action === 'chat.ban' ? null : d.until, reason: String(d.reason || ''), scope: d.scope === 'event' ? 'event' : 'room' };
  };
  const a = live(room);
  const b = live(ev);
  if (!a || !b) return a || b;
  if (a.action === 'ban') return a;
  if (b.action === 'ban') return b;
  return Date.parse(a.until || '') > Date.parse(b.until || '') ? a : b;
}
const modRowsOf = (userIds: number[], take = 300) => prisma.auditLog.findMany({ where: { entityType: 'ChatUser', entityId: { in: userIds.map(String) }, action: { in: MOD_ACTIONS } }, orderBy: { id: 'desc' }, take }) as Promise<ModRow[]>;
export async function muteOf(userId: number, channel: string, contestId: number | null): Promise<Mute | null> {
  return muteFrom(await modRowsOf([userId], 200), channel, contestId);
}

export async function access(subject: Subject, channel: string, F: Features): Promise<AccessResult> {
  const r = await accessBase(subject, channel, F);
  if (denied(r) || r.kind === 'direct' || !subject.user) return r;
  const mute = await muteOf(subject.user.id, channel, r.contest ? Number(r.contest.id) : null);
  return mute ? { ...r, write: false, mute } : r;
}

export async function teamOf(a: Access): Promise<number[]> {
  if (!a.moderate || !a.contest) return [];
  const rows = await prisma.contestMembership.findMany({ where: { contestId: Number(a.contest.id), status: 'active', role: { in: STAFF_ROLES } }, select: { userId: true } });
  return [...new Set(rows.map((r) => r.userId))];
}
export async function moderate(actor: Loose, a: Access, { userId, action, duration, scope, reason }: Loose): Promise<Mute | null> {
  if (!a.moderate || a.kind === 'direct') throw new ChatError("You don't have permission to do that.");
  const target = Number(userId);
  if (!target || target === actor.id) throw new ChatError('Choose someone else.');
  const who = await prisma.user.findUnique({ where: { id: target }, select: { id: true, username: true } });
  if (!who) throw new ChatError('Unknown person.');
  const act = ['warn', 'timeout', 'ban', 'unban'].includes(action) ? String(action) : '';
  if (!act) throw new ChatError('Unknown action.');
  if (act !== 'unban' && (await teamOf(a)).includes(target)) throw new ChatError('Organisers and reviewers of the event are moderators already.');
  const why = String(reason || '').trim().slice(0, 500);
  if (act !== 'unban' && why.length < 3) throw new ChatError('Give a reason.');
  const contestId = a.contest ? Number(a.contest.id) : null;
  const sc = scope === 'event' && contestId ? 'event' : 'room';
  const ms = MOD_TIMES[String(duration)];
  if (act === 'timeout' && !ms) throw new ChatError('Choose how long.');
  const until = act === 'timeout' ? new Date(Date.now() + ms).toISOString() : null;
  const scopes: string[] = act === 'unban' ? (contestId ? ['room', 'event'] : ['room']) : [sc];
  for (const s of scopes) {
    await prisma.auditLog.create({ data: { actorId: actor.id, contestId, action: `chat.${act}`, entityType: 'ChatUser', entityId: String(target), details: JSON.stringify({ channel: a.channel, scope: s, until, reason: why, duration: act === 'timeout' ? duration : null, title: a.title, user: who.username }) } });
  }
  const msg: Record<string, string> = {
    warn: 'A moderator warned you in the chat of {room}: {reason}',
    timeout: 'You cannot write in the chat of {room} for {time}. Reason: {reason}',
    ban: 'You can no longer write in the chat of {room}. Reason: {reason}',
    unban: 'You can write again in the chat of {room}.',
  };
  await notifications.notify(target, { kind: 'chat.moderated', message: msg[act], params: { room: a.title, reason: why, time: String(duration || '') }, link: chatHref(a.channel), contestId }).catch(() => null);
  await live.publish({ type: 'change', channel: a.channel, kind: 'mod', data: { userId: target } }).catch(() => null);
  return muteOf(target, a.channel, contestId);
}

export async function moderationLog(a: Access) {
  const contestId = a.contest ? Number(a.contest.id) : null;
  const rows = (await prisma.auditLog.findMany({
    where: { entityType: 'ChatUser', action: { in: MOD_ACTIONS }, OR: [{ details: { contains: `"channel":${JSON.stringify(a.channel)}` } }, ...(contestId ? [{ contestId, details: { contains: '"scope":"event"' } }] : [])] },
    orderBy: { id: 'desc' }, take: 150,
  })) as ModRow[];
  const ids = [...new Set(rows.flatMap((r) => [Number(r.entityId), r.actorId || 0]).filter(Boolean))];
  const by = await people(ids);
  const targets = [...new Set(rows.map((r) => Number(r.entityId)).filter(Boolean))];
  const all = targets.length ? await modRowsOf(targets, 2000) : [];
  const active = targets.map((id) => ({ user: by.get(id) || { id, username: '?', avatarUrl: null }, mute: muteFrom(all.filter((r) => Number(r.entityId) === id), a.channel, contestId) })).filter((x) => x.mute);
  return {
    active,
    items: rows.map((r) => { const d = modDetails(r); return { id: r.id, action: r.action.slice(5), at: r.createdAt, by: r.actorId ? by.get(r.actorId)?.username || '?' : '', user: by.get(Number(r.entityId)) || { id: Number(r.entityId), username: d.user || '?', avatarUrl: null }, scope: d.scope === 'event' ? 'event' : 'room', until: d.until || null, reason: String(d.reason || ''), room: d.channel === a.channel ? '' : String(d.title || '') }; }),
  };
}

async function accessBase(subject: Subject, channel: string, F: Features): Promise<AccessResult> {
  const ch = parseChannel(channel);
  const me = subject.user;
  if (!ch || !me) return { status: 404 };
  const su = isSuperuser(subject);
  if (ch.kind === 'entry') {
    const s = await prisma.submission.findUnique({ where: { id: ch.id }, select: { id: true, contestId: true, participantId: true, wiki: true, title: true } });
    if (!s) return { status: 404 };
    const ev = await eventOf(s.contestId);
    if (!ev) return { status: 404 };
    const { rest, settings } = ev;
    const scope = await permission.contestScope(subject, rest, { wikis: ev.wikis.map((w) => w.wiki) });
    if (!ec.isVisible(rest, scope)) return { status: 404 };
    if (ec.linkedFrom(ev.wikis)) return { status: 403 };
    const perms = scope.forWiki(s.wiki);
    const owner = s.participantId === me.id;
    const organiser = perms.has('manageEvent');
    const staff = organiser || perms.has('reviewEvent');
    if (!owner && !staff && !su) return { status: 403 };
    const blocked = (await prisma.eventBlock.count({ where: { contestId: rest.id, userId: me.id, liftedAt: null } })) > 0;
    let mask: Access['mask'];
    if (!owner && !organiser && ec.blindFor(perms, rest, settings)) mask = (id) => (id === s.participantId ? 'Participant' : null);
    else if (owner && !staff && namesHidden(settings)) mask = (id) => (id === me.id ? null : 'Event team');
    const path = rest.path || `/contest/${rest.id}`;
    return { channel, kind: 'entry', mask, read: true, write: !blocked && rest.status !== 'archived', moderate: su || organiser, contest: rest, link: '', title: s.title, sub: rest.title, href: path, avatarUrl: eventLogo({ ...rest, series: ev.series, editionOf: ev.editionOf }) };
  }
  if (ch.kind === 'direct') {
    if (!F.directMessages || !ch.users.includes(me.id)) return { status: 403 };
    const other = ch.users.find((id) => id !== me.id)!;
    const peer = (await prisma.user.findUnique({ where: { id: other }, select: { id: true, username: true, avatarUrl: true } })) || { id: other, username: '?', avatarUrl: null };
    return { channel, kind: 'direct', read: true, write: await mayWrite(me.id, peer.id), moderate: false, contest: null, link: chatHref(channel), title: peer.username, href: `/users/${encodeURIComponent(peer.username).replace(/%20/g, '_')}`, avatarUrl: peer.avatarUrl ?? null, peer: { id: peer.id, username: peer.username, avatarUrl: peer.avatarUrl ?? null } };
  }
  if (ch.kind === 'event' || ch.kind === 'jury') {
    const contest = await prisma.contest.findFirst({ where: { id: ch.id, deletedAt: null }, include: { settings: true, wikis: true, series: true, editionOf: { include: { series: true } } } });
    if (!contest) return { status: 404 };
    const { settings: raw, wikis, series, editionOf, ...rest } = contest as Loose;
    const settings = rounds.overlay(rest, raw || { contestId: rest.id, ...ec.defaultSettings(rest.type) });
    const participating = (wikis as Loose[]).filter((w) => w.status !== 'pending');
    const scope = await permission.contestScope(subject, rest, { settings, wikis: participating.map((w) => w.wiki) });
    if (!ec.isVisible(rest, scope)) return { status: 404 };
    if (rest.status === 'archived' || ec.linkedFrom(participating)) return { status: 403 };
    const p = scope.permissions;
    const staff = p.has('reviewAppeal') || p.has('manageAppeals') || p.has('manageEvent') || (scope.eventRoles || []).includes('jury');
    const member = (scope.eventRoles || []).length > 0 || staff || su;
    const x = extras(settings);
    const open = member && (ch.kind === 'event' ? !!F.chat && x.chat : !!F.juryChat && staff && x.juryChat);
    if (!open) return { status: 403 };
    const blocked = (await prisma.eventBlock.count({ where: { contestId: rest.id, userId: me.id, liftedAt: null } })) > 0;
    const path = rest.path || `/contest/${rest.id}`;
    return { channel, kind: ch.kind, read: true, write: !blocked, moderate: su || p.has('manageEvent'), contest: rest, link: '', title: rest.title, sub: ch.kind === 'jury' ? 'Reviewers and organizers' : undefined, href: path, avatarUrl: eventLogo({ ...rest, series, editionOf }) };
  }
  const row: Loose | null = ch.kind === 'series'
    ? await prisma.eventSeries.findFirst({ where: { id: ch.id, deletedAt: null }, select: { title: true, slug: true, status: true, visibility: true, logoUrl: true } })
    : await prisma.edition.findFirst({ where: { id: ch.id, deletedAt: null }, select: { title: true, slug: true, status: true, visibility: true, logoUrl: true, series: { select: { slug: true, logoUrl: true } } } });
  if (!F.levelChat) return { status: 403 };
  if (!su && !(await inLevel(me.id, ch.kind, ch.id))) return { status: 403 };
  if (!row) return { status: 404 };
  if (row.visibility === 'private' || ['draft', 'archived'].includes(row.status)) return { status: 403 };
  const path = ch.kind === 'series' ? `/${row.slug}` : `/series/${row.series.slug}/${row.slug}`;
  return { channel, kind: ch.kind, read: true, write: true, moderate: su, contest: null, link: chatHref(channel), title: row.title, href: path, avatarUrl: row.logoUrl || row.series?.logoUrl || null };
}
export const denied = (a: AccessResult): a is { status: 403 | 404 } => 'status' in a;

export function shownReactions(a: Access, list: Reaction[]): Reaction[] {
  const mask = a.mask;
  return mask ? list.map((x) => ({ e: x.e, users: x.users.map((u) => (mask(u) ? 0 : u)) })) : list;
}
export function shown(a: Access, it: Item): Item {
  const mask = a.mask;
  if (!mask) return it;
  const m = mask(it.userId);
  const r = it.reply && it.reply.userId ? mask(it.reply.userId) : null;
  return {
    ...it,
    ...(m ? { userId: 0, user: { id: 0, username: '', avatarUrl: null, masked: m } } : {}),
    reply: it.reply && r ? { ...it.reply, userId: 0, username: '', masked: r } : it.reply,
    reactions: shownReactions(a, it.reactions || []),
  };
}
export const shownAll = (a: Access, items: Item[]): Item[] => (a.mask ? items.map((it) => shown(a, it)) : items);

export async function send(user: Loose, a: Access, body: unknown, replyTo: unknown = null, photo: string | null = null): Promise<Item> {
  if (a.mute) throw new ChatError('A moderator has stopped you from writing here.');
  if (a.kind === 'direct' && !a.write) return post({ user, channel: null, body });
  return post({ user, channel: a.channel, body, contest: a.contest, link: a.link, replyTo, photo });
}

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
  const noEnd = (eds as Loose[]).filter((e) => !e.endDate).map((e) => e.id);
  const lastEnd = noEnd.length ? await prisma.contest.groupBy({ by: ['editionId'], where: { editionId: { in: noEnd }, deletedAt: null }, _max: { endDate: true } }) : [];
  for (const l of lastEnd) { const e = (eds as Loose[]).find((x) => x.id === l.editionId); if (e) e.endDate = l._max.endDate; }
  for (const e of eds as Loose[]) rooms.set(`x${e.id}`, { channel: `x${e.id}`, title: e.title, path: `/series/${e.series.slug}/${e.slug}`, room: 'edition', group: `x${e.id}`, logo: e.logoUrl || e.series.logoUrl || null, old: isOld(e.endDate) });
  for (const r of rooms.values()) {
    if (!['event', 'jury'].includes(r.room) || !r.editionId || !rooms.has(`x${r.editionId}`)) continue;
    r.group = `x${r.editionId}`;
    r.topic = (r.path.match(/\/([a-z][a-z0-9-]{1,15})$/) || [])[1] || r.title;
  }
  const dms = !F.directMessages ? [] : await prisma.$queryRawUnsafe<{ channel: string }[]>('SELECT DISTINCT channel FROM ChatMessage WHERE channel LIKE ? OR channel LIKE ? LIMIT 100', `d${userId}.%`, `d%.${userId}`);
  const pairs = dms.map((r) => [r.channel, parseChannel(r.channel)] as const).filter((x): x is readonly [string, { kind: 'direct'; users: [number, number] }] => !!x[1] && x[1].kind === 'direct' && x[1].users.includes(userId));
  if (pairs.length) {
    const others = await prisma.user.findMany({ where: { id: { in: pairs.map(([, p]) => p.users.find((id) => id !== userId)!) } }, select: { id: true, username: true, avatarUrl: true } });
    for (const [c, p] of pairs) {
      const o = others.find((u) => u.id === p.users.find((id) => id !== userId));
      if (o) rooms.set(c, { channel: c, title: o.username, path: `/users/${encodeURIComponent(o.username).replace(/%20/g, '_')}`, room: 'direct', person: { id: o.id, username: o.username, avatarUrl: o.avatarUrl ?? null } });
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
  addr: string;
}

async function unreadCounts(userId: number, channels: string[]): Promise<Map<string, number>> {
  if (!channels.length) return new Map();
  const rows = await prisma.$queryRaw<{ channel: string; n: bigint }[]>`
    SELECT m.channel, COUNT(*) AS n FROM ChatMessage m LEFT JOIN ChatRead r ON r.userId = ${userId} AND r.channel = m.channel
    WHERE m.channel IN (${Prisma.join(channels)}) AND m.id > COALESCE(r.lastId, 0) AND m.userId <> ${userId} AND m.hiddenAt IS NULL
    GROUP BY m.channel`;
  return new Map(rows.map((r) => [r.channel, Number(r.n)]));
}

export async function rooms(userId: number, F: Features): Promise<RoomView[]> {
  const list = await myRooms(userId, F);
  if (F.directMessages) {
    const pin = await prisma.user.findFirst({ where: { username: PINNED, status: 'active' }, select: { id: true, username: true, avatarUrl: true } });
    if (pin && pin.id !== userId) {
      const channel = directChannel(pin.id, userId);
      const had = list.find((r) => r.channel === channel);
      if (had) had.pinned = true;
      else list.push({ channel, room: 'direct', title: pin.username, path: `/users/${encodeURIComponent(pin.username).replace(/%20/g, '_')}`, person: { id: pin.id, username: pin.username, avatarUrl: pin.avatarUrl ?? null }, pinned: true });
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

export async function entryCounts(subject: Subject, ids: unknown[], F: Features): Promise<Record<number, { n: number; unread: number }>> {
  const me = subject.user?.id as number | undefined;
  const list = [...new Set(ids.map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, 100);
  if (!me || !list.length) return {};
  const ok = (await prisma.submission.findMany({ where: { id: { in: list }, participantId: me }, select: { id: true } })).map((s) => s.id);
  for (const id of list.filter((i) => !ok.includes(i)).slice(0, 5)) if (!denied(await access(subject, entryChannel(id), F))) ok.push(id);
  if (!ok.length) return {};
  const chans = ok.map(entryChannel);
  const [totals, unread] = await Promise.all([
    prisma.chatMessage.groupBy({ by: ['channel'], where: { channel: { in: chans }, hiddenAt: null }, _count: { _all: true } }),
    unreadCounts(me, chans),
  ]);
  const n = new Map(totals.map((x) => [x.channel, x._count._all]));
  return Object.fromEntries(ok.map((id) => [id, { n: n.get(entryChannel(id)) || 0, unread: unread.get(entryChannel(id)) || 0 }]));
}

const unreadCache = new Map<number, { at: number; n: number }>();
export async function unreadRooms(userId: number, F: Features): Promise<number> {
  const hit = unreadCache.get(userId);
  if (hit && Date.now() - hit.at < 60000) return hit.n;
  const list = (await myRooms(userId, F)).filter((r) => !r.old);
  const n = [...(await unreadCounts(userId, list.map((r) => r.channel))).values()].reduce((sum, x) => sum + Math.max(0, x), 0);
  unreadCache.set(userId, { at: Date.now(), n });
  return n;
}

export async function findPeople(userId: number, q: unknown) {
  const term = String(q || '').replace(/^(User|ব্যবহারকারী):/i, '').replace(/_/g, ' ').trim().slice(0, 85);
  if (!term) return [];
  return prisma.user.findMany({ where: { username: { startsWith: term }, status: 'active', NOT: { id: userId } }, select: { id: true, username: true, avatarUrl: true }, orderBy: { lastLoginAt: 'desc' }, take: 8 });
}

const ROLE_ORDER = ['organizer', 'jury', 'participant'];
export async function info(a: Access) {
  const ch = parseChannel(a.channel)!;
  let members: (Person & { role?: string })[] = [];
  let total = 0;
  const CAP = 100;
  if (ch.kind === 'entry') {
    const messages = await prisma.chatMessage.count({ where: { channel: a.channel, hiddenAt: null } });
    return { channel: a.channel, kind: a.kind, title: a.title, ...(a.sub ? { sub: a.sub } : {}), ...(a.href ? { href: a.href } : {}), avatarUrl: a.avatarUrl ?? null, members, counts: { messages, members: 0 } };
  }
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

const openStreams = new Map<number, number>();
export const MAX_STREAMS = 12;
export type StreamWrite = (event: string, data: unknown, id?: number) => void;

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
  const watched = new Set<string>();
  const entries = new Map<string, { a: Access | null; at: number }>();
  const entryAccess = async (channel: string): Promise<Access | null> => {
    if (!watched.has(channel)) return null;
    const hit = entries.get(channel);
    if (hit && Date.now() - hit.at < 2 * 60000) return hit.a;
    const r = await access(subject, channel, F).catch(() => ({ status: 403 as const }));
    const a = denied(r) ? null : r;
    entries.set(channel, { a, at: Date.now() });
    return a;
  };
  const sees = async (channel: string): Promise<boolean> => {
    if (Date.now() - loadedAt > 2 * 60000) await refresh();
    const p = parseChannel(channel);
    if (!p) return false;
    if (p.kind === 'direct') return !!F.directMessages && p.users.includes(me);
    if (p.kind === 'entry') return !!(await entryAccess(channel));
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
  let queue: Promise<void> = Promise.resolve();
  const onEvent = (ev: live.LiveEvent) => {
    queue = queue.then(async () => {
      if (!open) return;
      if (ev.type === 'entries') { write('entries', { contestId: ev.contestId }); return; }
      if (ev.type === 'allow') {
        if (ev.userId !== me) return;
        if (parseChannel(ev.channel)?.kind === 'entry') { watched.add(ev.channel); entries.delete(ev.channel); } else allowed.add(ev.channel);
        return;
      }
      if (ev.type === 'presence') { if (ev.to.includes(me)) write('presence', { userId: ev.userId, online: ev.online, lastSeen: ev.lastSeen }); return; }
      if (ev.type === 'read') {
        const p = parseChannel(ev.channel);
        if (ev.userId === me || (p && p.kind === 'direct' && p.users.includes(me))) write('read', { channel: ev.channel, userId: ev.userId, lastId: ev.lastId });
        return;
      }
      if (!(await sees(ev.channel))) return;
      if (!open) return;
      const ea = parseChannel(ev.channel)?.kind === 'entry' ? entries.get(ev.channel)?.a || null : null;
      if (ev.type === 'message') {
        const it = (ea ? shown(ea, ev.item as unknown as Item) : ev.item) as Loose;
        write('message', { channel: ev.channel, item: it }, Number(it.id));
        if (it.userId !== me) unreadCache.delete(me);
      } else if (ev.type === 'hide') write('hide', { channel: ev.channel, id: ev.id });
      else if (ev.type === 'change') {
        let data = ev.data as Loose;
        if (ea && ea.mask) {
          if (ev.kind === 'edit' && data.item) data = { ...data, item: shown(ea, data.item as Item) };
          else if (ev.kind === 'react') data = { ...data, reactions: shownReactions(ea, data.reactions || []) };
          else if (ev.kind === 'typing' && ea.mask(Number(data.userId))) data = { userId: 0, username: '', masked: ea.mask(Number(data.userId)) };
        }
        write(ev.kind, { channel: ev.channel, ...data });
      }
    }).catch(() => undefined);
  };
  const stop = live.listen(onEvent);
  if (since > 0) {
    const dms = F.directMessages ? await prisma.$queryRawUnsafe<{ channel: string }[]>('SELECT DISTINCT channel FROM ChatMessage WHERE id > ? AND (channel LIKE ? OR channel LIKE ?) LIMIT 100', since, `d${me}.%`, `d%.${me}`) : [];
    const chans = [...allowed, ...dms.map((d) => d.channel).filter((c) => { const p = parseChannel(c); return p && p.kind === 'direct' && p.users.includes(me); })];
    if (chans.length) {
      const rows = (await prisma.chatMessage.findMany({ where: { channel: { in: chans }, id: { gt: since }, hiddenAt: null }, orderBy: { id: 'asc' }, take: 100 })) as Row[];
      const items = await build(rows);
      items.forEach((it, i) => { if (open) write('message', { channel: rows[i].channel, item: it }, rows[i].id); });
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

async function own(a: Access, id: number): Promise<Row> {
  const m = (await prisma.chatMessage.findFirst({ where: { id, channel: a.channel, hiddenAt: null } })) as Row | null;
  if (!m) throw new ChatError('That message is gone.');
  return m;
}

export async function react(user: Loose, a: Access, id: number, emoji: unknown): Promise<Reaction[]> {
  const e = String(emoji || '');
  if (!EMOJIS.includes(e)) throw new ChatError('Could not do that.');
  await own(a, id);
  const key = { messageId_userId_emoji: { messageId: id, userId: user.id, emoji: e } };
  if (await prisma.chatReaction.findUnique({ where: key })) await prisma.chatReaction.delete({ where: key });
  else {
    if ((await prisma.chatReaction.count({ where: { messageId: id, userId: user.id } })) >= 3) throw new ChatError('At most three reactions on one message.');
    await prisma.chatReaction.create({ data: { messageId: id, userId: user.id, emoji: e } });
  }
  const reactions = (await reactionsOf([id])).get(id) || [];
  await live.publish({ type: 'change', channel: a.channel, kind: 'react', data: { id, reactions } });
  return reactions;
}

export async function edit(user: Loose, a: Access, id: number, body: unknown): Promise<Item> {
  const m = await own(a, id);
  if (m.userId !== user.id) throw new ChatError("You don't have permission to do that.");
  if (Date.now() - m.createdAt.getTime() > EDIT_MINUTES * 60000) throw new ChatError('A message can be edited only in its first 15 minutes.');
  const text = m.image && !String(body || '').trim() ? '' : clean(body);
  const blocked = text ? screen(text) : null;
  if (blocked) throw new ChatError(blocked.message);
  const row = (await prisma.chatMessage.update({ where: { id }, data: { body: text, editedAt: new Date() } })) as Row;
  const [it] = await build([row]);
  await live.publish({ type: 'change', channel: a.channel, kind: 'edit', data: { item: it } });
  return it;
}

export async function pin(user: Loose, a: Access, id: number, on: boolean): Promise<void> {
  if (!a.moderate && a.kind !== 'direct') throw new ChatError("You don't have permission to do that.");
  await own(a, id);
  if (on && (await prisma.chatMessage.count({ where: { channel: a.channel, pinnedAt: { not: null }, hiddenAt: null } })) >= 3) throw new ChatError('At most three pinned messages. Unpin one first.');
  await prisma.chatMessage.update({ where: { id }, data: on ? { pinnedAt: new Date(), pinnedById: user.id } : { pinnedAt: null, pinnedById: null } });
  await live.publish({ type: 'change', channel: a.channel, kind: 'pin', data: { id, on } });
}

export async function pinned(channel: string): Promise<Item[]> {
  const rows = (await prisma.chatMessage.findMany({ where: { channel, pinnedAt: { not: null }, hiddenAt: null }, orderBy: { pinnedAt: 'desc' }, take: 3 })) as Row[];
  return build(rows);
}

export async function search(channel: string, q: unknown): Promise<Item[]> {
  const term = String(q || '').trim().slice(0, 100);
  if (term.length < 2) return [];
  const rows = (await prisma.chatMessage.findMany({ where: { channel, hiddenAt: null, body: { contains: term } }, orderBy: { id: 'desc' }, take: 30 })) as Row[];
  return build(rows);
}

const typed = new Map<string, number>();
export async function typing(user: Loose, a: Access): Promise<void> {
  const k = `${user.id}:${a.channel}`;
  if (Date.now() - (typed.get(k) || 0) < 2500) return;
  typed.set(k, Date.now());
  if (typed.size > 5000) typed.clear();
  await live.publish({ type: 'change', channel: a.channel, kind: 'typing', data: { userId: user.id, username: user.username } });
}

const MAGIC: [string, number[]][] = [['jpg', [0xff, 0xd8, 0xff]], ['png', [0x89, 0x50, 0x4e, 0x47]], ['webp', [0x52, 0x49, 0x46, 0x46]]];
export async function sendPhoto(user: Loose, a: Access, data: unknown, body: unknown, replyTo: unknown = null): Promise<Item> {
  const m = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(String(data || ''));
  if (!m) throw new ChatError('Choose a photo (JPG, PNG or WebP).');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > PHOTO_MAX) throw new ChatError('The photo is too large.');
  const kind = MAGIC.find(([, sig]) => sig.every((b, i) => buf[i] === b));
  if (!kind || (kind[0] === 'webp' && buf.toString('ascii', 8, 12) !== 'WEBP')) throw new ChatError('Choose a photo (JPG, PNG or WebP).');
  const since = new Date(Date.now() - 864e5);
  if ((await prisma.chatMessage.count({ where: { userId: user.id, createdAt: { gt: since }, image: { not: null } } })) >= PHOTO_DAILY) throw new ChatError('At most 10 photos a day.');
  const dir = photoDir();
  await fs.promises.mkdir(dir, { recursive: true });
  const name = `${crypto.randomBytes(16).toString('hex')}.${kind[0]}`;
  await fs.promises.writeFile(path.join(dir, name), buf, { mode: 0o600 });
  try {
    return await send(user, a, body, replyTo, name);
  } catch (err) {
    await fs.promises.unlink(path.join(dir, name)).catch(() => null);
    throw err;
  }
}

export async function photoFile(a: Access, id: number): Promise<{ file: string; type: string } | null> {
  const m = (await prisma.chatMessage.findFirst({ where: { id, channel: a.channel, hiddenAt: null } })) as Row | null;
  if (!m || !photoUrl(m)) return null;
  const name = m.image!.slice(4);
  if (!/^[a-f0-9]{32}\.(jpg|png|webp)$/.test(name)) return null;
  const ext = name.split('.')[1];
  return { file: path.join(photoDir(), name), type: ext === 'jpg' ? 'image/jpeg' : `image/${ext}` };
}

export async function sweepPhotos(): Promise<number> {
  const old = (await prisma.chatMessage.findMany({ where: { imageUntil: { lt: new Date() } }, select: { id: true, image: true }, take: 500 })) as { id: number; image: string | null }[];
  for (const m of old) if (m.image && m.image.startsWith('tmp:')) await fs.promises.unlink(path.join(photoDir(), m.image.slice(4))).catch(() => null);
  if (old.length) await prisma.chatMessage.updateMany({ where: { id: { in: old.map((m) => m.id) } }, data: { image: 'gone', imageUntil: null } });
  const dir = photoDir();
  const files = await fs.promises.readdir(dir).catch(() => [] as string[]);
  const limit = Date.now() - (PHOTO_DAYS + 1) * 864e5;
  for (const f of files) {
    const st = await fs.promises.stat(path.join(dir, f)).catch(() => null);
    if (st && st.mtimeMs < limit) await fs.promises.unlink(path.join(dir, f)).catch(() => null);
  }
  return old.length;
}
