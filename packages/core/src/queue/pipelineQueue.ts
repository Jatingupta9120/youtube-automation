import { getRedisClient } from './client.js';
import { loadEnv } from '../config/env.js';
import { PIPELINE_QUEUE_KEY, type QueuePayload } from '../types/queuePayload.js';

/** Enqueue a pipeline stage for a job. One LPUSH = one Redis command. */
export async function enqueueStage(payload: QueuePayload): Promise<void> {
  const redis = getRedisClient();
  await redis.lpush(PIPELINE_QUEUE_KEY, JSON.stringify(payload));
}

/**
 * Blocks until a stage is available or the timeout elapses, returning null
 * on timeout (caller should loop). One BRPOP = one Redis command per call,
 * whether it times out or returns data — keep QUEUE_BLOCK_TIMEOUT_SEC high
 * enough that idle polling doesn't eat the Upstash daily command budget.
 */
export async function dequeueStage(): Promise<QueuePayload | null> {
  const redis = getRedisClient();
  const env = loadEnv();
  const result = await redis.brpop(PIPELINE_QUEUE_KEY, env.QUEUE_BLOCK_TIMEOUT_SEC);
  if (!result) return null;
  const [, raw] = result;
  return JSON.parse(raw) as QueuePayload;
}
