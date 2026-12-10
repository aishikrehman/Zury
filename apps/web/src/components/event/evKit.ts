// Shared by an event's public pages (pages/event/*.vue): text helpers in the event's time zone, the page's
// API address (/api/events/:id/<page>?scope=<code>), and its data loaded again when the address's query changes.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { shallowRef, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { api, ApiError, onForget } from '@/lib/api';
import { text, shell } from '@/lib/shell';

export function evText(event: Record<string, any>) {
  const tz = () => (event.contest && event.contest.timezone) || undefined;
  return {
    t: (s: string, v?: Record<string, unknown>) => text.value.t(s, v),
    tn: (one: string, other: string, n: number, v?: Record<string, unknown>) => text.value.tn(one, other, n, v),
    fmt: (n: unknown) => text.value.formatNumber(n),
    fd: (d: unknown, zone?: string | null) => text.value.formatDate(d, zone || tz()),
    fdt: (d: unknown, zone?: string | null) => text.value.formatDateTime(d, zone || tz()),
    fday: (d: unknown, zone?: string | null) => text.value.formatDay(d, zone || tz()),
  };
}

/** /api/events/:id/<page>, with the wiki part in view and any query of the page's own address. */
export function evApi(event: Record<string, any>, page: string, query: Record<string, unknown> = {}): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v !== undefined && v !== null && v !== '' && k !== 'scope') q.set(k, Array.isArray(v) ? String(v[0]) : String(v));
  if (event.wikiScope && event.wikiScope.code) q.set('scope', event.wikiScope.code);
  const s = q.toString();
  return `/api/events/${event.contest.id}/${page}${s ? `?${s}` : ''}`;
}

// Asked for before the page's code has arrived (EventPage knows the event first): the page takes it, once.
const early = new Map<string, Promise<unknown>>();
onForget(() => early.clear());
export function prefetchEv(event: Record<string, any>, page: string, query: Record<string, unknown> = {}) {
  const url = evApi(event, page, query);
  if (early.has(url)) return;
  const p = api(url);
  p.catch(() => undefined);
  early.set(url, p);
  setTimeout(() => early.delete(url), 15000);
}

/** The page's data from its API; loaded again (quietly) when the address's query changes. missing: a 404. */
export function useEvData<T = any>(event: Record<string, any>, page: string) {
  const route = useRoute();
  const data = shallowRef<T | null>(null);
  const missing = ref(false);
  const error = ref('');
  async function load() {
    try {
      const url = evApi(event, page, route.query as Record<string, unknown>);
      const got = early.get(url);
      early.delete(url);
      data.value = (await (got || api<T>(url))) as T;
      missing.value = false;
    } catch (e) {
      // A page for the signed-in sends a visitor to log in.
      if (e instanceof ApiError && e.status === 401 && !shell.user) { window.location.href = '/login'; return; }
      if (e instanceof ApiError && (e.status === 404 || e.status === 403 || e.status === 401)) missing.value = true;
      else error.value = e instanceof Error ? e.message : String(e);
    }
  }
  watch(() => route.fullPath, load, { immediate: true });
  return { data, missing, error, load };
}
