import { Redis } from 'ioredis';
import { env } from './env.js';

export function createRedisConnection(): Redis {
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect: env.NODE_ENV === 'test',
  });

  client.on('error', (err) => {
    if (env.NODE_ENV !== 'test') {
      console.error('[redis] connection error:', err.message);
    }
  });

  return client;
}

declare global {
  var __instaflowRedis: Redis | undefined;
}

export const redis: Redis = globalThis.__instaflowRedis ?? createRedisConnection();

if (env.NODE_ENV !== 'production') {
  globalThis.__instaflowRedis = redis;
}

