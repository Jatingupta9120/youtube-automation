import { Redis } from 'ioredis';
import { loadEnv } from '../config/env.js';

let client: Redis | undefined;

/**
 * Plain TCP ioredis client — NOT the Upstash REST SDK. The REST API can't do
 * blocking pops (BRPOP), and the worker is long-running so it can hold a
 * normal TCP connection instead. Upstash's `rediss://` connection string
 * (from the dashboard's "Redis Connect" tab) works directly with ioredis.
 */
export function getRedisClient(): Redis {
  if (client) return client;
  const env = loadEnv();
  client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: null, // required for reliable BRPOP loops
  });
  return client;
}

export async function closeRedisClient(): Promise<void> {
  if (!client) return;
  await client.quit();
  client = undefined;
}
