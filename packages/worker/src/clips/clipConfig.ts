/**
 * Timing knobs for the clip pipeline. Injected (CLIP_PIPELINE_CONFIG) so
 * tests can shrink them; production uses DEFAULT_CLIP_PIPELINE_CONFIG.
 *
 * Liveness model — one timestamp, `progress.updatedAt`, on the JOB:
 *  - Every running task (any stage, any clip of the job) touches it every
 *    `heartbeatMs`, plus on throttled progress reports.
 *  - Job-level stages (ingest/transcribe/select) are claimed with a LEASE:
 *    a claim succeeds only if the heartbeat is older than `leaseMs`, so a
 *    duplicate message can't start a second download/transcription of a job
 *    that's alive. Finishing or failing a stage RELEASES the lease by
 *    back-dating the heartbeat to just past `leaseMs`.
 *  - Reconciliation treats a heartbeat older than `staleAfterMs` as "no
 *    live worker owns this job" and re-enqueues / resets orphaned clips.
 */
export interface ClipPipelineConfig {
  heartbeatMs: number;
  leaseMs: number;
  staleAfterMs: number;
  /** Progress writes to Mongo are throttled to at most one per this interval. */
  progressThrottleMs: number;
  /** Backoff before retry N (1-based) of a job-level stage; last value repeats. */
  jobRetryBackoffMs: number[];
  /** Backoff before retry N of a per-clip stage (render/upload). */
  clipRetryBackoffMs: number[];
  /** Total attempts for a per-clip stage before it is marked *_failed. */
  maxClipAttempts: number;
  reconcileIntervalMs: number;
  /** How long shutdown waits for in-flight clip tasks before abandoning (and re-queueing) them. */
  shutdownGraceMs: number;
}

export const DEFAULT_CLIP_PIPELINE_CONFIG: ClipPipelineConfig = {
  heartbeatMs: 20_000,
  leaseMs: 90_000,
  staleAfterMs: 10 * 60_000,
  progressThrottleMs: 2_000,
  jobRetryBackoffMs: [5_000, 30_000, 120_000],
  clipRetryBackoffMs: [10_000, 60_000],
  maxClipAttempts: 3,
  reconcileIntervalMs: 2 * 60_000,
  shutdownGraceMs: 60_000,
};

export const CLIP_PIPELINE_CONFIG = Symbol('CLIP_PIPELINE_CONFIG');

export function backoffFor(schedule: number[], attempt: number): number {
  return schedule[Math.min(Math.max(attempt, 1) - 1, schedule.length - 1)];
}
