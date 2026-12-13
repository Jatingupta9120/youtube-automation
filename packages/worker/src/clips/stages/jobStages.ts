import { Inject, Injectable, Logger } from '@nestjs/common';
import { access, rm } from 'node:fs/promises';
import { basename, extname, join } from 'node:path';
import {
  QuotaError,
  User,
  chargeJobMinutes,
  enqueueClipStage,
  getPlan,
  enqueueClipStages,
  ensureDir,
  loadEnv,
  mediaPaths,
  type MediaProbe,
  type SourceMedia,
} from '@youtube-automation/core';
import { CLIP_PROVIDERS, type ClipProviderRegistry } from '../clipProviders.js';
import { ClipJobStore, type LeanClipJob } from '../clipJobStore.js';
import { NonRetryableError } from '../errors.js';
import type { TaskLiveness } from '../liveness.js';
import { countWords, readTranscript, sanitizeCandidates, writeTranscript } from '../transcripts.js';
import { moveFile } from '../../storage/mediaStorage.js';

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

const formatDuration = (sec: number) => {
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  return h ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m`;
};

/** Longest source this job may ingest: the server cap, tightened by the owner's plan. */
async function maxDurationFor(job: LeanClipJob): Promise<number> {
  const serverMax = loadEnv().MAX_SOURCE_DURATION_SEC;
  if (!job.userId) return serverMax;
  const user = await User.findById(job.userId, { plan: 1 }).lean().exec();
  return Math.min(serverMax, getPlan(user?.plan).maxSourceMinutes * 60);
}

/** Charge the owner's monthly minutes once the real duration is known (saas jobs only). */
async function chargeOwner(jobId: string, job: LeanClipJob, durationSec: number): Promise<void> {
  if (!job.userId) return;
  try {
    await chargeJobMinutes(jobId, String(job.userId), durationSec);
  } catch (err) {
    if (err instanceof QuotaError) throw new NonRetryableError(err.message);
    throw err;
  }
}

function assertProbeUsable(probe: MediaProbe, max: number): void {
  if (!(probe.durationSec > 0)) throw new NonRetryableError('Source has no readable duration — is it a valid video?');
  if (probe.durationSec > max) {
    throw new NonRetryableError(
      `Source video is too long (${formatDuration(probe.durationSec)}); the maximum is ${formatDuration(max)}.`,
    );
  }
  if (!probe.hasAudio) throw new NonRetryableError('Source has no audio stream — captions and highlight selection need speech.');
}

/**
 * ingest: URL → yt-dlp download (audio only in smart mode; each clip's video
 * is fetched at render time), or upload → move into the job dir; then probe.
 */
@Injectable()
export class IngestStage {
  private readonly logger = new Logger(IngestStage.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry,
  ) {}

  async execute(job: LeanClipJob, live: TaskLiveness): Promise<void> {
    const jobId = String(job._id);
    const jobDir = await ensureDir(mediaPaths.jobDir(jobId));
    const ingestor = this.providers.ingestor();
    const maxDurationSec = await maxDurationFor(job);

    let source: Record<string, unknown>;
    if (job.source.kind === 'url') {
      if (!job.source.url) throw new NonRetryableError('Job has no source URL');
      this.logger.log(`Downloading ${job.source.url} for job ${jobId}`);
      const audioOnly = loadEnv().URL_FETCH_MODE === 'smart';
      const res = await ingestor.ingestUrl({
        url: job.source.url,
        destDir: jobDir,
        maxDurationSec,
        audioOnly,
        onProgress: live.onProgress,
      });
      assertProbeUsable(res, maxDurationSec);
      // A site with no separate audio stream hands back a full video even when audio was asked for.
      const media: SourceMedia = res.width > 0 ? 'full' : 'audio';
      source = { ...res, media, title: res.title ?? job.source.title };
    } else {
      const localPath = await this.adoptUpload(jobId, job, jobDir);
      const probe = await ingestor.probe(localPath);
      assertProbeUsable(probe, maxDurationSec);
      const fallbackTitle = job.source.originalFilename
        ? basename(job.source.originalFilename, extname(job.source.originalFilename))
        : undefined;
      source = { ...probe, localPath, title: job.source.title ?? fallbackTitle };
    }

    await chargeOwner(jobId, job, Number(source.durationSec));

    const fields: Record<string, unknown> = {};
    for (const key of ['localPath', 'media', 'title', 'durationSec', 'width', 'height', 'fps', 'sizeBytes'] as const) {
      if (source[key] !== undefined) fields[`source.${key}`] = source[key];
    }

    const advanced = await this.store.completeJobStage(
      jobId,
      'ingest',
      { status: 'transcribing', progressStage: 'transcribe', message: 'Waiting to transcribe' },
      fields,
    );
    if (advanced) await enqueueClipStage({ jobId, stage: 'transcribe', attempt: 1 });
  }

  /**
   * The server stores browser uploads under MEDIA_DIR/uploads/. Move the
   * file into the job dir (same filesystem → instant rename). Idempotent:
   * a retry after the move finds the file already at its destination.
   */
  private async adoptUpload(jobId: string, job: LeanClipJob, jobDir: string): Promise<string> {
    const uploaded = job.source.localPath;
    if (!uploaded) throw new NonRetryableError('Upload job has no source file path');
    mediaPaths.pathToKey(uploaded); // throws if the path points outside MEDIA_DIR

    const ext = (extname(uploaded) || extname(job.source.originalFilename ?? '') || '.mp4').toLowerCase();
    const dest = join(jobDir, `source${ext}`);
    if (uploaded === dest) {
      if (!(await exists(dest))) throw new NonRetryableError('Uploaded source file is missing from disk');
      return dest;
    }
    if (await exists(uploaded)) {
      await moveFile(uploaded, dest);
    } else if (!(await exists(dest))) {
      throw new NonRetryableError('Uploaded source file is missing from disk');
    }
    await this.store.setSourcePath(jobId, dest);
    return dest;
  }
}

/** transcribe: speech → word-level transcript JSON on disk; summary in Mongo. */
@Injectable()
export class TranscribeStage {
  private readonly logger = new Logger(TranscribeStage.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry,
  ) {}

  async execute(job: LeanClipJob, live: TaskLiveness): Promise<void> {
    const jobId = String(job._id);
    if (!job.source.localPath) throw new NonRetryableError('Job has no ingested source file');

    const provider = this.providers.transcription(job.providerConfig.transcription);
    const workDir = join(mediaPaths.workDir(jobId), 'transcribe');
    await rm(workDir, { recursive: true, force: true });
    await ensureDir(workDir);

    this.logger.log(`Transcribing job ${jobId} via ${provider.name}`);
    const transcript = await provider.transcribe({
      mediaPath: job.source.localPath,
      workDir,
      language: job.settings.language || undefined,
      onProgress: live.onProgress,
    });

    const wordCount = countWords(transcript);
    if (wordCount === 0) {
      throw new NonRetryableError('No speech detected in the source video — nothing to caption or select clips from.');
    }
    if (!(transcript.durationSec > 0)) transcript.durationSec = job.source.durationSec ?? 0;

    const path = mediaPaths.transcriptPath(jobId);
    await writeTranscript(path, transcript);
    await rm(workDir, { recursive: true, force: true });

    const advanced = await this.store.completeJobStage(
      jobId,
      'transcribe',
      { status: 'selecting', progressStage: 'select', message: 'Waiting to pick highlights' },
      {
        transcript: { path, language: transcript.language, wordCount, provider: provider.name, generatedAt: new Date() },
      },
    );
    if (advanced) await enqueueClipStage({ jobId, stage: 'select', attempt: 1 });
  }
}

/** select: pick the N best moments, persist them as clips, fan out one render message per clip. */
@Injectable()
export class SelectStage {
  private readonly logger = new Logger(SelectStage.name);

  constructor(
    @Inject(ClipJobStore) private readonly store: ClipJobStore,
    @Inject(CLIP_PROVIDERS) private readonly providers: ClipProviderRegistry,
  ) {}

  async execute(job: LeanClipJob, live: TaskLiveness): Promise<void> {
    const jobId = String(job._id);
    if (!job.transcript?.path) throw new NonRetryableError('Job has no transcript');
    const transcript = await readTranscript(job.transcript.path);

    const provider = this.providers.highlight(job.providerConfig.highlight);
    this.logger.log(`Selecting ${job.settings.clipCount} highlights for job ${jobId} via ${provider.name}`);
    live.onProgress(10, `Asking ${provider.name} for the best moments`);

    const raw = await provider.selectHighlights({
      transcript,
      sourceTitle: job.source.title,
      clipCount: job.settings.clipCount,
      minClipSec: job.settings.minClipSec,
      maxClipSec: job.settings.maxClipSec,
    });
    const candidates = sanitizeCandidates(raw, job.settings, job.source.durationSec ?? transcript.durationSec);
    if (candidates.length === 0) {
      throw new NonRetryableError(
        'No highlight-worthy moments were found (the provider returned no valid clips). Try a different source or clip length.',
      );
    }

    const clips = candidates.map((c, index) => ({
      index,
      status: 'pending' as const,
      ...c,
      emphasisTimes: c.emphasisTimes ?? [],
      attempts: 0,
    }));

    const advanced = await this.store.completeJobStage(
      jobId,
      'select',
      { status: 'rendering', progressStage: 'render', message: `Rendering ${clips.length} clips` },
      { clips },
    );
    if (!advanced) return;
    // Crash between the write above and this push is covered by reconciliation
    // (a 'rendering' job with pending clips and a stale heartbeat gets re-enqueued).
    await enqueueClipStages(clips.map((c) => ({ jobId, stage: 'render' as const, clipIndex: c.index, attempt: 1 })));
  }
}
