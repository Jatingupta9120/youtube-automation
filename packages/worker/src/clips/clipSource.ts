import { Inject, Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { access, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ensureDir, mediaPaths, type ProgressFn } from '@youtube-automation/core';
import { CLIP_PROVIDERS, type ClipProviderRegistry } from './clipProviders.js';
import type { LeanClipJob } from './clipJobStore.js';
import { errorMessage, NonRetryableError } from './errors.js';

/** The video file a reel is cut from, and where absolute source time 0 falls in it. */
export interface ClipMedia {
  path: string;
  /** Absolute source second at which this file starts (subtract it from source times). */
  offsetSec: number;
}

/** Seconds fetched either side of a clip, so small re-trims don't need a new download. */
const SECTION_PAD_SEC = 2;
/** A section longer than requested by more than this started at an earlier keyframe. */
const CUT_TOLERANCE_SEC = 0.25;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/**
 * Finds the video for one clip. Full-video sources are used as they are.
 * Audio-only sources (smart URL fetch) get just the clip's section of the
 * video, cached in the job dir; if section download isn't possible, the full
 * video is downloaded once and reused by every clip.
 *
 * Every write goes to a fresh temp dir and is renamed into place, so retries
 * and concurrent renders of the same job never see a half-written file.
 */
@Injectable()
export class ClipSourceResolver {
  private readonly logger = new Logger(ClipSourceResolver.name);

  constructor(@Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry) {}

  async forClip(job: LeanClipJob, startSec: number, endSec: number, onProgress?: ProgressFn): Promise<ClipMedia> {
    const jobId = String(job._id);
    if (!job.source.localPath) throw new NonRetryableError('Job has no source file');
    if (job.source.media !== 'audio') return { path: job.source.localPath, offsetSec: 0 };
    if (!job.source.url) throw new NonRetryableError('Audio-only source has no URL to fetch video from');

    const fullVideo = join(mediaPaths.jobDir(jobId), 'source-video.mp4');
    if (await exists(fullVideo)) return { path: fullVideo, offsetSec: 0 };

    const duration = job.source.durationSec ?? endSec + SECTION_PAD_SEC;
    const from = Math.max(0, Math.floor((startSec - SECTION_PAD_SEC) * 10) / 10);
    const to = Math.min(duration, Math.ceil((endSec + SECTION_PAD_SEC) * 10) / 10);

    try {
      return await this.section(jobId, job.source.url, from, to, onProgress);
    } catch (err) {
      this.logger.warn(`Section download failed for ${jobId} (${from}-${to}s), fetching the full video: ${errorMessage(err)}`);
      await this.downloadFull(jobId, job.source.url, duration, fullVideo, onProgress);
      return { path: fullVideo, offsetSec: 0 };
    }
  }

  private async section(jobId: string, url: string, from: number, to: number, onProgress?: ProgressFn): Promise<ClipMedia> {
    const dir = await ensureDir(join(mediaPaths.jobDir(jobId), 'sections'));
    const dest = join(dir, `${Math.round(from * 1000)}-${Math.round(to * 1000)}.mp4`);

    if (!(await exists(dest))) {
      const tmp = await ensureDir(join(dir, `.tmp-${randomUUID()}`));
      try {
        onProgress?.(1, 'Fetching this clip from the video');
        const res = await this.providers.sectionFetcher().fetchSection({ url, startSec: from, endSec: to, destDir: tmp });
        await rename(res.localPath, dest);
      } finally {
        await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    // An exact cut is (to - from) long. A longer file began at an earlier
    // keyframe: shift the offset back by the extra lead-in.
    const { durationSec } = await this.providers.ingestor().probe(dest);
    const lead = durationSec - (to - from);
    return { path: dest, offsetSec: lead > CUT_TOLERANCE_SEC ? Math.max(0, from - lead) : from };
  }

  private async downloadFull(jobId: string, url: string, duration: number, dest: string, onProgress?: ProgressFn): Promise<void> {
    if (await exists(dest)) return;
    const tmp = await ensureDir(join(mediaPaths.jobDir(jobId), `.full-${randomUUID()}`));
    try {
      const res = await this.providers.ingestor().ingestUrl({
        url,
        destDir: tmp,
        maxDurationSec: duration + 60,
        onProgress: (p, m) => onProgress?.(p, m ? `Full video: ${m}` : undefined),
      });
      await rename(res.localPath, dest);
    } finally {
      await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
