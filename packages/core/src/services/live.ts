// Live updates between processes: chat messages, hidden messages, read marks and presence reach every
// open page through Redis pub/sub.
// Every process subscribes once, to one channel, while it has open streams, and hands each event to its
// own listeners. Redis down: events go straight to this process's listeners, so one process still works,
// and nothing that asks Redis fails a request.
import IORedis, { type Redis } from 'ioredis';

export type LiveEvent =
  | { type: 'message'; channel: string; item: Record<string, unknown> }
  | { type: 'hide'; channel: string; id: number }
  | { type: 'read'; channel: string; userId: number; lastId: number }
  | { type: 'presence'; userId: number; online: boolean; lastSeen: string | null; to: number[] }
  // Not sent to pages: this person may now see this channel (they opened it).
  | { type: 'allow'; userId: number; channel: string };

type Listener = (ev: LiveEvent) => void;

const production = process.env.NODE_ENV === 'production';

/** The key prefix (shared Toolforge Redis: a long secret one, as the worker's). Empty: Redis is not used. */
export function prefix(): string {
  const p = process.env.ZURY_REDIS_PREFIX || '';
  if (production && p.length < 20) return '';
  return p || 'zury-dev';
}
export const key = (k: string) => `${prefix()}:${k}`;

/** Where Redis is: ZURY_REDIS_URL; else on Toolforge (ZURY_DB=toolsdb or TOOL_DATA_DIR) its shared Redis; else this machine's. */
export function redisUrl(vars: NodeJS.ProcessEnv = process.env): URL {
  const toolforge = vars.ZURY_DB === 'toolsdb' || !!vars.TOOL_DATA_DIR;
  return new URL(vars.ZURY_REDIS_URL || (toolforge ? 'redis://redis.svc.tools.eqiad1.wikimedia.cloud:6379' : 'redis://127.0.0.1:6379'));
}

function connect(subscriber = false): Redis | null {
  if (!prefix() || process.env.ZURY_REDIS_OFF === '1') return null;
  const url = redisUrl();
  const r = new IORedis({
    host: url.hostname,
    port: Number(url.port) || 6379,
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    // A request never waits for Redis: when it is away, commands fail at once and callers fall back.
    // The subscriber's own connection waits instead (its SUBSCRIBE goes out once Redis is there).
    enableOfflineQueue: subscriber,
    maxRetriesPerRequest: subscriber ? null : 1,
    connectTimeout: 2000,
    retryStrategy: (n: number) => Math.min(n * 500, 5000),
  });
  let said = false;
  r.on('error', (err: Error) => { if (!said) { said = true; console.error('Redis (live updates, presence):', err.message); } });
  r.on('ready', () => { said = false; });
  return r;
}

let pub: Redis | null | undefined;
/** The shared connection for commands (presence) and publishing; null when Redis is not used. */
export function redis(): Redis | null {
  if (pub === undefined) pub = connect();
  return pub;
}
export const ready = (r: Redis | null | undefined = redis()): r is Redis => !!r && r.status === 'ready';

// ── This process's listeners ──
const listeners = new Set<Listener>();
let sub: Redis | null = null;
let subOk = false;
const CHANNEL = () => key('live');

function dispatch(ev: LiveEvent) {
  for (const fn of [...listeners]) {
    try { fn(ev); } catch (err) { console.error('live listener:', (err as Error).message); }
  }
}

function subscribe() {
  if (sub) return;
  const s = connect(true);
  if (!s) return;
  sub = s;
  subOk = false;
  s.subscribe(CHANNEL()).then(() => { if (sub === s) subOk = true; }).catch(() => undefined);
  // After a reconnect ioredis subscribes again by itself.
  s.on('message', (ch: string, raw: string) => {
    if (ch !== CHANNEL()) return;
    let ev: LiveEvent;
    try { ev = JSON.parse(raw); } catch { return; }
    dispatch(ev);
  });
}
function unsubscribe() {
  const s = sub;
  sub = null;
  subOk = false;
  if (s) end(s);
}

/** Listen to every live event in this process; the returned function stops listening (and, with no listener left, the Redis subscription ends). */
export function listen(fn: Listener): () => void {
  listeners.add(fn);
  subscribe();
  let on = true;
  return () => {
    if (!on) return;
    on = false;
    listeners.delete(fn);
    if (!listeners.size) unsubscribe();
  };
}
export const listenerCount = () => listeners.size;
export const subscribed = () => !!sub;
export const subscriberReady = () => !!sub && subOk && sub.status === 'ready';

/** To every process's listeners (through Redis), or this one's when Redis is away. Never throws. */
export async function publish(ev: LiveEvent): Promise<void> {
  const r = redis();
  let sent = false;
  if (ready(r)) {
    try { await r.publish(CHANNEL(), JSON.stringify(ev)); sent = true; } catch { sent = false; }
  }
  // Our own subscription brings it back to this process; when it is not up, this process's pages get it here.
  if (!sent || !subscriberReady()) dispatch(ev);
}

// Connected: a polite QUIT; still trying (Redis away): just stop, or a queued QUIT would wait forever.
async function end(r: Redis) {
  if (r.status !== 'ready') { r.disconnect(); return; }
  await Promise.race([r.quit().catch(() => r.disconnect()), new Promise((ok) => setTimeout(ok, 1000).unref())]);
  if ((r.status as string) !== 'end') r.disconnect();
}

/** Ends both connections (tests, shutdown). */
export async function close(): Promise<void> {
  listeners.clear();
  unsubscribe();
  const r = pub;
  pub = undefined;
  if (r) await end(r);
}
