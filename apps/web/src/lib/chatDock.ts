import { reactive, watch, shallowRef } from 'vue';
import { chat, roomRead } from './chat';

export interface DockItem { channel: string; title: string; avatarUrl?: string | null; kind?: string; addr?: string }

const KEY = 'z-dock';
const saved = ((): { windows: DockItem[]; bubbles: DockItem[] } => {
  try { const o = JSON.parse(sessionStorage.getItem(KEY) || '{}'); return { windows: Array.isArray(o.windows) ? o.windows : [], bubbles: Array.isArray(o.bubbles) ? o.bubbles : [] }; } catch { return { windows: [], bubbles: [] }; }
})();

const small = (): boolean => window.matchMedia('(max-width: 767.98px)').matches;

export const levelHere = shallowRef<DockItem | null>(null);

export const dock = reactive({
  windows: (small() ? [] : saved.windows) as DockItem[],
  bubbles: (small() ? [...saved.windows, ...saved.bubbles.filter((b) => !saved.windows.some((w) => w.channel === b.channel))] : saved.bubbles) as DockItem[],
  room: 3,
  listOpen: false,
});
watch(() => dock.windows.map((w) => w.channel), (list) => { chat.shown = list; }, { immediate: true });
watch(() => [dock.windows, dock.bubbles], () => {
  try { sessionStorage.setItem(KEY, JSON.stringify({ windows: dock.windows, bubbles: dock.bubbles })); } catch {}
}, { deep: true });

export const phoneDock = small;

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
export function minimize(channel: string): void {
  const w = dock.windows.find((x) => x.channel === channel);
  dock.windows = dock.windows.filter((x) => x.channel !== channel);
  if (w && !dock.bubbles.some((b) => b.channel === channel)) dock.bubbles = [w, ...dock.bubbles];
}
export function tuckAll(): void {
  if (!small()) return;
  for (const w of [...dock.windows].reverse()) minimize(w.channel);
}
export function closeChat(channel: string): void {
  dock.windows = dock.windows.filter((x) => x.channel !== channel);
  dock.bubbles = dock.bubbles.filter((x) => x.channel !== channel);
}
export function bubbleUp(item: DockItem): void {
  if (dock.windows.some((w) => w.channel === item.channel)) return;
  dock.bubbles = [{ ...dock.bubbles.find((b) => b.channel === item.channel), ...item }, ...dock.bubbles.filter((b) => b.channel !== item.channel)].slice(0, 8);
}

export const shownInDock = (channel: string): boolean => dock.windows.some((w) => w.channel === channel) && document.visibilityState === 'visible';

export function itemOf(channel: string, fallback: Partial<DockItem> = {}): DockItem {
  const r = chat.rooms.find((x) => x.channel === channel);
  return { channel, title: r?.title || fallback.title || chat.infos[channel]?.title || '…', avatarUrl: r?.avatarUrl || r?.peer?.avatarUrl || fallback.avatarUrl || null, kind: r ? (r.peer ? 'direct' : r.kind) : fallback.kind, addr: r?.addr || fallback.addr };
}
