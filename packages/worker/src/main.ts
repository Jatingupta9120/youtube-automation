import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import type { Redis } from 'ioredis';
import {
  PIPELINE_QUEUE_KEY,
  closeRedisClient,
  connectMongo,
  createBlockingRedisClient,
  disconnectMongo,
  ensureDir,
  loadEnv,
  mediaPaths,
  type QueuePayload,
} from '@youtube-automation/core';
import { WorkerModule } from './worker.module.js';
import { PipelineService } from './pipeline.js';
import { ReconciliationService } from './reconciliation.service.js';
import { ClipPipelineService } from './clips/clipPipeline.service.js';
import { ClipReconciliationService } from './clips/clipReconciliation.service.js';
import { ClipQueueConsumer } from './clips/clipQueueConsumer.js';
import { DelayedEnqueuer } from './clips/liveness.js';
import { CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from './clips/clipConfig.js';

const logger = new Logger('WorkerBootstrap');

/**
 * Topic pipeline consumer — sequential, as before, but now on its OWN
 * blocking connection. (It used to BRPOP on the shared client, which made
 * every LPUSH from the same process wait behind the blocking pop.)
 */
async function runTopicPipelineLoop(conn: Redis, pipeline: PipelineService, isRunning: () => boolean) {
  const timeoutSec = loadEnv().QUEUE_BLOCK_TIMEOUT_SEC;
  while (isRunning()) {
    let raw: [string, string] | null;
    try {
      raw = await conn.brpop(PIPELINE_QUEUE_KEY, timeoutSec);
    } catch (err) {
      if (!isRunning()) break;
      logger.error(`Topic pipeline dequeue failed: ${err instanceof Error ? err.message : err} — retrying in 2s`);
      await new Promise((r) => setTimeout(r, 2_000));
      continue;
    }
    if (!raw) continue;
    let payload: QueuePayload;
    try {
      payload = JSON.parse(raw[1]) as QueuePayload;
    } catch {
      logger.error(`Dropping malformed topic pipeline message: ${raw[1].slice(0, 200)}`);
      continue;
    }
    logger.log(`Dequeued stage "${payload.stage}" for job ${payload.jobId} (attempt ${payload.attempt})`);
    await pipeline.handle(payload);
  }
}

async function bootstrap() {
  const env = loadEnv();
  await connectMongo();
  await ensureDir(mediaPaths.root());

  // Standalone Nest application context — DI without an HTTP listener.
  const app = await NestFactory.createApplicationContext(WorkerModule);

  const pipeline = app.get(PipelineService);
  const reconciliation = app.get(ReconciliationService);
  const clipPipeline = app.get(ClipPipelineService);
  const clipReconciliation = app.get(ClipReconciliationService);
  const delayed = app.get(DelayedEnqueuer);
  const clipConfig = app.get<ClipPipelineConfig>(CLIP_PIPELINE_CONFIG);

  reconciliation.start();
  clipReconciliation.start();

  let running = true;
  const topicConn = createBlockingRedisClient();
  const topicLoop = runTopicPipelineLoop(topicConn, pipeline, () => running);

  const clipConsumer = new ClipQueueConsumer(clipPipeline, env.CLIP_WORKER_CONCURRENCY);
  clipConsumer.start();

  logger.log('Worker started — consuming topic pipeline + clip pipeline queues');

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) {
      logger.warn(`${signal} again — forcing exit`);
      process.exit(1);
    }
    shuttingDown = true;
    running = false;
    logger.log(`${signal} received — shutting down worker...`);

    reconciliation.stop();
    clipReconciliation.stop();
    topicConn.disconnect();

    const abandoned = await clipConsumer.stop(clipConfig.shutdownGraceMs);
    for (const payload of abandoned) await clipPipeline.abandon(payload);
    await delayed.flush();

    await topicLoop.catch(() => undefined);
    await app.close();
    await closeRedisClient();
    await disconnectMongo();
    logger.log('Worker stopped');
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

bootstrap().catch((err) => {
  console.error('Worker crashed:', err);
  process.exit(1);
});
