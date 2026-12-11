import { reactive } from 'vue';
import { shell } from './shell';
import { api } from './api';
import { onLive } from './live';

export interface Presence { online: boolean; lastSeen: string | null }
export const presence = reactive<Record<number, Presence>>({});

const BEAT = 60_000;
let started = false;
let lastBeat = 0;

function beat(): void {
  if (!shell.user || document.visibilityState === 'hidden' || Date.now() - lastBeat < BEAT - 5000) return;
  lastBeat = Date.now();
  api('/api/presence/ping', { method: 'POST', body: {} }).catch(() => {});
}

export function startHeartbeat(): void {
  if (started || !shell.user) return;
  started = true;
  beat();
  setInterval(beat, BEAT);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') beat(); });
}

const pending = new Set<number>();
let timer: ReturnType<typeof setTimeout> | undefined;
let inFlight = false;

async function flush(): Promise<void> {
  timer = undefined;
  if (inFlight || !pending.size) return;
  const ids = [...pending].slice(0, 100);
  ids.forEach((id) => pending.delete(id));
  inFlight = true;
  try {
    const got = await api<Record<string, Presence>>(`/api/presence?ids=${ids.join(',')}`);
    for (const [id, p] of Object.entries(got || {})) if (p && typeof p === 'object') presence[Number(id)] = { online: !!p.online, lastSeen: p.lastSeen || null };
  } catch {} finally {
    inFlight = false;
    if (pending.size) timer = setTimeout(flush, 200);
  }
}

export function needPresence(ids: (number | null | undefined)[], fresh = false): void {
  for (const id of ids) if (id && (fresh || !(id in presence)) && id !== shell.user?.id) pending.add(id);
  if (pending.size && !timer) timer = setTimeout(flush, 50);
}

export function followPresence(): () => void {
  return onLive('presence', (d: { userId: number; online: boolean; lastSeen?: string | null }) => {
    if (!d || !d.userId) return;
    presence[d.userId] = { online: !!d.online, lastSeen: d.lastSeen ?? presence[d.userId]?.lastSeen ?? null };
  });
}
