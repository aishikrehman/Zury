// The chat windows at the foot of the screen (as on the web's big chat sites): conversations open as small
// windows side by side, each can be made small (a round bubble at the edge) or closed; a new message in a
// conversation not open brings its bubble (with a count) and a soft sound. Kept for this tab
// (sessionStorage), so the windows stay while moving between pages. Phones: no windows, the chat page instead.
import { reactive, watch } from 'vue';
import { chat, roomRead } from './chat';

export interface DockItem { channel: string; title: string; avatarUrl?: string | null; kind?: string; addr?: string }

const KEY = 'z-dock';
const saved = ((): { windows: DockItem[]; bubbles: DockItem[] } => {
  try { const o = JSON.parse(sessionStorage.getItem(KEY) || '{}'); return { windows: Array.isArray(o.windows) ? o.windows : [], bubbles: Array.isArray(o.bubbles) ? o.bubbles : [] }; } catch { return { windows: [], bubbles: [] }; }
})();

export const dock = reactive({
  /** Open windows, oldest first (the newest is nearest the edge). */
  windows: saved.windows as DockItem[],
  /** Made-small conversations: bubbles at the edge. */
  bubbles: saved.bubbles as DockItem[],
  /** How many windows fit side by side (set by the dock from the screen's width). */
  room: 3,
  /** The list (the top bar's chat menu) is open. */
  listOpen: false,
});
watch(() => dock.windows.map((w) => w.channel), (list) => { chat.shown = list; }, { immediate: true });
watch(() => [dock.windows, dock.bubbles], () => {
  try { sessionStorage.setItem(KEY, JSON.stringify({ windows: dock.windows, bubbles: dock.bubbles })); } catch { /* full: fine */ }
}, { deep: true });

const isPhone = (): boolean => window.matchMedia('(max-width: 767.98px)').matches;
export const phoneDock = isPhone;

/** A conversation's window: opened (or brought back from a bubble); the oldest goes to a bubble when full. */
export function openWindow(item: DockItem): void {
  dock.bubbles = dock.bubbles.filter((b) => b.channel !== item.channel);
  const had = dock.windows.find((w) => w.channel === item.channel);
  dock.windows = [...dock.windows.filter((w) => w.channel !== item.channel), { ...had, ...item }];
  while (dock.windows.length > dock.room) {
    const [first, ...rest] = dock.windows;
    dock.windows = rest;
    if (!dock.bubbles.some((b) => b.channel === first.channel)) dock.bubbles = [first, ...dock.bubbles];
  }
  roomRead(item.channel);
}
/** Made small: the window becomes a bubble. */
export function minimize(channel: string): void {
  const w = dock.windows.find((x) => x.channel === channel);
  dock.windows = dock.windows.filter((x) => x.channel !== channel);
  if (w && !dock.bubbles.some((b) => b.channel === channel)) dock.bubbles = [w, ...dock.bubbles];
}
/** Closed: neither window nor bubble. */
export function closeChat(channel: string): void {
  dock.windows = dock.windows.filter((x) => x.channel !== channel);
  dock.bubbles = dock.bubbles.filter((x) => x.channel !== channel);
}
/** A conversation with news: its bubble comes forward (unless its window is open). */
export function bubbleUp(item: DockItem): void {
  if (dock.windows.some((w) => w.channel === item.channel)) return;
  dock.bubbles = [{ ...dock.bubbles.find((b) => b.channel === item.channel), ...item }, ...dock.bubbles.filter((b) => b.channel !== item.channel)].slice(0, 8);
}

/** Is this conversation on screen in a window (its news is read)? */
export const shownInDock = (channel: string): boolean => dock.windows.some((w) => w.channel === channel) && document.visibilityState === 'visible';

/** The room's details from the list, for a window's head. */
export function itemOf(channel: string, fallback: Partial<DockItem> = {}): DockItem {
  const r = chat.rooms.find((x) => x.channel === channel);
  return { channel, title: r?.title || fallback.title || chat.infos[channel]?.title || '…', avatarUrl: r?.avatarUrl || r?.peer?.avatarUrl || fallback.avatarUrl || null, kind: r ? (r.peer ? 'direct' : r.kind) : fallback.kind, addr: r?.addr || fallback.addr };
}
