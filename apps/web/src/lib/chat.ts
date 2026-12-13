import { reactive } from 'vue';
import { api } from './api';
import { shell, text } from './shell';
import type { Presence } from './presence';

export interface Person { id: number; username: string; avatarUrl?: string | null; masked?: string }
export interface Last { id: number; body: string; at: string; userId: number; username: string }
export interface Room {
  channel: string; kind: string; title: string; sub?: string; href?: string; avatarUrl?: string | null;
  peer?: Person; last?: Last | null; unread: number;
  pinned?: boolean;
  addr?: string;
  old?: boolean;
}
export interface Quote { id: number; userId: number; username: string; body: string; hidden: boolean; masked?: string }
export interface Reaction { e: string; users: number[] }
export interface Card { id: number; title: string; event: string; words: number | null; status: string | null; href: string }
export interface Message { id: number; userId: number; body: string; createdAt: string; hidden?: boolean; user?: Person | null; pending?: boolean; reply?: Quote | null; editedAt?: string | null; pinned?: boolean; photo?: { url: string | null; until: string | null } | null; reactions?: Reaction[]; cards?: Card[]; localPhoto?: string }
export const EMOJIS = ['👍', '❤️', '😂', '😮', '🙏', '✅'];
const FILE_RE = /\[\[(?:File|Image|চিত্র|ফাইল):([^\]|\n]{1,200}?)(?:\|[^\]\n]*)?\]\]/gi;
export function commonsFiles(body: string): { name: string; src: string; href: string }[] {
  return [...new Set([...body.matchAll(FILE_RE)].map((m) => m[1].trim().replace(/ /g, '_')))].slice(0, 3).map((name) => ({ name: name.replace(/_/g, ' '), src: `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(name)}?width=480`, href: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(name)}` }));
}
export async function shrinkPhoto(file: File): Promise<string> {
  const img = await createImageBitmap(file);
  try {
    let side = 1000;
    for (let n = 0; n < 6; n++) {
      const k = Math.min(1, side / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * k)); c.height = Math.max(1, Math.round(img.height * k));
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      for (const q of [0.82, 0.7, 0.55]) {
        const data = c.toDataURL('image/webp', q);
        const out = data.startsWith('data:image/webp') ? data : c.toDataURL('image/jpeg', q);
        if (out.length * 0.75 < 400 * 1024) return out;
      }
      side = Math.round(side * 0.75);
    }
    throw new Error('too large');
  } finally { img.close(); }
}
export interface Info { channel: string; kind: string; title: string; sub?: string; href?: string; avatarUrl?: string | null; members: (Person & { role?: string })[]; counts?: Record<string, number> }

export const chat = reactive({
  rooms: [] as Room[],
  me: 0,
  can: { directMessages: false } as Record<string, boolean>,
  loaded: false,
  failed: false,
  open: '' as string,
  shown: [] as string[],
  infos: {} as Record<string, Info>,
});

export const isDirect = (channel: string): boolean => /^d\d+\.\d+$/.test(channel);
export const isEntryTalk = (channel: string): boolean => /^n\d+$/.test(channel);
export const chatPath = (r: { addr?: string; channel: string }): string => `/chat/${r.addr || r.channel}`;
export const personChat = (username: string): string => `/chat/@${username.replace(/ /g, '_')}`;
export const directWith = (a: number, b: number): string => `d${Math.min(a, b)}.${Math.max(a, b)}`;

let roomsReq: Promise<void> | null = null;
export function loadRooms(): Promise<void> {
  if (roomsReq) return roomsReq;
  roomsReq = (async () => {
    try {
      const d = await api<{ rooms: Room[]; me: number | Person; can?: Record<string, boolean> }>('/api/chat/rooms');
      chat.rooms = (d.rooms || []).map((r) => ({ ...r, unread: r.channel === chat.open ? 0 : r.unread || 0 }));
      chat.me = (typeof d.me === 'object' ? d.me?.id : d.me) || shell.user?.id || 0;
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

export function syncUnread(): void {
  shell.unreadRooms = chat.rooms.reduce((sum, r) => sum + (r.old ? 0 : r.unread || 0), 0);
}

let unknownTimer: ReturnType<typeof setTimeout> | undefined;
export function roomGotMessage(channel: string, item: Message): void {
  if (isEntryTalk(channel)) return;
  const room = chat.rooms.find((r) => r.channel === channel);
  if (!room) {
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

export function listTime(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago <= 0) return timeOf(iso);
  if (ago === 1) return text.value.t('Yesterday');
  if (ago < 7) return fmt(d, { weekday: 'short' });
  return fmt(d, { day: 'numeric', month: 'short', ...(d.getFullYear() !== new Date().getFullYear() && { year: '2-digit' }) });
}

export function dayLabel(iso: string): string {
  const d = new Date(iso);
  const ago = daysAgo(d);
  if (ago <= 0) return text.value.t('Today');
  if (ago === 1) return text.value.t('Yesterday');
  return fmt(d, { weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== new Date().getFullYear() && { year: 'numeric' }) });
}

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

export const kindIcon = (kind: string): string => ({ event: 'calendar-event', jury: 'gavel', series: 'stack-2', edition: 'calendar', global: 'world', direct: 'user' } as Record<string, string>)[kind] || 'messages';

