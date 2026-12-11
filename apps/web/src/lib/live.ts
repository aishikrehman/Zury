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
  if (es) { try { es.close(); } catch {} }
  es = null;
  bound.clear();
  liveState.value = 'off';
}

function retryLater(): void {
  clearTimeout(retryTimer);
  if (!wanted() || document.visibilityState === 'hidden') return;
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
    if (wasOpen) emit('open', { again: true });
    wasOpen = true;
  };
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
