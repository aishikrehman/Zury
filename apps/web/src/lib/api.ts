import { ref } from 'vue';
import { noteChange } from './pageMemo';
import { shell } from './shell';
import { takePre } from './boot';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

const FRESH = 20_000;
const KEEP = 10 * 60_000;
const WINDOW = 2000;
const memory = new Map<string, { data: unknown; at: number }>();
const asking = new Map<string, Promise<unknown>>();
let openedAt = 0;
let openedPath = '';
let lastInput = 0;

export const pageLoading = ref(0);
export const pageFresh = ref(0);
export const pageFailed = ref(0);

const LEARN_KEY = 'z-asks';
let learned: Record<string, string[]> = {};
try { learned = JSON.parse(localStorage.getItem(LEARN_KEY) || '{}') || {}; } catch { learned = {}; }
function learn(url: string) {
  const list = learned[openedPath] || (learned[openedPath] = []);
  if (list.includes(url) || list.length >= 6) return;
  list.push(url);
  const keys = Object.keys(learned);
  if (keys.length > 150) delete learned[keys[0]];
  try { localStorage.setItem(LEARN_KEY, JSON.stringify(learned)); } catch {}
}
let guess: ((path: string) => string[]) | null = null;
export function setGuess(fn: ((path: string) => string[]) | null): void { guess = fn; }
export const asksOf = (path: string): string[] => [...new Set([...(learned[path] || []), ...((guess && guess(path)) || [])])];

export function arrived(path: string): void { openedAt = Date.now(); openedPath = path; pageFailed.value = 0; }

const forgetters = new Set<() => void>();
export function onForget(fn: () => void): void { forgetters.add(fn); }
export function forget(): void { memory.clear(); for (const fn of forgetters) fn(); }

const copy = <T>(x: T): T => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)));

async function getJson(url: string, tries = 3): Promise<{ ok: boolean; status: number; statusText: string; data: unknown }> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'same-origin', headers: { Accept: 'application/json' } });
  } catch (err) {
    if (tries <= 1) throw err;
    await new Promise((r) => setTimeout(r, tries === 3 ? 700 : 2000));
    return getJson(url, tries - 1);
  }
  if ([502, 503, 504].includes(res.status) && tries > 1) {
    await new Promise((r) => setTimeout(r, tries === 3 ? 700 : 2000));
    return getJson(url, tries - 1);
  }
  const data = await res.json().catch(() => ({}));
  if (res.ok) memory.set(url, { data, at: Date.now() });
  return { ok: res.ok, status: res.status, statusText: res.statusText, data };
}
function ask(url: string) {
  let p = asking.get(url) as Promise<{ ok: boolean; status: number; statusText: string; data: unknown }> | undefined;
  if (!p) { p = getJson(url).finally(() => asking.delete(url)); asking.set(url, p); }
  return p;
}

export function warm(url: string): Promise<void> {
  const m = memory.get(url);
  if (m && Date.now() - m.at < FRESH) return Promise.resolve();
  return ask(url).then(() => undefined, () => undefined);
}

export function prefetch(url: string): void {
  const m = memory.get(url);
  if (m && Date.now() - m.at < FRESH) return;
  ask(url).catch(() => {});
}

export async function api<T = any>(url: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (method !== 'GET') noteChange(url);
  if (method === 'GET') {
    const first = Date.now() - openedAt < WINDOW;
    if (first) learn(url);
    const given = takePre(url);
    if (given !== undefined) { memory.set(url, { data: given, at: Date.now() }); return copy(given) as T; }
    const m = memory.get(url);
    if (first && m && Date.now() - m.at < KEEP) {
      if (Date.now() - m.at > FRESH) {
        const was = JSON.stringify(m.data);
        const path = openedPath;
        const since = openedAt;
        ask(url).then((r) => {
          if (!r.ok || JSON.stringify(r.data) === was || path !== openedPath || lastInput > since) return;
          arrived(path);
          pageFresh.value += 1;
        }).catch(() => {});
      }
      return copy(m.data) as T;
    }
    if (first) pageLoading.value += 1;
    try {
      const r = await (first || !asking.has(url) ? (first ? ask(url) : getJson(url)) : ask(url)).catch((err) => { if (first) pageFailed.value += 1; throw err; });
      if (first && r.status >= 500) pageFailed.value += 1;
      if (!r.ok && !(r.data && typeof r.data === 'object' && 'ok' in r.data)) throw new ApiError(r.status, ((r.data as Record<string, string>)?.error) || r.statusText, r.data as Record<string, unknown>);
      return copy(r.data) as T;
    } finally {
      if (first) pageLoading.value = Math.max(0, pageLoading.value - 1);
    }
  }
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }), 'x-csrf-token': shell.csrfToken || '' },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !(data && typeof data === 'object' && 'ok' in data)) throw new ApiError(res.status, (data && data.error) || res.statusText, data);
  return data as T;
}

if (typeof window !== 'undefined') {
  const raw = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const method = String(init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const url = String(input instanceof Request ? input.url : input);
    if (method !== 'GET' && method !== 'HEAD' && !/\/presence\/|\/api\/create-event\/draft$/.test(url)) forget();
    else if (/\/api\/preferences\//.test(url)) forget();
    return raw(input, init);
  };
  for (const ev of ['pointerdown', 'keydown']) window.addEventListener(ev, () => { lastInput = Date.now(); }, { capture: true, passive: true });
  window.addEventListener('submit', (e) => { const f = e.target as HTMLFormElement | null; if (f && (f.method || 'get').toLowerCase() === 'post') forget(); }, true);
}
