import { defineAsyncComponent, type Component } from 'vue';
import { ApiError, pageFailed } from '@/lib/api';

export const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|Unable to preload CSS|ChunkLoadError/i;

export function freshLoad(to: string): boolean {
  const key = `z-fresh:${to}`;
  const last = Number(sessionStorage.getItem(key) || 0);
  if (Date.now() - last < 60_000) return false;
  sessionStorage.setItem(key, String(Date.now()));
  location.assign(to);
  return true;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const here = () => location.pathname + location.search + location.hash;

export function lazy<T extends Component>(load: () => Promise<{ default: T }>): T {
  return defineAsyncComponent({
    loader: async () => {
      try { return await load(); } catch (e) {
        await wait(400);
        try { return await load(); } catch (e2) {
          if (STALE.test(String((e2 as Error)?.message || e2)) && freshLoad(here())) return new Promise<never>(() => {});
          pageFailed.value += 1;
          throw e2 || e;
        }
      }
    },
  }) as unknown as T;
}

export async function stubborn<T>(fn: () => Promise<T>): Promise<T> {
  const waits = [500, 1000, 1500, 2500, 4000];
  for (let i = 0; ; i++) {
    try { return await fn(); } catch (e) {
      const away = !(e instanceof ApiError) || e.status >= 500;
      if (!away || i >= waits.length) { if (away) pageFailed.value += 1; throw e; }
      await wait(waits[i]);
    }
  }
}
