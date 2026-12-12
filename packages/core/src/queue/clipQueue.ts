import { Redis } from 'ioredis';
import { getRedisClient } from './client.js';
import { loadEnv } from '../config/env.js';
import { CLIP_QUEUE_KEY, type ClipQueuePayload } from '../types/queuePayload.js';

/** Enqueue a clip-pipeline stage. Uses the shared (non-blocking) client. */
export async function enqueueClipStage(payload: ClipQueuePayload): Promise<void> {
  if ((payload.stage === 'render' || payload.stage === 'upload') && payload.clipIndex === undefined) {
    throw new Error(`Clip stage "${payload.stage}" requires clipIndex`);
  }
  await getRedisClient().lpush(CLIP_QUEUE_KEY, JSON.stringify(payload));
}

/** Enqueue many stages in one round-trip (used for the render fan-out). */
export async function enqueueClipStages(payloads: ClipQueuePayload[]): Promise<void> {
  if (payloads.length === 0) return;
  await getRedisClient().lpush(CLIP_QUEUE_KEY, ...payloads.map((p) => JSON.stringify(p)));
}

/**
 * A DEDICATED connection for blocking pops. BRPOP blocks the whole
 * connection, so it must never share the client used for LPUSH/other
 * commands — otherwise every enqueue waits behind the blocking pop.
 */
export function createBlockingRedisClient(): Redis {
  return new Redis(loadEnv().REDIS_URL, { maxRetriesPerRequest: null });
}

/** Blocks up to QUEUE_BLOCK_TIMEOUT_SEC; returns null on timeout. */
export async function dequeueClipStage(blockingClient: Redis): Promise<ClipQueuePayload | null> {
  const result = await blockingClient.brpop(CLIP_QUEUE_KEY, loadEnv().QUEUE_BLOCK_TIMEOUT_SEC);
  if (!result) return null;
  return JSON.parse(result[1]) as ClipQueuePayload;
}
