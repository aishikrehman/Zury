// Never a blank page: what a page needs before it can draw anything is fetched stubbornly here.
// - lazy(): a page's code loaded on demand. After a new build (or a deploy) the old code files are gone, so a
//   page already open asks for one and gets nothing: then a full load of the address, which brings the new
//   files. Any other failure is tried once more, then shows the "could not load" card.
// - stubborn(): a request the page cannot draw without (what is at this address). While the server restarts
//   it answers nothing for a few seconds: asked again for up to about ten seconds before the card shows.
import { defineAsyncComponent, type Component } from 'vue';
import { ApiError, pageFailed } from '@/lib/api';

export const STALE = /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|Unable to preload CSS|ChunkLoadError/i;

/** A full load of `to`, once per address a minute (so a real failure cannot loop). False if not done. */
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
          // The page goes away: keep this one waiting rather than drawing nothing.
          if (STALE.test(String((e2 as Error)?.message || e2)) && freshLoad(here())) return new Promise<never>(() => {});
          pageFailed.value += 1;
          throw e2 || e;
        }
      }
    },
  }) as unknown as T;
}

/** fn, asked again while the server is away (no answer, or 502/503/504 or 500). 4xx answers go straight back. */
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
