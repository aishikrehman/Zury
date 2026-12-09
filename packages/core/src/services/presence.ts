// Who is on Zury now, kept in Redis only (no table): an open, visible tab pings every minute, which keeps
// presence:<id> alive for a little longer than that and sets lastseen:<id>. Coming online and going offline
// are told to the people one shares a direct conversation with. Going offline is found by a sweep over a
// sorted set of "online until" times (each process sweeps; an atomic script lets only one of them tell it),
// so it needs no keyspace notifications, which a shared Redis may not allow. Redis away: everyone is
// offline, and "last seen" is the last login.
import { prisma } from '@zury/db';
import * as live from './live';

let ttlSeconds = Number(process.env.ZURY_PRESENCE_TTL) || 75;
let sweepEveryMs = 15000;
/** Tests: a shorter life and sweep. */
export function configure(o: { ttlSeconds?: number; sweepEveryMs?: number }) {
  if (o.ttlSeconds) ttlSeconds = o.ttlSeconds;
  if (o.sweepEveryMs) sweepEveryMs = o.sweepEveryMs;
}

const K = {
  on: (id: number) => live.key(`presence:${id}`),
  seen: (id: number) => live.key(`lastseen:${id}`),
  until: () => live.key('presence:until'),
};

/** The people one shares a direct conversation with (they hear when one comes and goes). */
export async function peers(userId: number): Promise<number[]> {
  const rows = await prisma.$queryRawUnsafe<{ channel: string }[]>('SELECT DISTINCT channel FROM ChatMessage WHERE channel LIKE ? OR channel LIKE ? LIMIT 500', `d${userId}.%`, `d%.${userId}`);
  const out = new Set<number>();
  for (const r of rows) {
    const m = /^d(\d+)\.(\d+)$/.exec(r.channel);
    if (!m) continue;
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === userId) out.add(b); else if (b === userId) out.add(a);
  }
  return [...out];
}

async function tell(userId: number, online: boolean, lastSeen: string | null) {
  const to = await peers(userId).catch(() => []);
  if (to.length) await live.publish({ type: 'presence', userId, online, lastSeen, to });
}

/** A visible tab is open. Answers whether the person just came online. */
export async function ping(userId: number): Promise<{ online: boolean; came: boolean }> {
  const r = live.redis();
  if (!live.ready(r)) return { online: false, came: false };
  const now = Date.now();
  try {
    const res = await r.multi()
      .set(K.on(userId), '1', 'EX', ttlSeconds, 'NX')
      .expire(K.on(userId), ttlSeconds)
      .set(K.seen(userId), new Date(now).toISOString())
      .zadd(K.until(), now + ttlSeconds * 1000, String(userId))
      .exec();
    const came = !!res && res[0][1] === 'OK';
    if (came) await tell(userId, true, new Date(now).toISOString());
    return { online: true, came };
  } catch {
    return { online: false, came: false };
  }
}

// Takes out everyone whose time has run out, atomically: two processes never both tell the same one.
const SWEEP = `local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 500)
for _, id in ipairs(ids) do redis.call('ZREM', KEYS[1], id) end
return ids`;
/** Those whose tabs stopped pinging are now offline; their peers hear it. Answers who went. */
export async function sweep(): Promise<number[]> {
  const r = live.redis();
  if (!live.ready(r)) return [];
  try {
    const ids = ((await r.eval(SWEEP, 1, K.until(), String(Date.now()))) as string[]).map(Number).filter(Boolean);
    for (const id of ids) {
      // Pinged again in between (the key is back): still online.
      if (await r.exists(K.on(id))) { await r.zadd(K.until(), Date.now() + ttlSeconds * 1000, String(id)); continue; }
      await tell(id, false, await r.get(K.seen(id)));
    }
    return ids;
  } catch {
    return [];
  }
}

let timer: NodeJS.Timeout | null = null;
/** Each API process sweeps now and then; stop() ends it. */
export function start(): () => void {
  if (!timer) {
    timer = setInterval(() => { sweep().catch(() => undefined); }, sweepEveryMs);
    timer.unref();
  }
  return () => { if (timer) clearInterval(timer); timer = null; };
}

/** Online, and when last seen (Redis, else the last login). */
export async function status(ids: number[]): Promise<Record<number, { online: boolean; lastSeen: string | null }>> {
  ids = [...new Set(ids.filter((n) => Number.isSafeInteger(n) && n > 0))].slice(0, 200);
  const out: Record<number, { online: boolean; lastSeen: string | null }> = {};
  if (!ids.length) return out;
  let on: (string | null)[] = [];
  let seen: (string | null)[] = [];
  const r = live.redis();
  if (live.ready(r)) {
    try {
      [on, seen] = await Promise.all([r.mget(...ids.map(K.on)), r.mget(...ids.map(K.seen))]);
    } catch { on = []; seen = []; }
  }
  const missing = ids.filter((_, i) => !seen[i]);
  const users = missing.length ? await prisma.user.findMany({ where: { id: { in: missing } }, select: { id: true, lastLoginAt: true } }) : [];
  const login = new Map(users.map((u) => [u.id, u.lastLoginAt]));
  ids.forEach((id, i) => {
    const l = login.get(id);
    out[id] = { online: !!on[i], lastSeen: seen[i] || (l ? new Date(l).toISOString() : null) };
  });
  return out;
}
