// Calls to Zury's API: JSON in and out, the form token on every change, errors as { status, error }.
//
// Pages open fast because the answers are remembered for a while:
// - A page's first questions (those asked in its first moments, see arrived()) are answered from memory when
//   the same question was answered lately: at once, no wait. An answer older than FRESH is asked again behind
//   the page; if it has changed, the page is drawn again with it (pageFresh), unless the person has started on it.
// - A link pointed at or touched asks ahead (prefetch): the click then finds its answers there.
// - Any change (a POST, a form sent) forgets everything, so nothing old shows after it.
// Later questions (refreshes, live updates, a filter) always go to the server.
import { ref } from 'vue';
import { shell } from './shell';

export class ApiError extends Error {
  constructor(public status: number, message: string, public body: Record<string, unknown> = {}) { super(message); }
}

const FRESH = 20_000; // younger answers are used as they are
const KEEP = 10 * 60_000; // older ones are dropped
const WINDOW = 2000; // a page's first questions: those asked this long after it opened
const memory = new Map<string, { data: unknown; at: number }>();
const asking = new Map<string, Promise<unknown>>();
let openedAt = 0;
let openedPath = '';
let lastInput = 0; // the person's last click or key: a page they have started on is not drawn again

/** Questions in flight for the page being opened (the skeleton shows while there are any). */
export const pageLoading = ref(0);
/** Bumped when a page's remembered answer turned out to be old: the frame draws the page again. */
export const pageFresh = ref(0);
/** A page's first answers that did not come (no connection, the server down): the frame offers to try again. */
export const pageFailed = ref(0);

// What each page asks first, remembered (for this tab) so a link to it can ask ahead.
const LEARN_KEY = 'z-asks';
let learned: Record<string, string[]> = {};
try { learned = JSON.parse(sessionStorage.getItem(LEARN_KEY) || '{}') || {}; } catch { learned = {}; }
function learn(url: string) {
  const list = learned[openedPath] || (learned[openedPath] = []);
  if (list.includes(url) || list.length >= 6) return;
  list.push(url);
  const keys = Object.keys(learned);
  if (keys.length > 150) delete learned[keys[0]];
  try { sessionStorage.setItem(LEARN_KEY, JSON.stringify(learned)); } catch { /* full: fine */ }
}
/** The API questions a page asked the last time it opened. */
export const asksOf = (path: string): string[] => learned[path] || [];

/** A page is opening (the router calls this): its first questions may be answered from memory. */
export function arrived(path: string): void { openedAt = Date.now(); openedPath = path; pageFailed.value = 0; }

/** Forget every remembered answer (after any change). */
// Others that keep answers (such as data asked for early) drop them too.
const forgetters = new Set<() => void>();
export function onForget(fn: () => void): void { forgetters.add(fn); }
export function forget(): void { memory.clear(); for (const fn of forgetters) fn(); }

const copy = <T>(x: T): T => (typeof structuredClone === 'function' ? structuredClone(x) : JSON.parse(JSON.stringify(x)));

// A question that got no answer at all (the server restarting, a deploy, the network gone for a moment) is
// asked again, twice, a little later: otherwise the page would stay empty until reloaded. Also a 502/503/504.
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
// One question at a time per address: a prefetch already on its way is joined, not asked twice.
function ask(url: string) {
  let p = asking.get(url) as Promise<{ ok: boolean; status: number; statusText: string; data: unknown }> | undefined;
  if (!p) { p = getJson(url).finally(() => asking.delete(url)); asking.set(url, p); }
  return p;
}

/** A page about to open: its answer fresh in memory (asked now if missing or old), so it opens complete. */
export function warm(url: string): Promise<void> {
  const m = memory.get(url);
  if (m && Date.now() - m.at < FRESH) return Promise.resolve();
  return ask(url).then(() => undefined, () => undefined);
}

/** Ask ahead for a page about to open (a link pointed at): kept in memory for its first questions. */
export function prefetch(url: string): void {
  const m = memory.get(url);
  if (m && Date.now() - m.at < FRESH) return;
  ask(url).catch(() => { /* the page will ask itself */ });
}

export async function api<T = any>(url: string, { method = 'GET', body }: { method?: string; body?: unknown } = {}): Promise<T> { // eslint-disable-line @typescript-eslint/no-explicit-any
  if (method === 'GET') {
    const first = Date.now() - openedAt < WINDOW;
    if (first) learn(url);
    const m = memory.get(url);
    if (first && m && Date.now() - m.at < KEEP) {
      if (Date.now() - m.at > FRESH) {
        // Shown at once; asked again behind the page, which is drawn again if the answer changed.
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

// Any change anywhere (this module's posts, a page's own fetch, a form sent the old way) forgets the answers.
// The presence ping and the create form's saved draft change nothing a page shows.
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
