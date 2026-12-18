import { live as liveBus } from '@zury/core';

const store = new Map<string, { at: number; ttl: number; gen: number; value: Promise<unknown> }>();
const gens = new Map<number, number>();
const MAX = 400;

export function bump(contestId: number): void {
  gens.set(contestId, (gens.get(contestId) || 0) + 1);
}

let listening = false;
function listen(): void {
  if (listening) return;
  listening = true;
  try { liveBus.listen((ev) => { if (ev.type === 'entries') bump(ev.contestId); }); } catch {}
}

const clone = <T>(x: T): T => (x == null || typeof x !== 'object' ? x : structuredClone(x));

export function memo<T>(contestId: number, key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  listen();
  const k = `${contestId}|${key}`;
  const gen = gens.get(contestId) || 0;
  const hit = store.get(k);
  if (hit && hit.gen === gen && Date.now() - hit.at < hit.ttl) return hit.value.then((v) => clone(v as T));
  const value = fn();
  store.set(k, { at: Date.now(), ttl: ttlMs, gen, value });
  value.catch(() => { if (store.get(k)?.value === value) store.delete(k); });
  if (store.size > MAX) for (const [key0, v] of store) { if (Date.now() - v.at > v.ttl || store.size > MAX) store.delete(key0); else break; }
  return value.then((v) => clone(v));
}
