import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  enqueueClipStage,
  type ClipJobStatus,
  type ClipQueuePayload,
  type ProgressFn,
} from '@youtube-automation/core';
import { CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from './clipConfig.js';
import { ClipJobStore } from './clipJobStore.js';
import { errorMessage } from './errors.js';

export interface TaskLiveness {
  /** Throttled progress reporter to hand to providers. */
  onProgress: ProgressFn;
  /**
   * Stops heartbeats/progress and WAITS for any write already in flight.
   * Must be awaited before the task records its outcome, so a late write
   * can never land after (and undo) a lease release.
   */
  stop(): Promise<void>;
}

/**
 * Keeps a job's heartbeat fresh while a task runs (so reconciliation and
 * lease checks know it's alive, even if the provider never reports
 * progress), and throttles provider progress callbacks into ≤1 Mongo write
 * per progressThrottleMs. Every write is guarded by `whileStatus`.
 */
@Injectable()
export class LivenessService {
  private readonly logger = new Logger(LivenessService.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig,
  ) {}

  start(
    jobId: string,
    opts: {
      stage: string;
      /** Only write while the job is still in this status. */
      whileStatus?: ClipJobStatus;
      formatMessage?: (percent: number, message?: string) => string;
      reportPercent?: boolean;
    },
  ): TaskLiveness {
    const reportPercent = opts.reportPercent ?? true;
    let lastWrite = 0;
    let inflight: Promise<void> | undefined;
    let stopped = false;

    const swallow = (err: unknown) => this.logger.warn(`Progress write failed for job ${jobId}: ${errorMessage(err)}`);
    const track = (p: Promise<void>) => {
      inflight = p.catch(swallow).finally(() => {
        inflight = undefined;
      });
    };

    const timer = setInterval(() => {
      if (!stopped && !inflight) track(this.store.heartbeat(jobId, opts.whileStatus));
    }, this.config.heartbeatMs);
    timer.unref();

    const onProgress: ProgressFn = (percent, message) => {
      if (stopped || inflight) return;
      const now = Date.now();
      if (now - lastWrite < this.config.progressThrottleMs) return;
      lastWrite = now;
      const safePercent = Number.isFinite(percent) ? percent : 0;
      track(
        this.store.setProgress(
          jobId,
          {
            stage: opts.stage,
            percent: reportPercent ? safePercent : undefined,
            message: opts.formatMessage ? opts.formatMessage(safePercent, message) : message,
          },
          opts.whileStatus,
        ),
      );
    };

    return {
      onProgress,
      stop: async () => {
        stopped = true;
        clearInterval(timer);
        await inflight;
      },
    };
  }
}

/**
 * Backoff retries are in-process timers. On shutdown they're flushed
 * (enqueued immediately) rather than dropped, so nothing depends on the
 * reconciliation sweep to recover them.
 */
@Injectable()
export class DelayedEnqueuer {
  private readonly logger = new Logger(DelayedEnqueuer.name);
  private readonly pending = new Map<NodeJS.Timeout, ClipQueuePayload>();

  schedule(payload: ClipQueuePayload, delayMs: number): void {
    const timer = setTimeout(() => {
      this.pending.delete(timer);
      void this.push(payload);
    }, delayMs);
    this.pending.set(timer, payload);
  }

  async flush(): Promise<void> {
    const payloads = [...this.pending.entries()];
    this.pending.clear();
    await Promise.all(
      payloads.map(([timer, payload]) => {
        clearTimeout(timer);
        return this.push(payload);
      }),
    );
  }

  get size(): number {
    return this.pending.size;
  }

  private push(payload: ClipQueuePayload): Promise<void> {
    return enqueueClipStage(payload).catch((e) =>
      this.logger.error(`Failed to enqueue ${payload.stage} for job ${payload.jobId}: ${errorMessage(e)}`),
    );
  }
}
