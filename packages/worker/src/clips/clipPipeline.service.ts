import { Inject, Injectable, Logger } from '@nestjs/common';
import { enqueueClipStage, type ClipQueuePayload } from '@youtube-automation/core';
import { backoffFor, CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from './clipConfig.js';
import { ClipJobStore, RUNNING_STATUS, type JobStage, type LeanClipJob } from './clipJobStore.js';
import { errorMessage, isNonRetryable, truncateMessage } from './errors.js';
import { DelayedEnqueuer, LivenessService, type TaskLiveness } from './liveness.js';
import { IngestStage, SelectStage, TranscribeStage } from './stages/jobStages.js';
import { RenderStage, UploadStage } from './stages/clipStages.js';

interface JobStageExecutor {
  execute(job: LeanClipJob, live: TaskLiveness): Promise<void>;
}

/** Routes clip-queue messages to stage processors; owns job-level retry policy. Never throws. */
@Injectable()
export class ClipPipelineService {
  private readonly logger = new Logger(ClipPipelineService.name);
  private readonly jobStages: Record<JobStage, JobStageExecutor>;

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(LivenessService) private readonly liveness: LivenessService,
    @Inject(DelayedEnqueuer) private readonly delayed: DelayedEnqueuer,
    @Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig,
    @Inject(IngestStage) ingest: IngestStage,
    @Inject(TranscribeStage) transcribe: TranscribeStage,
    @Inject(SelectStage) select: SelectStage,
    @Inject(RenderStage) private readonly render: RenderStage,
    @Inject(UploadStage) private readonly upload: UploadStage,
  ) {
    this.jobStages = { ingest, transcribe, select };
  }

  async handle(payload: ClipQueuePayload): Promise<void> {
    try {
      if (!payload || typeof payload.jobId !== 'string') {
        this.logger.error(`Dropping malformed clip message: ${JSON.stringify(payload)}`);
        return;
      }
      switch (payload.stage) {
        case 'ingest':
        case 'transcribe':
        case 'select':
          return await this.runJobStage(payload.stage, payload);
        case 'render':
        case 'upload':
          if (!Number.isInteger(payload.clipIndex)) {
            this.logger.error(`Dropping ${payload.stage} message without clipIndex for job ${payload.jobId}`);
            return;
          }
          return payload.stage === 'render' ? await this.render.run(payload) : await this.upload.run(payload);
        default:
          this.logger.error(`Dropping message with unknown stage: ${JSON.stringify(payload)}`);
      }
    } catch (err) {
      // Only infrastructure errors (Mongo/Redis down) reach here; reconciliation recovers the work.
      this.logger.error(`Unhandled error in clip stage "${payload?.stage}" for job ${payload?.jobId}: ${errorMessage(err)}`);
    }
  }

  private async runJobStage(stage: JobStage, payload: ClipQueuePayload): Promise<void> {
    const { jobId } = payload;
    const job = await this.store.claimJobStage(jobId, stage);
    if (!job) {
      this.logger.debug(`Skipping ${stage} for job ${jobId}: not claimable (duplicate, in progress elsewhere, moved on, or deleted)`);
      return;
    }

    const live = this.liveness.start(jobId, { stage, whileStatus: RUNNING_STATUS[stage] });
    try {
      await this.jobStages[stage].execute(job, live);
    } catch (err) {
      await live.stop(); // no late heartbeat may re-take the lease after failJobStage releases it
      const message = truncateMessage(errorMessage(err));
      const retryable = !isNonRetryable(err);
      const outcome = await this.store.failJobStage(jobId, stage, message, retryable);
      if (!outcome) return;
      if (outcome.final) {
        this.logger.error(
          `Job ${jobId} failed at "${stage}" (${retryable ? `after ${outcome.attempts} attempts` : 'not retryable'}): ${message}`,
        );
        return;
      }
      const delay = backoffFor(this.config.jobRetryBackoffMs, outcome.attempts);
      this.logger.warn(
        `Stage "${stage}" failed for job ${jobId} (attempt ${outcome.attempts}/${outcome.maxRetries}); retrying in ${delay}ms: ${message}`,
      );
      this.delayed.schedule({ jobId, stage, attempt: payload.attempt + 1 }, delay);
    } finally {
      await live.stop();
    }
  }

  /**
   * Shutdown hit the grace period with this task still running: hand its
   * claim back and re-queue it, so the next worker picks it up immediately
   * instead of waiting for the reconciliation sweep.
   */
  async abandon(payload: ClipQueuePayload): Promise<void> {
    const { jobId, stage, clipIndex } = payload;
    try {
      if (stage === 'render') await this.store.releaseClip(jobId, clipIndex!, 'rendering', 'pending');
      else if (stage === 'upload') await this.store.releaseClip(jobId, clipIndex!, 'uploading', 'approved');
      else await this.store.releaseJobLease(jobId, stage);
      await enqueueClipStage({ ...payload, attempt: payload.attempt });
      this.logger.warn(`Abandoned in-flight ${stage} for job ${jobId}${clipIndex !== undefined ? `#${clipIndex}` : ''} — re-queued`);
    } catch (err) {
      this.logger.error(`Failed to abandon ${stage} for job ${jobId}: ${errorMessage(err)} (reconciliation will recover it)`);
    }
  }
}
