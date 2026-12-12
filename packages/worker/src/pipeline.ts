import { Inject, Injectable, Logger } from '@nestjs/common';
import { VideoJob, enqueueStage, type PipelineStage, type QueuePayload } from '@youtube-automation/core';
import { ScriptStageProcessor } from './processors/scriptStage.js';
import { TtsStageProcessor } from './processors/ttsStage.js';
import { VisualStageProcessor } from './processors/visualStage.js';
import { UploadStageProcessor } from './processors/uploadStage.js';

/** The stage each stage advances to on success, once the worker itself owns
 *  enqueueing (nothing here for 'visual' — it deliberately stalls at
 *  ready_for_review; nothing for 'upload' — it's terminal). */
const NEXT_STAGE: Partial<Record<PipelineStage, PipelineStage>> = {
  script: 'tts',
  tts: 'visual',
};

const RETRY_BACKOFF_MS = [5_000, 30_000, 120_000]; // 5s, 30s, 2min

@Injectable()
export class PipelineService {
  private readonly logger = new Logger(PipelineService.name);

  constructor(
    @Inject(ScriptStageProcessor) private readonly scriptStage: ScriptStageProcessor,
    @Inject(TtsStageProcessor) private readonly ttsStage: TtsStageProcessor,
    @Inject(VisualStageProcessor) private readonly visualStage: VisualStageProcessor,
    @Inject(UploadStageProcessor) private readonly uploadStage: UploadStageProcessor,
  ) {}

  async handle(payload: QueuePayload): Promise<void> {
    try {
      await this.runStage(payload.stage, payload.jobId);

      const next = NEXT_STAGE[payload.stage];
      if (next) {
        await enqueueStage({ jobId: payload.jobId, stage: next, attempt: 1 });
      }
    } catch (err) {
      await this.handleFailure(payload, err);
    }
  }

  private async runStage(stage: PipelineStage, jobId: string): Promise<void> {
    switch (stage) {
      case 'script':
        return this.scriptStage.process(jobId);
      case 'tts':
        return this.ttsStage.process(jobId);
      case 'visual':
        return this.visualStage.process(jobId);
      case 'upload':
        return this.uploadStage.process(jobId);
    }
  }

  private async handleFailure(payload: QueuePayload, err: unknown): Promise<void> {
    const message = err instanceof Error ? err.message : String(err);
    this.logger.error(`Stage "${payload.stage}" failed for job ${payload.jobId}: ${message}`);

    const job = await VideoJob.findById(payload.jobId).exec();
    if (!job) return;

    job.retryCount = (job.retryCount ?? 0) + 1;
    job.error = {
      stage: payload.stage,
      message,
      attempts: job.retryCount,
      lastAttemptAt: new Date(),
    };

    const maxRetries = job.maxRetries ?? 3;
    if (job.retryCount >= maxRetries) {
      job.status = 'failed';
      await job.save();
      this.logger.error(`Job ${payload.jobId} exhausted retries at stage "${payload.stage}" — marked failed.`);
      return;
    }

    await job.save();

    const backoffMs = RETRY_BACKOFF_MS[Math.min(job.retryCount - 1, RETRY_BACKOFF_MS.length - 1)];
    this.logger.warn(
      `Retrying job ${payload.jobId} stage "${payload.stage}" in ${backoffMs}ms (attempt ${job.retryCount + 1}/${maxRetries})`,
    );
    setTimeout(() => {
      enqueueStage({ jobId: payload.jobId, stage: payload.stage, attempt: payload.attempt + 1 }).catch((e) =>
        this.logger.error(`Failed to re-enqueue job ${payload.jobId}: ${e}`),
      );
    }, backoffMs);
  }
}
