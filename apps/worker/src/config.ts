// Where Redis is, and the prefix every key gets.
//
// ZURY_REDIS_URL; by default Toolforge's Redis on Toolforge (redis.svc.tools.eqiad1.wikimedia.cloud:6379),
// else 127.0.0.1:6379 (@zury/core's live.redisUrl). Toolforge's has no password and is
// shared by every tool: keys are kept apart by a long random prefix, which is kept secret
// (ZURY_REDIS_PREFIX), and jobs carry ids only.
import type { ConnectionOptions } from 'bullmq';
import { live } from '@zury/core';

const production = process.env.NODE_ENV === 'production';

export function redisConnection(): ConnectionOptions {
  const url = live.redisUrl();
  return {
    host: url.hostname,
    port: Number(url.port) || 6379,
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
    // BullMQ workers wait on Redis for as long as it takes.
    maxRetriesPerRequest: null,
  };
}

export function redisPrefix(): string {
  const prefix = process.env.ZURY_REDIS_PREFIX || '';
  if (production && prefix.length < 20) {
    throw new Error('ZURY_REDIS_PREFIX is not set (or under 20 characters). On the shared Toolforge Redis every key needs a long secret prefix.');
  }
  return prefix || 'zury-dev';
}

/** How often every running photo event is looked at (as the web process did: 15 minutes). */
export const SWEEP_EVERY_MS = 15 * 60 * 1000;
/** How often the database is asked for "now, please" requests left by the web process. */
export const REQUESTS_EVERY_MS = 30 * 1000;
