import type { ConnectionOptions } from 'bullmq';
import { live } from '@zury/core';

const production = process.env.NODE_ENV === 'production';

export function redisConnection(): ConnectionOptions {
  const url = live.redisUrl();
  return {
    host: url.hostname,
    port: Number(url.port) || 6379,
    ...(url.password ? { password: decodeURIComponent(url.password) } : {}),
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

export const SWEEP_EVERY_MS = 15 * 60 * 1000;
export const REQUESTS_EVERY_MS = 30 * 1000;
