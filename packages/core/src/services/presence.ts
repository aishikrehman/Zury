import { prisma } from '@zury/db';
import * as live from './live';

const ttlSeconds = Number(process.env.ZURY_PRESENCE_TTL) || 75;
const sweepEveryMs = 15000;

const K = {
  on: (id: number) => live.key(`presence:${id}`),
  seen: (id: number) => live.key(`lastseen:${id}`),
  until: () => live.key('presence:until'),
};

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

const SWEEP = `local ids = redis.call('ZRANGEBYSCORE', KEYS[1], '-inf', ARGV[1], 'LIMIT', 0, 500)
for _, id in ipairs(ids) do redis.call('ZREM', KEYS[1], id) end
return ids`;
export async function sweep(): Promise<number[]> {
  const r = live.redis();
  if (!live.ready(r)) return [];
  try {
    const ids = ((await r.eval(SWEEP, 1, K.until(), String(Date.now()))) as string[]).map(Number).filter(Boolean);
    for (const id of ids) {
      if (await r.exists(K.on(id))) { await r.zadd(K.until(), Date.now() + ttlSeconds * 1000, String(id)); continue; }
      await tell(id, false, await r.get(K.seen(id)));
    }
    return ids;
  } catch {
    return [];
  }
}

let timer: NodeJS.Timeout | null = null;
export function start(): () => void {
  if (!timer) {
    timer = setInterval(() => { sweep().catch(() => undefined); }, sweepEveryMs);
    timer.unref();
  }
  return () => { if (timer) clearInterval(timer); timer = null; };
}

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
