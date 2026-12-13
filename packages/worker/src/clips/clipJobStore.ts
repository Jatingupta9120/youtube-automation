import { Inject, Injectable } from '@nestjs/common';
import {
  ClipJob,
  type ClipJobProgress,
  type ClipJobSettings,
  type ClipJobStatus,
  type ClipReview,
  type ClipStatus,
  type ReelLayout,
  type SourceInfo,
  type StoredAsset,
} from '@youtube-automation/core';
import { CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from './clipConfig.js';

// ---------------------------------------------------------------------------
// Lean (plain-object) shapes returned by the store. Mongoose's inferred
// document types are awkward for nested subdocument arrays, and every read
// here is lean anyway.
// ---------------------------------------------------------------------------

export interface LeanClip {
  index: number;
  status: ClipStatus;
  startSec: number;
  endSec: number;
  title: string;
  hook: string;
  reason: string;
  score: number;
  hashtags: string[];
  emphasisTimes: number[];
  attempts: number;
  durationSec?: number;
  layout?: ReelLayout;
  video?: StoredAsset;
  thumbnail?: StoredAsset;
  review?: ClipReview;
  youtube?: { videoId?: string; uploadedAt?: Date };
  error?: { message?: string; at?: Date };
}

export interface LeanClipJob {
  _id: unknown;
  /** Owner in APP_MODE=saas; absent for local jobs. */
  userId?: unknown;
  status: ClipJobStatus;
  source: SourceInfo;
  settings: ClipJobSettings;
  providerConfig: { transcription: string; highlight: string; renderer: string; storage: string };
  transcript?: { path?: string; language?: string; wordCount?: number; provider?: string; generatedAt?: Date };
  clips: LeanClip[];
  progress?: ClipJobProgress;
  error?: { stage?: string; message?: string; attempts?: number; lastAttemptAt?: Date };
  retryCount: number;
  maxRetries: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export type JobStage = 'ingest' | 'transcribe' | 'select';

/** Status a job is in while (waiting for or) running each job-level stage. */
export const RUNNING_STATUS: Record<JobStage, ClipJobStatus> = {
  ingest: 'ingesting',
  transcribe: 'transcribing',
  select: 'selecting',
};

/** Reverse map used by reconciliation. */
export const STATUS_TO_JOB_STAGE: Partial<Record<ClipJobStatus, JobStage>> = {
  queued: 'ingest',
  ingesting: 'ingest',
  transcribing: 'transcribe',
  selecting: 'select',
};

/** Job statuses in which per-clip work (render / upload) may run. */
const CLIP_WORK_JOB_STATUSES: ClipJobStatus[] = ['rendering', 'ready_for_review'];

/** Clip statuses that mean "render still outstanding". */
const RENDER_OUTSTANDING: ClipStatus[] = ['pending', 'rendering'];

export interface ClipFailureOutcome {
  /** false if the clip was no longer in the expected running status (someone else moved it). */
  applied: boolean;
  final: boolean;
  attempts: number;
}

export interface JobFailureOutcome {
  final: boolean;
  attempts: number;
  maxRetries: number;
}

/**
 * Every multi-writer transition is a SINGLE conditional Mongo update, so
 * correctness under concurrency (several worker slots, several worker
 * processes, duplicate queue messages) comes from MongoDB's per-document
 * atomicity — no in-process locks.
 */
@Injectable()
export class ClipJobStore {
  constructor(@Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig) {}

  /** A heartbeat value that is already outside the lease window (= lease released), but recent for reconciliation. */
  private releasedHeartbeat(): Date {
    return new Date(Date.now() - this.config.leaseMs - 1_000);
  }

  private leaseFreeFilter() {
    const cutoff = new Date(Date.now() - this.config.leaseMs);
    return { $or: [{ 'progress.updatedAt': null }, { 'progress.updatedAt': { $lt: cutoff } }] };
  }

  async get(jobId: string): Promise<LeanClipJob | null> {
    return (await ClipJob.findById(jobId).lean().exec()) as unknown as LeanClipJob | null;
  }

  // -------------------------------------------------------------------------
  // Liveness / progress
  // -------------------------------------------------------------------------

  /**
   * `whileStatus` guards the write: a heartbeat/progress write that lands
   * after the task's stage already completed (status moved on) must not
   * refresh the heartbeat — that would look like a held lease and block the
   * next stage's claim.
   */
  async heartbeat(jobId: string, whileStatus?: ClipJobStatus): Promise<void> {
    await ClipJob.updateOne(
      { _id: jobId, ...(whileStatus ? { status: whileStatus } : {}) },
      { $set: { 'progress.updatedAt': new Date() } },
    ).exec();
  }

  /** Sets only the provided fields, so a per-clip message never clobbers the overall percent. */
  async setProgress(
    jobId: string,
    progress: { stage?: string; percent?: number; message?: string },
    whileStatus?: ClipJobStatus,
  ): Promise<void> {
    const $set: Record<string, unknown> = { 'progress.updatedAt': new Date() };
    if (progress.stage !== undefined) $set['progress.stage'] = progress.stage;
    if (progress.percent !== undefined) $set['progress.percent'] = Math.max(0, Math.min(100, Math.round(progress.percent)));
    if (progress.message !== undefined) $set['progress.message'] = progress.message;
    await ClipJob.updateOne({ _id: jobId, ...(whileStatus ? { status: whileStatus } : {}) }, { $set }).exec();
  }

  // -------------------------------------------------------------------------
  // Job-level stages (ingest / transcribe / select) — lease-guarded
  // -------------------------------------------------------------------------

  /**
   * Claims a job-level stage. Succeeds only when the job is in that stage's
   * status AND nobody holds the lease (heartbeat older than leaseMs). A
   * 'queued' job is always claimable by ingest. Returns null when the
   * message is a duplicate / stale / the job moved on or was deleted.
   */
  async claimJobStage(jobId: string, stage: JobStage): Promise<LeanClipJob | null> {
    const running = RUNNING_STATUS[stage];
    const claimable: Record<string, unknown>[] = [{ status: running, ...this.leaseFreeFilter() }];
    if (stage === 'ingest') claimable.push({ status: 'queued' });

    return (await ClipJob.findOneAndUpdate(
      { _id: jobId, $or: claimable },
      {
        $set: {
          status: running,
          progress: { stage, percent: 0, message: 'Starting', updatedAt: new Date() },
        },
      },
      { new: true },
    )
      .lean()
      .exec()) as unknown as LeanClipJob | null;
  }

  /**
   * Finishes a job-level stage: moves to the next status, writes the stage's
   * results, resets the per-stage retry counter and releases the lease so the
   * next stage's message can claim immediately. False = job left the stage
   * meanwhile (cancelled/deleted) — caller must NOT enqueue the next stage.
   */
  async completeJobStage(
    jobId: string,
    stage: JobStage,
    next: { status: ClipJobStatus; progressStage: string; message: string },
    fields: Record<string, unknown>,
  ): Promise<boolean> {
    const res = await ClipJob.updateOne(
      { _id: jobId, status: RUNNING_STATUS[stage] },
      {
        $set: {
          ...fields,
          status: next.status,
          retryCount: 0,
          progress: {
            stage: next.progressStage,
            percent: 0,
            message: next.message,
            updatedAt: next.status === 'rendering' ? new Date() : this.releasedHeartbeat(),
          },
        },
        $unset: { error: 1 },
      },
    ).exec();
    return res.modifiedCount === 1;
  }

  /** Records a failed job-level attempt; marks the job failed when final. Null = job no longer in this stage. */
  async failJobStage(
    jobId: string,
    stage: JobStage,
    message: string,
    retryable: boolean,
  ): Promise<JobFailureOutcome | null> {
    const running = RUNNING_STATUS[stage];
    const now = new Date();
    const doc = (await ClipJob.findOneAndUpdate(
      { _id: jobId, status: running },
      {
        $inc: { retryCount: 1 },
        $set: {
          'error.stage': stage,
          'error.message': message,
          'error.lastAttemptAt': now,
          'progress.message': `Attempt failed: ${message.slice(0, 200)}`,
          // Release the lease so the scheduled retry can claim right away.
          'progress.updatedAt': this.releasedHeartbeat(),
        },
      },
      { new: true },
    )
      .lean()
      .exec()) as unknown as LeanClipJob | null;
    if (!doc) return null;

    const attempts = doc.retryCount ?? 1;
    const maxRetries = doc.maxRetries ?? 3;
    const final = !retryable || attempts >= maxRetries;
    await ClipJob.updateOne(
      { _id: jobId, status: running },
      {
        $set: {
          'error.attempts': attempts,
          ...(final ? { status: 'failed', 'progress.message': `Failed: ${message.slice(0, 200)}` } : {}),
        },
      },
    ).exec();
    return { final, attempts, maxRetries };
  }

  /** Used on shutdown for an in-flight job-level stage: let the next worker claim it without waiting for the lease. */
  async releaseJobLease(jobId: string, stage: JobStage): Promise<void> {
    await ClipJob.updateOne(
      { _id: jobId, status: RUNNING_STATUS[stage] },
      { $set: { 'progress.updatedAt': this.releasedHeartbeat() } },
    ).exec();
  }

  async failJob(jobId: string, stage: string, message: string): Promise<void> {
    await ClipJob.updateOne(
      { _id: jobId, status: { $nin: ['failed', 'cancelled'] } },
      {
        $set: {
          status: 'failed',
          'error.stage': stage,
          'error.message': message,
          'error.lastAttemptAt': new Date(),
          'progress.message': `Failed: ${message.slice(0, 200)}`,
          'progress.updatedAt': new Date(),
        },
      },
    ).exec();
  }

  /** Persists the source path as soon as an upload is moved, so a retry knows where the file went. */
  async setSourcePath(jobId: string, localPath: string): Promise<void> {
    await ClipJob.updateOne({ _id: jobId }, { $set: { 'source.localPath': localPath } }).exec();
  }

  // -------------------------------------------------------------------------
  // Per-clip stages (render / upload) — status-guarded, idempotent
  // -------------------------------------------------------------------------

  /**
   * Atomically moves clip `index` from one of `from` to `to`. The positional
   * `$` resolves to the element matched by $elemMatch, so the check and the
   * write are one operation: of N duplicate messages exactly one wins.
   */
  async claimClip(
    jobId: string,
    index: number,
    from: ClipStatus[],
    to: ClipStatus,
  ): Promise<{ job: LeanClipJob; clip: LeanClip } | null> {
    const job = (await ClipJob.findOneAndUpdate(
      {
        _id: jobId,
        status: { $in: CLIP_WORK_JOB_STATUSES },
        clips: { $elemMatch: { index, status: { $in: from } } },
      },
      { $set: { 'clips.$.status': to, 'progress.updatedAt': new Date() } },
      { new: true },
    )
      .lean()
      .exec()) as unknown as LeanClipJob | null;
    if (!job) return null;
    const clip = job.clips.find((c) => c.index === index);
    return clip ? { job, clip } : null;
  }

  /** Completes a clip stage; only applies if the clip is still in `expected` (we own it). */
  async completeClip(
    jobId: string,
    index: number,
    expected: ClipStatus,
    to: ClipStatus,
    fields: Partial<Record<keyof LeanClip, unknown>>,
  ): Promise<boolean> {
    const $set: Record<string, unknown> = { 'clips.$.status': to, 'progress.updatedAt': new Date() };
    for (const [k, v] of Object.entries(fields)) $set[`clips.$.${k}`] = v;
    const res = await ClipJob.updateOne(
      { _id: jobId, clips: { $elemMatch: { index, status: expected } } },
      { $set, $unset: { 'clips.$.error': 1 } },
    ).exec();
    return res.modifiedCount === 1;
  }

  /**
   * Records a failed clip attempt. `attemptsBefore` comes from the claim
   * (we own the clip, so nobody else changes it in between). Not final →
   * back to `retryStatus` for a scheduled retry; final → `failedStatus`.
   */
  async failClipAttempt(
    jobId: string,
    index: number,
    opts: {
      running: ClipStatus;
      retryStatus: ClipStatus;
      failedStatus: ClipStatus;
      attemptsBefore: number;
      retryable: boolean;
      message: string;
    },
  ): Promise<ClipFailureOutcome> {
    const attempts = opts.attemptsBefore + 1;
    const final = !opts.retryable || attempts >= this.config.maxClipAttempts;
    const res = await ClipJob.updateOne(
      { _id: jobId, clips: { $elemMatch: { index, status: opts.running } } },
      {
        $set: {
          'clips.$.status': final ? opts.failedStatus : opts.retryStatus,
          'clips.$.attempts': attempts,
          'clips.$.error': { message: opts.message, at: new Date() },
          'progress.updatedAt': new Date(),
        },
      },
    ).exec();
    return { applied: res.modifiedCount === 1, final, attempts };
  }

  /** Shutdown/abandon: hand a clip we own back to the queue-able status. */
  async releaseClip(jobId: string, index: number, from: ClipStatus, to: ClipStatus): Promise<boolean> {
    const res = await ClipJob.updateOne(
      { _id: jobId, clips: { $elemMatch: { index, status: from } } },
      { $set: { 'clips.$.status': to } },
    ).exec();
    return res.modifiedCount === 1;
  }

  /**
   * FAN-IN. Called by every render task after its clip reaches a terminal
   * render state. Each branch is ONE conditional update, so with any number
   * of concurrent finishers exactly one transition happens, and the last
   * finisher (whose write is serialized after all others) always sees the
   * complete picture.
   */
  async tryFinalizeRendering(jobId: string): Promise<'ready_for_review' | 'failed' | null> {
    const now = new Date();
    const ready = await ClipJob.updateOne(
      {
        _id: jobId,
        status: 'rendering',
        'clips.status': { $nin: RENDER_OUTSTANDING },
        // At least one clip that is neither outstanding nor render_failed (rendered / approved / ...).
        clips: { $elemMatch: { status: { $nin: [...RENDER_OUTSTANDING, 'render_failed'] } } },
      },
      {
        $set: {
          status: 'ready_for_review',
          'progress.stage': 'review',
          'progress.percent': 100,
          'progress.message': 'Clips ready for review',
          'progress.updatedAt': now,
        },
      },
    ).exec();
    if (ready.modifiedCount === 1) return 'ready_for_review';

    const allFailed = await ClipJob.updateOne(
      {
        _id: jobId,
        status: 'rendering',
        'clips.0': { $exists: true },
        clips: { $not: { $elemMatch: { status: { $ne: 'render_failed' } } } },
      },
      {
        $set: {
          status: 'failed',
          'error.stage': 'render',
          'error.message': 'Every clip failed to render — see per-clip errors.',
          'error.lastAttemptAt': now,
          'progress.message': 'Failed: every clip failed to render',
          'progress.updatedAt': now,
        },
      },
    ).exec();
    return allFailed.modifiedCount === 1 ? 'failed' : null;
  }

  // -------------------------------------------------------------------------
  // Reconciliation
  // -------------------------------------------------------------------------

  /** Jobs whose heartbeat is older than `cutoff` and that still have outstanding work. */
  async findStale(cutoff: Date): Promise<LeanClipJob[]> {
    return (await ClipJob.find({
      $and: [
        {
          $or: [
            { 'progress.updatedAt': { $lt: cutoff } },
            { 'progress.updatedAt': null, updatedAt: { $lt: cutoff } },
          ],
        },
        {
          $or: [
            { status: { $in: ['queued', 'ingesting', 'transcribing', 'selecting', 'rendering'] } },
            { status: 'ready_for_review', 'clips.status': { $in: ['pending', 'rendering', 'approved', 'uploading'] } },
          ],
        },
      ],
    })
      .lean()
      .exec()) as unknown as LeanClipJob[];
  }

  /**
   * Resets clips orphaned by a dead worker (rendering→pending, uploading→
   * approved) — conditional on the heartbeat STILL being stale, so a worker
   * that came back to life between the find and this update isn't disturbed.
   */
  async resetOrphanedClips(jobId: string, cutoff: Date): Promise<LeanClipJob | null> {
    await ClipJob.updateOne(
      {
        _id: jobId,
        $or: [{ 'progress.updatedAt': { $lt: cutoff } }, { 'progress.updatedAt': null, updatedAt: { $lt: cutoff } }],
      },
      { $set: { 'clips.$[r].status': 'pending', 'clips.$[u].status': 'approved' } },
      { arrayFilters: [{ 'r.status': 'rendering' }, { 'u.status': 'uploading' }] },
    ).exec();
    return this.get(jobId);
  }

  /** Back-dates a still-stale heartbeat to "just released" after a sweep re-enqueued its work. */
  async markReconciled(jobId: string, cutoff: Date): Promise<void> {
    await ClipJob.updateOne(
      {
        _id: jobId,
        $or: [{ 'progress.updatedAt': { $lt: cutoff } }, { 'progress.updatedAt': null }],
      },
      { $set: { 'progress.updatedAt': this.releasedHeartbeat() } },
    ).exec();
  }
}
