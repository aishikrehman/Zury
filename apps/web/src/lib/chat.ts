// The chat page's shared state: the viewer's conversations (kept between views, patched by live news rather
// than fetched again), and the words for times and presence.
import { reactive } from 'vue';
import { api } from './api';
import { shell, text } from './shell';
import type { Presence } from './presence';

export interface Person { id: number; username: string; avatarUrl?: string | null }
export interface Last { id: number; body: string; at: string; userId: number; username: string }
export interface Room {
  channel: string; kind: string; title: string; sub?: string; href?: string; avatarUrl?: string | null;
  peer?: Person; last?: Last | null; unread: number;
  // Kept at the top of everyone's list (the site's own contact).
  pinned?: boolean;
  // Its address by name (@User_name, an event's path; the server's addressOf).
  addr?: string;
  /** An ended event's room: its news does not count in the header. */
  old?: boolean;
}
export interface Message { id: number; userId: number; body: string; createdAt: string; hidden?: boolean; user?: Person | null; pending?: boolean }
export interface Info { channel: string; kind: string; title: string; sub?: string; href?: string; avatarUrl?: string | null; members: (Person & { role?: string })[]; counts?: Record<string, number> }

export const chat = reactive({
  rooms: [] as Room[],
  me: 0,
  can: { directMessages: false } as Record<string, boolean>,
  loaded: false,
  failed: false,
  /** The conversation on screen: its news does not count as unread. */
  open: '' as string,
  /** Conversations open in the chat windows at the foot of the screen (lib/chatDock.ts): their news is read too. */
  shown: [] as string[],
  /** Titles and the like learnt from a conversation's details, for one not in the list yet. */
  infos: {} as Record<string, Info>,
});

export const isDirect = (channel: string): boolean => /^d\d+\.\d+$/.test(channel);
/** A conversation's page: by its name where known, else by its channel id. */
export const chatPath = (r: { addr?: string; channel: string }): string => `/chat/${r.addr || r.channel}`;
/** A conversation with a person, by their name. */
export const personChat = (username: string): string => `/chat/@${username.replace(/ /g, '_')}`;
export const directWith = (a: number, b: number): string => `d${Math.min(a, b)}.${Math.max(a, b)}`;

let roomsReq: Promise<void> | null = null;
/** The list, once at a time (a second call while one runs waits for it). */
export function loadRooms(): Promise<void> {
  if (roomsReq) return roomsReq;
  roomsReq = (async () => {
    try {
      const d = await api<{ rooms: Room[]; me: number | Person; can?: Record<string, boolean> }>('/api/chat/rooms');
      chat.rooms = (d.rooms || []).map((r) => ({ ...r, unread: r.channel === chat.open ? 0 : r.unread || 0 }));
      chat.me = (typeof d.me === 'object' ? d.me?.id : d.me) || shell.user?.id || 0; // the API sends the viewer (id, name, picture)
      chat.can = d.can || {};
      chat.loaded = true;
      chat.failed = false;
      sortRooms();
      syncUnread();
    } catch {
      chat.failed = !chat.loaded;
    } finally {
      roomsReq = null;
    }
  })();
  return roomsReq;
}

const lastAt = (r: Room): number => (r.last ? Date.parse(r.last.at) || 0 : 0);
export function sortRooms(): void {
  chat.rooms.sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || lastAt(b) - lastAt(a));
}

/** The top bar's chat badge follows the list: messages not seen yet. */
export function syncUnread(): void {
  shell.unreadRooms = chat.rooms.reduce((sum, r) => sum + (r.old ? 0 : r.unread || 0), 0);
}

let unknownTimer: ReturnType<typeof setTimeout> | undefined;
/** A new message (from the stream or sent here): the room's last line, its place, its unread count. */
export function roomGotMessage(channel: string, item: Message): void {
  const room = chat.rooms.find((r) => r.channel === channel);
  if (!room) {
    // A conversation the list does not have yet (someone wrote first): the list once, a moment later.
    clearTimeout(unknownTimer);
    unknownTimer = setTimeout(() => { loadRooms(); }, 400);
    return;
  }
  if (room.last && room.last.id >= item.id) return;
  room.last = { id: item.id, body: item.body, at: item.createdAt, userId: item.userId, username: item.user?.username || '' };
  if (item.userId !== chat.me && channel !== chat.open && !(chat.shown.includes(channel) && document.visibilityState === 'visible')) room.unread = (room.unread || 0) + 1;
  sortRooms();
  syncUnread();
}

export function roomRead(channel: string): void {
  const room = chat.rooms.find((r) => r.channel === channel);
  if (room && room.unread) { room.unread = 0; syncUnread(); }
}

// ---------------------------------------------------------------------------------------------------------
// Times, in the page's language and the viewer's own clock.
const locale = (): string => text.value.lang.locale;
const dayKey = (d: Date): string => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const daysAgo = (d: Date): number => {
  const a = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const now = new Date();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((b - a) / 86_400_000);
};
const fmt = (d: Date, o: Intl.DateTimeFormatOptions): string => {
  try { return new Intl.DateTimeFormat(locale(), o).format(d); } catch { return d.toISOString().slice(0, 16).replace('T', ' '); }
};

export const timeOf = (iso: string): string => fmt(new Date(iso), { hour: 'numeric', minute: '2-digit' });
export const sameDay = (a: string, b: string): boolean => dayKey(new Date(a)) === dayKey(new Date(b));

/** The list's time: the hour today, "Yesterday", the weekday this week, else the date. */
export function listTime(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago <= 0) return timeOf(iso);
  if (ago === 1) return text.value.t('Yesterday');
  if (ago < 7) return fmt(d, { weekday: 'short' });
  return fmt(d, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: '2-digit' }) });
}

/** A day separator: "Today", "Yesterday", or the date. */
export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago <= 0) return text.value.t('Today');
  if (ago === 1) return text.value.t('Yesterday');
  return fmt(d, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

/** "Active", or "Last active 14:05" / "yesterday 14:05" / a date. */
export function presenceLine(p: Presence | undefined): string {
  const t = text.value.t;
  if (!p) return '';
  if (p.online) return t('Active now');
  if (!p.lastSeen) return '';
  const d = new Date(p.lastSeen);
  const ago = daysAgo(d);
  const when = ago <= 0 ? timeOf(p.lastSeen) : ago === 1 ? t('yesterday {time}', { time: timeOf(p.lastSeen) }) : fmt(d, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
  return t('Last active {time}', { time: when });
}

/** The icon of a group room by its kind. */
export const kindIcon = (kind: string): string => ({ event: 'calendar-event', jury: 'gavel', series: 'stack-2', edition: 'calendar', global: 'world', direct: 'user' } as Record<string, string>)[kind] || 'messages';

/** A message's text in pieces, links apart (drawn as text and <a>, never as HTML). */
export function pieces(body: string): { text: string; href?: string }[] {
  const out: { text: string; href?: string }[] = [];
  const re = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;
  let at = 0;
  for (const m of body.matchAll(re)) {
    if (m.index! > at) out.push({ text: body.slice(at, m.index) });
    out.push({ text: m[0], href: m[0] });
    at = m.index! + m[0].length;
  }
  if (at < body.length) out.push({ text: body.slice(at) });
  return out;
}
