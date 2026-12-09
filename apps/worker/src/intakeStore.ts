// Where the intake stopped for each event, and the files that did not pass, kept in Redis
// so a restart goes on from there. Losing them costs nothing but time: the next look starts
// from the event's opening date and skips the entries already in.
import type { Redis } from 'ioredis';
import type { IntakeStore } from '@zury/core';

const DAY = 24 * 3600;

export function redisIntakeStore(redis: Redis, prefix: string): IntakeStore {
  const sinceKey = (id: number) => `${prefix}:intake:since:${id}`;
  const refusedKey = (id: number) => `${prefix}:intake:refused:${id}`;
  return {
    async getSince(id) {
      const v = await redis.get(sinceKey(id));
      const at = v ? new Date(v) : null;
      return at && !Number.isNaN(at.getTime()) ? at : null;
    },
    async setSince(id, at) {
      await redis.set(sinceKey(id), at.toISOString(), 'EX', 60 * DAY);
    },
    async getRefused(id) {
      return new Set(await redis.smembers(refusedKey(id)));
    },
    async setRefused(id, titles) {
      if (!titles.size) return;
      const key = refusedKey(id);
      await redis.multi().sadd(key, ...titles).expire(key, 30 * DAY).exec();
    },
    async forget(id) {
      await redis.del(sinceKey(id), refusedKey(id));
    },
  };
}
