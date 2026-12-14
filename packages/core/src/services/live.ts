import crypto from 'crypto';
import IORedis, { type Redis } from 'ioredis';

export type LiveEvent =
  | { type: 'message'; channel: string; item: Record<string, unknown> }
  | { type: 'hide'; channel: string; id: number }
  | { type: 'read'; channel: string; userId: number; lastId: number }
  | { type: 'presence'; userId: number; online: boolean; lastSeen: string | null; to: number[] }
  | { type: 'allow'; userId: number; channel: string }
  | { type: 'entries'; contestId: number }
  | { type: 'change'; channel: string; kind: 'react' | 'edit' | 'pin' | 'typing' | 'mod'; data: Record<string, unknown> };

type Listener = (ev: LiveEvent) => void;

const production = process.env.NODE_ENV === 'production';

export function prefix(): string {
  const p = process.env.ZURY_REDIS_PREFIX || '';
  if (production && p.length < 20) return '';
  return p || 'zury-dev';
}
export const key = (k: string) => `${prefix()}:${k}`;

export function redisUrl(vars: NodeJS.ProcessEnv = process.env): URL {
  const toolforge = vars.ZURY_DB === 'toolsdb' || !!vars.TOOL_DATA_DIR;
  const url = new URL(vars.ZURY_REDIS_URL || (toolforge ? 'redis://redis.svc.tools.eqiad1.wikimedia.cloud:6379' : 'redis://127.0.0.1:6379'));
  if (vars.ZURY_REDIS_URL && vars.ZURY_REDIS_PASS && !url.password) url.password = encodeURIComponent(vars.ZURY_REDIS_PASS);
  return url;
}

function connect(subscriber = false): Redis | null {
  if (!prefix() || process.env.ZURY_REDIS_OFF === '1') return null;
  const url = redisUrl();
  const r = new IORedis({
    host: url.hostname,
    port: Number(url.port) || 6379,
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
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
export function redis(): Redis | null {
  if (pub === undefined) pub = connect();
  return pub;
}
export const ready = (r: Redis | null | undefined = redis()): r is Redis => !!r && r.status === 'ready';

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
  s.on('message', (ch: string, raw: string) => {
    if (ch !== CHANNEL()) return;
    let ev: LiveEvent;
    try { ev = JSON.parse(openLive(raw)); } catch { return; }
    dispatch(ev);
  });
}
function unsubscribe() {
  const s = sub;
  sub = null;
  subOk = false;
  if (s) end(s);
}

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
export const subscriberReady = () => !!sub && subOk && sub.status === 'ready';

let liveKey: Buffer | null = null;
const keyOf = (): Buffer => (liveKey ||= crypto.createHash('sha256').update('zury-live:' + (process.env.SESSION_SECRET || process.env.SECRET_KEY || '')).digest());
const sealLive = (text: string): string => {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', keyOf(), iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
};
const openLive = (raw: string): string => {
  const b = Buffer.from(raw, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', keyOf(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
};

export async function publish(ev: LiveEvent): Promise<void> {
  const r = redis();
  let sent = false;
  if (ready(r)) {
    try { await r.publish(CHANNEL(), sealLive(JSON.stringify(ev))); sent = true; } catch { sent = false; }
  }
  if (!sent || !subscriberReady()) dispatch(ev);
}

async function end(r: Redis) {
  if (r.status !== 'ready') { r.disconnect(); return; }
  await Promise.race([r.quit().catch(() => r.disconnect()), new Promise((ok) => setTimeout(ok, 1000).unref())]);
  if ((r.status as string) !== 'end') r.disconnect();
}

export async function close(): Promise<void> {
  listeners.clear();
  unsubscribe();
  const r = pub;
  pub = undefined;
  if (r) await end(r);
}
