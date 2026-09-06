import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Logger } from '@nestjs/common';
import { connectMongo, dequeueStage } from '@youtube-automation/core';
import { WorkerModule } from './worker.module.js';
import { PipelineService } from './pipeline.js';
import { ReconciliationService } from './reconciliation.service.js';

const logger = new Logger('WorkerBootstrap');

async function bootstrap() {
  await connectMongo();

  // Standalone Nest application context — DI without an HTTP listener, so
  // the worker shares the exact same service/module structure as the API
  // server without needing Express at all.
  const app = await NestFactory.createApplicationContext(WorkerModule);

  const pipeline = app.get(PipelineService);
  const reconciliation = app.get(ReconciliationService);
  reconciliation.start();

  logger.log('Worker started — waiting for pipeline jobs...');

  let running = true;
  const shutdown = () => {
    logger.log('Shutting down worker...');
    running = false;
    reconciliation.stop();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Single-consumer BRPOP loop. One Redis command per iteration whether it
  // times out or returns a job — see packages/core queue/pipelineQueue.ts.
  while (running) {
    const payload = await dequeueStage();
    if (!payload) continue; // timed out, loop again
    logger.log(`Dequeued stage "${payload.stage}" for job ${payload.jobId} (attempt ${payload.attempt})`);
    await pipeline.handle(payload);
  }

  await app.close();
}

bootstrap().catch((err) => {
  console.error('Worker crashed:', err);
  process.exit(1);
});
