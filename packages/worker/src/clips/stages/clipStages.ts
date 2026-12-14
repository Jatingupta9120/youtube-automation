import { Inject, Injectable, Logger } from '@nestjs/common';
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureDir, loadEnv, mediaPaths, type ClipQueuePayload, type StoredAsset } from '@youtube-automation/core';
import { backoffFor, CLIP_PIPELINE_CONFIG, type ClipPipelineConfig } from '../clipConfig.js';
import { CLIP_PROVIDERS, type ClipProviderRegistry } from '../clipProviders.js';
import { ClipJobStore } from '../clipJobStore.js';
import { ClipSourceResolver } from '../clipSource.js';
import { errorMessage, isNonRetryable, NonRetryableError, truncateMessage } from '../errors.js';
import { DelayedEnqueuer, LivenessService } from '../liveness.js';
import { buildShortsMetadata } from '../shortsMetadata.js';
import { readTranscript, wordsBetween } from '../transcripts.js';
import { YoutubeClient } from '../../youtube/client.js';

const pad2 = (n: number) => String(n + 1).padStart(2, '0');

/**
 * render (one message per clip). Claim is idempotent (pending|render_failed
 * → rendering in one conditional update), a failing clip never fails the
 * job, and every terminal outcome runs the race-safe fan-in.
 */
@Injectable()
export class RenderStage {
  private readonly logger = new Logger(RenderStage.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry,
    @Inject(LivenessService) private readonly liveness: LivenessService,
    @Inject(DelayedEnqueuer) private readonly delayed: DelayedEnqueuer,
    @Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig,
    @Inject(ClipSourceResolver) private readonly sources: ClipSourceResolver,
  ) {}

  async run(payload: ClipQueuePayload): Promise<void> {
    const { jobId } = payload;
    const index = payload.clipIndex!;
    const claimed = await this.store.claimClip(jobId, index, ['pending', 'render_failed'], 'rendering');
    if (!claimed) {
      this.logger.debug(`Skipping render ${jobId}#${index}: not claimable (duplicate, done, or job gone)`);
      return;
    }
    const { job, clip } = claimed;
    const total = job.clips.length;
    const live = this.liveness.start(jobId, {
      stage: 'render',
      whileStatus: 'rendering',
      reportPercent: false,
      formatMessage: (p, m) => `Clip ${index + 1}/${total}: ${m ?? 'rendering'} (${Math.round(p)}%)`,
    });
    const clipWork = join(mediaPaths.workDir(jobId), `clip-${pad2(index)}`);
    let terminal = true;

    try {
      if (!job.transcript?.path) throw new NonRetryableError('Job has no transcript');
      const transcript = await readTranscript(job.transcript.path);

      await rm(clipWork, { recursive: true, force: true });
      await ensureDir(clipWork);

      // Smart URL fetch: the file may be just this clip's section, starting at offsetSec.
      const media = await this.sources.forClip(job, clip.startSec, clip.endSec, live.onProgress);
      const local = (t: number) => Math.max(0, t - media.offsetSec);

      const renderer = this.providers.renderer(job.providerConfig.renderer);
      this.logger.log(`Rendering clip ${index + 1}/${total} of job ${jobId} via ${renderer.name}`);
      const result = await renderer.render({
        sourcePath: media.path,
        startSec: local(clip.startSec),
        endSec: local(clip.endSec),
        words: wordsBetween(transcript, clip.startSec, clip.endSec).map((w) => ({ ...w, start: local(w.start), end: local(w.end) })),
        hook: clip.hook || undefined,
        showHook: job.settings.showHook,
        captionStyle: job.settings.captionStyle,
        zoomIntensity: job.settings.zoomIntensity,
        emphasisTimes: (clip.emphasisTimes ?? []).map(local),
        outPath: join(clipWork, 'reel.mp4'),
        thumbnailPath: join(clipWork, 'thumb.jpg'),
        workDir: clipWork,
        onProgress: live.onProgress,
      });

      const storage = this.providers.storage(job.providerConfig.storage);
      const video = await storage.put(result.outPath, mediaPaths.clipKey(jobId, index, 'mp4'), 'video/mp4');
      let thumbnail: StoredAsset | undefined;
      try {
        thumbnail = await storage.put(result.thumbnailPath, mediaPaths.clipKey(jobId, index, 'jpg'), 'image/jpeg');
      } catch (err) {
        // A missing thumbnail is cosmetic — never fail a good render over it.
        this.logger.warn(`Thumbnail store failed for ${jobId}#${index}: ${errorMessage(err)}`);
      }

      const applied = await this.store.completeClip(jobId, index, 'rendering', 'rendered', {
        video,
        thumbnail,
        durationSec: result.durationSec,
        layout: result.layout,
        attempts: 0,
      });
      if (!applied) this.logger.warn(`Clip ${jobId}#${index} was reassigned while rendering; result kept at its storage key`);
    } catch (err) {
      await live.stop();
      const message = truncateMessage(errorMessage(err));
      const outcome = await this.store.failClipAttempt(jobId, index, {
        running: 'rendering',
        retryStatus: 'pending',
        failedStatus: 'render_failed',
        attemptsBefore: clip.attempts ?? 0,
        retryable: !isNonRetryable(err),
        message,
      });
      if (outcome.applied && !outcome.final) {
        terminal = false;
        const delay = backoffFor(this.config.clipRetryBackoffMs, outcome.attempts);
        this.logger.warn(`Render ${jobId}#${index} failed (attempt ${outcome.attempts}); retrying in ${delay}ms: ${message}`);
        this.delayed.schedule({ jobId, stage: 'render', clipIndex: index, attempt: payload.attempt + 1 }, delay);
      } else if (!outcome.applied) {
        terminal = false; // someone else owns the clip now (abandoned/reset) — their run does the fan-in
        this.logger.warn(`Render ${jobId}#${index} errored after the clip was reassigned; discarding: ${message}`);
      } else {
        this.logger.error(`Render ${jobId}#${index} failed permanently after ${outcome.attempts} attempt(s): ${message}`);
      }
    } finally {
      await live.stop();
      await rm(clipWork, { recursive: true, force: true }).catch(() => undefined);
    }

    if (terminal) await this.fanIn(jobId);
  }

  private async fanIn(jobId: string): Promise<void> {
    const outcome = await this.store.tryFinalizeRendering(jobId);
    if (outcome === 'ready_for_review') {
      this.logger.log(`Job ${jobId}: all clips rendered — ready for review`);
      // Source + transcript stay for re-renders; scratch goes.
      await rm(mediaPaths.workDir(jobId), { recursive: true, force: true }).catch(() => undefined);
      return;
    }
    if (outcome === 'failed') {
      this.logger.error(`Job ${jobId}: every clip failed to render`);
      return;
    }
    const job = await this.store.get(jobId);
    if (!job || job.status !== 'rendering' || job.clips.length === 0) return;
    const done = job.clips.filter((c) => c.status !== 'pending' && c.status !== 'rendering').length;
    await this.store.setProgress(jobId, {
      stage: 'render',
      percent: (done / job.clips.length) * 100,
      message: `Rendered ${done}/${job.clips.length} clips`,
    });
  }
}

/** upload (one message per approved clip) → YouTube Shorts. */
@Injectable()
export class UploadStage {
  private readonly logger = new Logger(UploadStage.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry,
    @Inject(LivenessService) private readonly liveness: LivenessService,
    @Inject(DelayedEnqueuer) private readonly delayed: DelayedEnqueuer,
    @Inject(YoutubeClient) private readonly youtube: YoutubeClient,
    @Inject(CLIP_PIPELINE_CONFIG) private readonly config: ClipPipelineConfig,
  ) {}

  async run(payload: ClipQueuePayload): Promise<void> {
    const { jobId } = payload;
    const index = payload.clipIndex!;
    const claimed = await this.store.claimClip(jobId, index, ['approved'], 'uploading');
    if (!claimed) {
      this.logger.debug(`Skipping upload ${jobId}#${index}: clip is not approved (duplicate or not reviewed)`);
      return;
    }
    const { job, clip } = claimed;
    const live = this.liveness.start(jobId, { stage: 'upload', reportPercent: false });

    try {
      if (!clip.video) throw new NonRetryableError('Clip has no rendered video to upload');
      const storage = this.providers.storage(job.providerConfig.storage);
      const body = await storage.openRead(clip.video);
      const meta = buildShortsMetadata(clip, loadEnv().YOUTUBE_DEFAULT_PRIVACY);
      this.logger.log(`Uploading clip ${index + 1} of job ${jobId} to YouTube as "${meta.title}"`);
      const { videoId } = await this.youtube.uploadStream({ ...meta, body });

      const applied = await this.store.completeClip(jobId, index, 'uploading', 'uploaded', {
        youtube: { videoId, uploadedAt: new Date() },
        attempts: 0,
      });
      if (!applied) this.logger.warn(`Clip ${jobId}#${index} uploaded as ${videoId} but was reassigned meanwhile`);
    } catch (err) {
      await live.stop();
      const message = truncateMessage(errorMessage(err));
      const outcome = await this.store.failClipAttempt(jobId, index, {
        running: 'uploading',
        retryStatus: 'approved',
        failedStatus: 'upload_failed',
        attemptsBefore: clip.attempts ?? 0,
        retryable: !isNonRetryable(err),
        message,
      });
      if (outcome.applied && !outcome.final) {
        const delay = backoffFor(this.config.clipRetryBackoffMs, outcome.attempts);
        this.logger.warn(`Upload ${jobId}#${index} failed (attempt ${outcome.attempts}); retrying in ${delay}ms: ${message}`);
        this.delayed.schedule({ jobId, stage: 'upload', clipIndex: index, attempt: payload.attempt + 1 }, delay);
      } else if (!outcome.applied) {
        this.logger.warn(`Upload ${jobId}#${index} errored after the clip was reassigned; discarding: ${message}`);
      } else {
        this.logger.error(`Upload ${jobId}#${index} failed permanently after ${outcome.attempts} attempt(s): ${message}`);
      }
    } finally {
      await live.stop();
    }
  }
}
