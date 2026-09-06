import { Injectable, Logger } from '@nestjs/common';
import { VideoJob, enqueueStage, type PipelineStage, type VideoJobStatus } from '@youtube-automation/core';

const SWEEP_INTERVAL_MS = 5 * 60_000; // 5 minutes
const STUCK_THRESHOLD_MS = 10 * 60_000; // 10 minutes in a "_generating" state = probably crashed

/** Maps a stuck "_generating" status back to the stage that needs re-running. */
const STATUS_TO_STAGE: Partial<Record<VideoJobStatus, PipelineStage>> = {
  script_generating: 'script',
  tts_generating: 'tts',
  visuals_generating: 'visual',
  uploading: 'upload',
};

/**
 * A Mongo-only (not Redis) periodic sweep — deliberately avoids adding to
 * the Upstash 10K-commands/day budget. If the worker process crashes mid-
 * stage, the job is left in an "_generating" status with nothing left to pop
 * it off the (now-empty) queue; this sweep finds and re-enqueues it.
 */
@Injectable()
export class ReconciliationService {
  private readonly logger = new Logger(ReconciliationService.name);
  private timer?: NodeJS.Timeout;

  start(): void {
    this.timer = setInterval(() => {
      this.sweep().catch((err) => this.logger.error(`Reconciliation sweep failed: ${err}`));
    }, SWEEP_INTERVAL_MS);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  private async sweep(): Promise<void> {
    const cutoff = new Date(Date.now() - STUCK_THRESHOLD_MS);
    const stuckStatuses = Object.keys(STATUS_TO_STAGE) as VideoJobStatus[];

    const stuckJobs = await VideoJob.find({
      status: { $in: stuckStatuses },
      updatedAt: { $lt: cutoff },
    }).exec();

    for (const job of stuckJobs) {
      const stage = STATUS_TO_STAGE[job.status as VideoJobStatus];
      if (!stage) continue;
      this.logger.warn(`Re-enqueueing stuck job ${job.id} (status "${job.status}" for >10min)`);
      await enqueueStage({ jobId: job.id, stage, attempt: (job.retryCount ?? 0) + 1 });
    }
  }
}
