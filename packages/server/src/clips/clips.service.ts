import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { rm, unlink } from 'node:fs/promises';
import { isIP } from 'node:net';
import { relative, resolve, isAbsolute } from 'node:path';
import {
  ACTIVE_CLIP_JOB_STATUSES,
  CLIP_LIMITS,
  ClipJob,
  DEFAULT_CLIP_SETTINGS,
  enqueueClipStage,
  enqueueClipStages,
  getPlan,
  getUsage,
  isObjectId,
  loadEnv,
  mediaPaths,
  type ClipJobSettings,
  type ClipQueuePayload,
  type ClipStatus,
  type SourceInfo,
} from '@youtube-automation/core';
import type { ClipSettingsDto } from './dto/clip-settings.dto.js';
import type { ApproveClipDto, RejectClipDto, RerenderClipDto } from './dto/clip-job.dtos.js';
import type { AuthUser } from '../auth/auth.guard.js';

/** Who is acting: a logged-in user (saas) or null (local single-user mode). */
type Actor = AuthUser | null;


/** Mongo filter limiting a query to jobs the actor may see. Admins and local mode see everything. */
function ownerFilter(actor: Actor): Record<string, unknown> {
  return actor && actor.role !== 'admin' ? { userId: actor.id } : {};
}


/** Fields the list view needs — keeps the payload small even with 20 clips per job. */
const LIST_PROJECTION = {
  status: 1,
  source: 1,
  settings: 1,
  progress: 1,
  error: 1,
  createdAt: 1,
  updatedAt: 1,
  'clips.index': 1,
  'clips.status': 1,
  'clips.thumbnail': 1,
  'clips.score': 1,
} as const;

@Injectable()
export class ClipsService {
  private readonly logger = new Logger(ClipsService.name);

  /** Merge with defaults and enforce cross-field rules the DTO can't express. */
  resolveSettings(dto?: ClipSettingsDto): ClipJobSettings {
    const s: ClipJobSettings = { ...DEFAULT_CLIP_SETTINGS };
    if (dto) {
      for (const [k, v] of Object.entries(dto)) {
        if (v !== undefined) (s as unknown as Record<string, unknown>)[k] = v;
      }
    }
    const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
    s.clipCount = clamp(Math.round(s.clipCount), CLIP_LIMITS.minClipCount, CLIP_LIMITS.maxClipCount);
    s.minClipSec = clamp(s.minClipSec, CLIP_LIMITS.absoluteMinClipSec, CLIP_LIMITS.absoluteMaxClipSec);
    s.maxClipSec = clamp(s.maxClipSec, CLIP_LIMITS.absoluteMinClipSec, CLIP_LIMITS.absoluteMaxClipSec);
    if (s.minClipSec >= s.maxClipSec) {
      throw new BadRequestException('settings.minClipSec must be less than settings.maxClipSec');
    }
    return s;
  }

  /** Local mode: the .env providers. Saas: the user's plan decides the AI providers. */
  private providerConfig(actor: Actor) {
    const env = loadEnv();
    return {
      transcription: actor ? env.SAAS_TRANSCRIPTION_PROVIDER : env.TRANSCRIPTION_PROVIDER,
      highlight: actor ? getPlan(actor.plan).highlightProvider : env.HIGHLIGHT_PROVIDER,
      renderer: 'ffmpeg-reel',
      storage: env.STORAGE_DRIVER,
    };
  }

  /**
   * Plan checks that can run before the video's length is known: minutes left,
   * concurrent jobs, clip count. The exact minutes are charged by the worker after download.
   */
  private async checkPlan(actor: Actor, settings: ClipJobSettings): Promise<void> {
    if (!actor) return;
    const plan = await this.assertCanStartJob(actor);
    settings.clipCount = Math.min(settings.clipCount, plan.maxClips);
  }

  /**
   * Throws if the actor's plan has no minutes left or no free job slot. Also
   * used before a large upload starts, so nobody uploads 2 GB only to be refused.
   */
  async assertCanStartJob(actor: NonNullable<Actor>): Promise<ReturnType<typeof getPlan>> {
    const { plan, minutesRemaining } = await getUsage(actor.id);
    if (minutesRemaining <= 0) {
      throw new ForbiddenException(`You've used all ${plan.monthlyMinutes} minutes on the ${plan.label} plan this month.`);
    }
    const active = await ClipJob.countDocuments({ userId: actor.id, status: { $in: ACTIVE_CLIP_JOB_STATUSES } }).exec();
    if (active >= plan.maxActiveJobs) {
      throw new ForbiddenException(
        `The ${plan.label} plan allows ${plan.maxActiveJobs} video${plan.maxActiveJobs > 1 ? 's' : ''} in progress at a time. Wait for one to finish.`,
      );
    }
    return plan;
  }

  async createFromUrl(actor: Actor, url: string, settingsDto?: ClipSettingsDto, idempotencyKey?: string) {
    assertPublicHost(url);
    return this.createJob(actor, { kind: 'url', url }, settingsDto, idempotencyKey);
  }

  async createFromUpload(
    actor: Actor,
    file: { path: string; originalname: string; size: number },
    settingsDto?: ClipSettingsDto,
    idempotencyKey?: string,
    /** false: the caller keeps ownership of the file and cleans it up (chunked uploads). */
    { ownsFile = true }: { ownsFile?: boolean } = {},
  ) {
    const source: SourceInfo = {
      kind: 'upload',
      originalFilename: file.originalname.slice(0, 255),
      localPath: file.path,
      sizeBytes: file.size,
      title: stripExtension(file.originalname).slice(0, 200),
    };
    try {
      const { job, created } = await this.createJobOnce(actor, source, settingsDto, idempotencyKey);
      // A repeated request returns the original job; its duplicate upload isn't needed.
      if (!created && ownsFile) await unlink(file.path).catch(() => undefined);
      return job;
    } catch (err) {
      // Don't leave an orphaned multi-GB upload behind if the job couldn't be created.
      if (ownsFile) await unlink(file.path).catch(() => undefined);
      throw err;
    }
  }

  private async createJob(actor: Actor, source: SourceInfo, settingsDto?: ClipSettingsDto, idempotencyKey?: string) {
    return (await this.createJobOnce(actor, source, settingsDto, idempotencyKey)).job;
  }

  /**
   * Single creation path for every source kind. With an Idempotency-Key, a
   * repeated request (retry, double-click) returns the job the first one created.
   */
  private async createJobOnce(
    actor: Actor,
    source: SourceInfo,
    settingsDto: ClipSettingsDto | undefined,
    idempotencyKey: string | undefined,
  ) {
    const findByKey = async () =>
      idempotencyKey
        ? ClipJob.findOne({ userId: actor?.id ?? { $exists: false }, idempotencyKey }).lean().exec()
        : null;

    const existing = await findByKey();
    if (existing) return { job: existing, created: false };

    let job;
    try {
      const settings = this.resolveSettings(settingsDto);
      await this.checkPlan(actor, settings);
      job = await ClipJob.create({
        status: 'queued',
        ...(actor ? { userId: actor.id } : {}),
        ...(idempotencyKey ? { idempotencyKey } : {}),
        source,
        settings,
        providerConfig: this.providerConfig(actor),
        progress: { stage: 'queued', percent: 0, message: 'Waiting for a worker', updatedAt: new Date() },
      });
    } catch (err) {
      // A concurrent identical request may have created the job meanwhile (unique-index
      // conflict, or its job now counts against the plan): return that job instead of failing.
      const winner = await findByKey();
      if (winner) return { job: winner, created: false };
      throw err;
    }
    // Outside the try: an enqueue failure must surface (the stale-job sweep re-queues it), not be
    // mistaken for a duplicate request.
    await enqueueClipStage({ jobId: job.id, stage: 'ingest', attempt: 1 });
    return { job: job.toObject(), created: true };
  }

  async findAll(actor: Actor) {
    return ClipJob.find({ ...ownerFilter(actor), status: { $ne: 'cancelled' } }, LIST_PROJECTION)
      .sort({ createdAt: -1 })
      .limit(100)
      .lean()
      .exec();
  }

  async findOne(actor: Actor, id: string) {
    assertObjectId(id);
    const job = await ClipJob.findOne({ _id: id, ...ownerFilter(actor) }).lean().exec();
    if (!job) throw new NotFoundException(`Clip job ${id} not found`);
    return job;
  }

  /**
   * Resume a failed job from the first stage whose output is missing, or
   * re-render just the clips that failed.
   */
  async retry(actor: Actor, id: string) {
    assertObjectId(id);
    const job = await ClipJob.findOne({ _id: id, ...ownerFilter(actor) }).exec();
    if (!job) throw new NotFoundException(`Clip job ${id} not found`);

    const failedClips = job.clips.filter((c) => c.status === 'render_failed');
    if (job.status !== 'failed' && failedClips.length === 0) {
      throw new ConflictException(`Job is "${job.status}" with no failed clips — nothing to retry`);
    }

    const payloads: ClipQueuePayload[] = [];
    let stage: ClipQueuePayload['stage'];
    if (!job.source?.durationSec) stage = 'ingest';
    else if (!job.transcript?.path) stage = 'transcribe';
    else if (job.clips.length === 0) stage = 'select';
    else stage = 'render';

    if (stage === 'render') {
      if (failedClips.length === 0) {
        throw new ConflictException('Job failed after rendering but has no failed clips to retry');
      }
      for (const clip of failedClips) {
        clip.status = 'pending';
        clip.error = undefined;
        clip.attempts = 0; // worker caps attempts per clip — a manual retry gets a fresh budget
        payloads.push({ jobId: job.id, stage: 'render', clipIndex: clip.index, attempt: 1 });
      }
      job.status = 'rendering';
    } else {
      payloads.push({ jobId: job.id, stage, attempt: 1 });
      job.status = 'queued';
    }

    job.error = undefined;
    job.retryCount = 0;
    job.progress = { stage, percent: 0, message: 'Retry queued', updatedAt: new Date() };
    await job.save();
    await enqueueClipStages(payloads);
    return job.toObject();
  }

  async approveClip(actor: Actor, id: string, index: number, dto: ApproveClipDto) {
    assertObjectId(id);
    if (actor && actor.role !== 'admin') {
      // Uploads go to the server's YouTube channel until per-user "Connect YouTube" exists.
      throw new ForbiddenException('Publishing to YouTube is not available yet — download the reel and post it yourself.');
    }
    const review = {
      title: dto.title.trim(),
      description: dto.description,
      tags: dto.tags?.map((t) => t.trim()).filter(Boolean) ?? [],
      privacyStatus: dto.privacyStatus ?? loadEnv().YOUTUBE_DEFAULT_PRIVACY,
      reviewedBy: dto.reviewedBy,
      reviewedAt: new Date(),
    };
    const updated = await this.transitionClip(actor, id, index, ['rendered', 'upload_failed'], {
      'clips.$.status': 'approved',
      'clips.$.review': review,
      'clips.$.attempts': 0, // fresh upload budget (also covers re-approve after upload_failed)
      'clips.$.error': undefined,
    });
    // Approval is the ONLY place a clip upload gets enqueued.
    await enqueueClipStage({ jobId: id, stage: 'upload', clipIndex: index, attempt: 1 });
    return updated;
  }

  async rejectClip(actor: Actor, id: string, index: number, dto: RejectClipDto) {
    assertObjectId(id);
    return this.transitionClip(actor, id, index, ['rendered', 'upload_failed', 'render_failed'], {
      'clips.$.status': 'rejected',
      'clips.$.review.reviewedBy': dto.reviewedBy,
      'clips.$.review.reviewedAt': new Date(),
      'clips.$.review.notes': dto.notes,
    });
  }

  async rerenderClip(actor: Actor, id: string, index: number, dto: RerenderClipDto) {
    assertObjectId(id);
    const job = await ClipJob.findOne({ _id: id, ...ownerFilter(actor) }, { source: 1, clips: 1, status: 1 }).lean().exec();
    if (!job) throw new NotFoundException(`Clip job ${id} not found`);
    const clip = job.clips.find((c) => c.index === index);
    if (!clip) throw new NotFoundException(`Clip ${index} not found on job ${id}`);

    const set: Record<string, unknown> = {
      'clips.$.status': 'pending',
      'clips.$.error': undefined,
      'clips.$.attempts': 0,
      status: 'rendering',
    };

    if (dto.startSec !== undefined || dto.endSec !== undefined) {
      const start = dto.startSec ?? clip.startSec;
      const end = dto.endSec ?? clip.endSec;
      const sourceDuration = job.source?.durationSec ?? Infinity;
      const len = end - start;
      if (start < 0 || end > sourceDuration + 0.01) {
        throw new BadRequestException(`Clip bounds must lie within the source (0–${sourceDuration.toFixed(1)}s)`);
      }
      if (len < CLIP_LIMITS.absoluteMinClipSec || len > CLIP_LIMITS.absoluteMaxClipSec) {
        throw new BadRequestException(
          `Clip length must be ${CLIP_LIMITS.absoluteMinClipSec}–${CLIP_LIMITS.absoluteMaxClipSec}s (got ${len.toFixed(1)}s)`,
        );
      }
      set['clips.$.startSec'] = start;
      set['clips.$.endSec'] = end;
    }
    if (dto.hook !== undefined) set['clips.$.hook'] = dto.hook.trim();

    const updated = await this.transitionClip(actor, id, index, ['rendered', 'render_failed', 'rejected'], set);
    await enqueueClipStage({ jobId: id, stage: 'render', clipIndex: index, attempt: 1 });
    return updated;
  }

  async remove(actor: Actor, id: string) {
    assertObjectId(id);
    const job = await ClipJob.findOneAndUpdate(
      { _id: id, ...ownerFilter(actor) },
      { $set: { status: 'cancelled', progress: { stage: 'cancelled', message: 'Deleted', updatedAt: new Date() } } },
      { new: true },
    ).exec();
    if (!job) throw new NotFoundException(`Clip job ${id} not found`);

    const jobsRoot = resolve(mediaPaths.root(), 'jobs');
    const jobDir = resolve(mediaPaths.jobDir(id));
    if (isInside(jobsRoot, jobDir)) {
      await rm(jobDir, { recursive: true, force: true });
    }
    // An upload the worker never got to move is still sitting in uploads/.
    const src = job.source?.localPath;
    if (src && isInside(resolve(mediaPaths.uploadsDir()), resolve(src))) {
      await unlink(src).catch(() => undefined);
    }
    return { id, status: 'cancelled' };
  }

  /**
   * Atomic compare-and-set on one clip: only transitions if the clip is
   * currently in one of `from`. Distinguishes 404 (job/clip missing) from
   * 409 (wrong state) when it doesn't match.
   */
  private async transitionClip(
    actor: Actor,
    id: string,
    index: number,
    from: ClipStatus[],
    set: Record<string, unknown>,
  ) {
    const updated = await ClipJob.findOneAndUpdate(
      { _id: id, ...ownerFilter(actor), status: { $ne: 'cancelled' }, clips: { $elemMatch: { index, status: { $in: from } } } },
      { $set: set },
      { new: true },
    )
      .lean()
      .exec();
    if (updated) return updated;

    const job = await ClipJob.findOne({ _id: id, ...ownerFilter(actor) }, { status: 1, clips: 1 }).lean().exec();
    if (!job) throw new NotFoundException(`Clip job ${id} not found`);
    const clip = job.clips.find((c) => c.index === index);
    if (!clip) throw new NotFoundException(`Clip ${index} not found on job ${id}`);
    throw new ConflictException(
      `Clip ${index} is "${clip.status}" (job "${job.status}") — expected one of: ${from.join(', ')}`,
    );
  }
}

function assertObjectId(id: string): void {
  if (!isObjectId(id)) throw new NotFoundException(`Clip job ${id} not found`);
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

function stripExtension(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/**
 * Light SSRF guard: the worker hands this URL to yt-dlp, so refuse obvious
 * loopback/private targets. (DNS-based rebinding isn't covered — this is a
 * single-user local tool, not a public service.)
 */
function assertPublicHost(rawUrl: string): void {
  let host: string;
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    throw new BadRequestException('url is not a valid URL');
  }
  const blockedNames = ['localhost', 'localhost.localdomain', '0.0.0.0'];
  if (blockedNames.includes(host) || host.endsWith('.localhost') || host.endsWith('.internal')) {
    throw new BadRequestException('url must point to a public host');
  }
  const ipVersion = isIP(host);
  if (ipVersion === 4) {
    const [a, b] = host.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)) {
      throw new BadRequestException('url must point to a public host');
    }
  } else if (ipVersion === 6) {
    if (host === '::1' || host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) {
      throw new BadRequestException('url must point to a public host');
    }
  }
}
