import { Inject, Injectable, Logger } from '@nestjs/common';
import { enqueueClipStage, enqueueClipStages, type ClipQueuePayload } from '@youtube-automation/core';
import { CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from './clipConfig.js';
import { ClipJobStore, STATUS_TO_JOB_STAGE } from './clipJobStore.js';
import { errorMessage } from './errors.js';

/**
 * Mongo-driven recovery for the clip pipeline (no extra Redis commands
 * beyond the re-enqueues themselves). A job whose heartbeat is older than
 * the cutoff has no live worker; its outstanding work is re-enqueued and
 * orphaned clips (rendering/uploading) are reset. Duplicate messages are
 * harmless — every stage claim is idempotent.
 *
 * Startup sweep uses the short lease window (any live worker heartbeats
 * every heartbeatMs, so older than leaseMs ⇒ dead); periodic sweeps use
 * staleAfterMs so messages merely waiting in a busy queue aren't duplicated
 * every few minutes.
 */
@Injectable()
export class ClipReconciliationService {
  private readonly logger = new Logger(ClipReconciliationService.name);
  private timer?: NodeJS.Timeout;
  private sweeping = false;

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig,
  ) {}

  start(): void {
    this.sweep(this.config.leaseMs).catch((err) => this.logger.error(`Startup sweep failed: ${errorMessage(err)}`));
    this.timer = setInterval(() => {
      this.sweep(this.config.staleAfterMs).catch((err) => this.logger.error(`Sweep failed: ${errorMessage(err)}`));
    }, this.config.reconcileIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /** Returns the number of messages re-enqueued (exposed for tests). */
  async sweep(staleForMs: number): Promise<number> {
    if (this.sweeping) return 0;
    this.sweeping = true;
    try {
      const cutoff = new Date(Date.now() - staleForMs);
      const stale = await this.store.findStale(cutoff);
      let enqueued = 0;

      for (const found of stale) {
        const jobId = String(found._id);
        const jobStage = STATUS_TO_JOB_STAGE[found.status];
        if (jobStage) {
          this.logger.warn(`Re-enqueueing stale job ${jobId} (status "${found.status}")`);
          await enqueueClipStage({ jobId, stage: jobStage, attempt: (found.retryCount ?? 0) + 1 });
          enqueued++;
        } else {
          const job = await this.store.resetOrphanedClips(jobId, cutoff);
          if (!job || (job.status !== 'rendering' && job.status !== 'ready_for_review')) continue;

          const payloads: ClipQueuePayload[] = [];
          for (const clip of job.clips) {
            if (clip.status === 'pending') payloads.push({ jobId, stage: 'render', clipIndex: clip.index, attempt: clip.attempts + 1 });
            if (clip.status === 'approved') payloads.push({ jobId, stage: 'upload', clipIndex: clip.index, attempt: clip.attempts + 1 });
          }
          if (payloads.length) {
            this.logger.warn(`Re-enqueueing ${payloads.length} clip task(s) for stale job ${jobId}`);
            await enqueueClipStages(payloads);
            enqueued += payloads.length;
          } else if (job.status === 'rendering') {
            // Crash between the last clip finishing and the fan-in update.
            await this.store.tryFinalizeRendering(jobId);
          }
        }
        // Back-date the heartbeat to "just released" — only if still stale —
        // so the next periodic sweep doesn't duplicate these messages again.
        await this.store.markReconciled(jobId, cutoff);
      }
      return enqueued;
    } finally {
      this.sweeping = false;
    }
  }
}
