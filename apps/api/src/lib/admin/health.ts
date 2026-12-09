// Upkeep, for Administration › Database and maintenance: how the database, Redis and the background jobs are
// doing, and the actions on them (run the Commons intake now, retry or clear failed jobs, tidy old notifications).
// Redis is shared on Toolforge: only this tool's keys (its prefix) are touched; INFO is read-only.
import { Queue } from 'bullmq';
import { prisma } from '@zury/db';
import { audit, live } from '@zury/core';
import { QUEUES } from '@zury/shared';

const OLD_NOTES_DAYS = 90;
let queue: Queue | null = null;
function intakeQueue(): Queue | null {
  if (!live.prefix() || process.env.ZURY_REDIS_OFF === '1') return null;
  if (!queue) {
    const url = live.redisUrl();
    queue = new Queue(QUEUES.intake, {
      prefix: live.prefix(),
      connection: { host: url.hostname, port: Number(url.port) || 6379, ...(url.password ? { password: decodeURIComponent(url.password) } : {}), enableOfflineQueue: false, maxRetriesPerRequest: 1, connectTimeout: 2000 },
    });
    queue.on('error', () => undefined);
  }
  return queue;
}
const timed = async <T>(fn: () => Promise<T>): Promise<[T | null, number | null]> => {
  const t0 = Date.now();
  try { return [await fn(), Date.now() - t0]; } catch { return [null, null]; }
};
const within = <T>(p: Promise<T>, ms = 3000): Promise<T> => Promise.race([p, new Promise<T>((_, no) => setTimeout(() => no(new Error('timeout')), ms))]);

export async function health() {
  const r = live.redis();
  const q = intakeQueue();
  const since = new Date(Date.now() - OLD_NOTES_DAYS * 86400000);
  const [[, dbMs], [, redisMs], [info], [counts], [failed], oldNotes, unreadNotes] = await Promise.all([
    timed(() => prisma.$queryRawUnsafe('SELECT 1')),
    timed(() => (r ? within(r.ping()) : Promise.reject(new Error('off')))),
    timed(() => (r ? within(r.info('memory')) : Promise.reject(new Error('off')))),
    timed(() => (q ? within(q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed')) : Promise.reject(new Error('off')))),
    timed(() => (q ? within(q.getJobs(['failed'], 0, 4)) : Promise.reject(new Error('off')))),
    prisma.notification.count({ where: { readAt: { not: null }, createdAt: { lt: since } } }),
    prisma.notification.count({ where: { readAt: null } }),
  ]);
  const field = (k: string) => (String(info || '').match(new RegExp(`^${k}:(.*)$`, 'm')) || [])[1]?.trim() || null;
  return {
    db: { ms: dbMs },
    redis: r ? { ms: redisMs, used: field('used_memory_human'), peak: field('used_memory_peak_human'), policy: field('maxmemory_policy') } : null,
    jobs: counts ? { ...counts, failedList: ((failed || []) as { id?: string; name: string; failedReason?: string; finishedOn?: number }[]).map((j) => ({ id: j.id, name: j.name, reason: String(j.failedReason || '').slice(0, 200), at: j.finishedOn ? new Date(j.finishedOn) : null })) } : null,
    notes: { old: oldNotes, unread: unreadNotes, days: OLD_NOTES_DAYS },
  };
}

/** One upkeep action; returns how many things it touched. */
export async function act(actorId: number, task: string): Promise<number> {
  const q = intakeQueue();
  let n = 0;
  if (task === 'intake') {
    if (!q) throw new Error('Redis is not in use.');
    await within(q.add('sweep', {}, { removeOnComplete: true }));
    n = 1;
  } else if (task === 'retry') {
    if (!q) throw new Error('Redis is not in use.');
    n = await within(q.getJobCountByTypes('failed'));
    await within(q.retryJobs({ state: 'failed' }), 10000);
  } else if (task === 'clear-failed') {
    if (!q) throw new Error('Redis is not in use.');
    n = (await within(q.clean(0, 1000, 'failed'), 10000)).length;
  } else if (task === 'notes') {
    n = (await prisma.notification.deleteMany({ where: { readAt: { not: null }, createdAt: { lt: new Date(Date.now() - OLD_NOTES_DAYS * 86400000) } } })).count;
  } else throw new Error('Unknown task.');
  await audit.record({ actorId, action: `site.upkeep.${task}`, entityType: 'Site', entityId: task, details: { n } });
  return n;
}
