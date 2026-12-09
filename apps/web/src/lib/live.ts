// Live news from the server (/api/chat/stream, server-sent events): one connection per tab, shared by every
// part of the page that listens. It is open only while someone listens and the viewer is signed in; a tab
// hidden for a while lets it go and takes it up again when seen. A failing stream never throws into a page:
// it waits (longer each time, with some randomness) and tries again.
import { ref } from 'vue';
import { shell } from './shell';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Handler = (data: any) => void;

const URL_ = '/api/chat/stream';
const HIDDEN_GRACE = 30_000;
const handlers = new Map<string, Set<Handler>>();
let listeners = 0;
let es: EventSource | null = null;
const bound = new Set<string>();
let tries = 0;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
let wasOpen = false;
let installed = false;

/** 'off' (not wanted or let go), 'connecting', or 'open'. */
export const liveState = ref<'off' | 'connecting' | 'open'>('off');

function emit(type: string, data: unknown): void {
  for (const fn of [...(handlers.get(type) || [])]) {
    try { fn(data); } catch (err) { console.error(err); }
  }
}

function bind(type: string): void {
  if (!es || bound.has(type) || type === 'open') return;
  bound.add(type);
  es.addEventListener(type, (e) => {
    let data: unknown = null;
    try { data = JSON.parse((e as MessageEvent).data); } catch { return; }
    emit(type, data);
  });
}

const wanted = (): boolean => listeners > 0 && !!shell.user && typeof EventSource !== 'undefined';

function close(): void {
  if (es) { try { es.close(); } catch { /* gone */ } }
  es = null;
  bound.clear();
  liveState.value = 'off';
}

function retryLater(): void {
  clearTimeout(retryTimer);
  if (!wanted() || document.visibilityState === 'hidden') return;
  // 1 s, 2 s, 4 s … up to a minute, each between half and one and a half times that.
  const base = Math.min(60_000, 1000 * 2 ** Math.min(tries, 6));
  tries++;
  retryTimer = setTimeout(open, base * (0.5 + Math.random()));
}

function open(): void {
  clearTimeout(retryTimer);
  if (es || !wanted() || document.visibilityState === 'hidden') return;
  try {
    es = new EventSource(URL_, { withCredentials: true });
  } catch {
    es = null;
    retryLater();
    return;
  }
  liveState.value = 'connecting';
  for (const type of handlers.keys()) bind(type);
  es.onopen = () => {
    tries = 0;
    liveState.value = 'open';
    // After a break: listeners fetch what they missed.
    if (wasOpen) emit('open', { again: true });
    wasOpen = true;
  };
  // Whatever went wrong, the browser's own quick retries are replaced by ours, so a server that is down or
  // refuses is never asked in a tight loop.
  es.onerror = () => {
    close();
    retryLater();
  };
}

function install(): void {
  if (installed) return;
  installed = true;
  document.addEventListener('visibilitychange', () => {
    clearTimeout(hideTimer);
    if (document.visibilityState === 'hidden') {
      hideTimer = setTimeout(() => { if (document.visibilityState === 'hidden' && es) { close(); wasOpen = true; } }, HIDDEN_GRACE);
    } else if (wanted() && !es) {
      tries = 0;
      open();
    }
  });
  window.addEventListener('online', () => { if (wanted() && !es) { tries = 0; open(); } });
  window.addEventListener('pagehide', () => close());
}

/**
 * Listens for one kind of news ('message', 'hide', 'read', 'presence', …; 'open' is called after the stream
 * comes back from a break). Gives back the function that stops listening; the last one to stop closes the stream.
 */
export function onLive(type: string, fn: Handler): () => void {
  install();
  let set = handlers.get(type);
  if (!set) { set = new Set(); handlers.set(type, set); }
  set.add(fn);
  listeners++;
  if (es) bind(type);
  else open();
  let done = false;
  return () => {
    if (done) return;
    done = true;
    handlers.get(type)?.delete(fn);
    listeners = Math.max(0, listeners - 1);
    if (!listeners) { clearTimeout(retryTimer); close(); wasOpen = false; tries = 0; }
  };
}
