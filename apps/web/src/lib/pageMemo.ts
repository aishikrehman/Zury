/* eslint-disable @typescript-eslint/no-explicit-any */
export interface Memo { at: number; data: any; json: string; extra: Record<string, any[]>; open: string[]; y: number }
const store = new Map<string, Memo>();
const changed = new Map<string, number>();
const eventOf = (url: string): string => (/^\/api\/events\/(\d+)\//.exec(url) || [])[1] || '';
export function noteChange(url: string): void { const id = eventOf(url); if (id) changed.set(id, Date.now()); }
const KEEP_MS = 30 * 60 * 1000;
export function remember(key: string, m: Omit<Memo, 'at'>): void {
  store.delete(key);
  store.set(key, { ...m, at: Date.now() });
  while (store.size > 12) store.delete(store.keys().next().value as string);
}
export function recall(key: string): Memo | null {
  const m = store.get(key);
  if (!m || Date.now() - m.at > KEEP_MS || (changed.get(eventOf(key)) || 0) > m.at) { store.delete(key); return null; }
  return m;
}
export const liveOn = (): boolean => { try { return localStorage.getItem('zury.live') === '1'; } catch { return false; } };
