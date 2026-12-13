import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  UnsupportedMediaTypeException,
} from '@nestjs/common';
import { stat } from 'node:fs/promises';
import { extname, join } from 'node:path';
import type { Readable } from 'node:stream';
import {
  UPLOAD_SESSION_TTL_MS,
  UploadSession,
  ensureDir,
  isObjectId,
  loadEnv,
  mediaPaths,
} from '@youtube-automation/core';
import type { AuthUser } from '../auth/auth.guard.js';
import { ClipsService } from '../clips/clips.service.js';
import { ALLOWED_VIDEO_EXTENSIONS } from '../clips/upload.config.js';
import type { ClipSettingsDto } from '../clips/dto/clip-settings.dto.js';
import { ChunkSizeError, expectedChunkBytes, reserveFile, writeChunk } from './chunkFile.js';

type Actor = AuthUser | null;

/** A `completing` claim older than this is taken over (its holder crashed). */
const COMPLETE_LEASE_MS = 5 * 60_000;

/** What the browser needs to (re)start sending chunks. */
export interface UploadSessionView {
  id: string;
  status: string;
  sizeBytes: number;
  chunkBytes: number;
  totalChunks: number;
  received: number[];
  jobId?: string;
}

/**
 * Resumable chunked uploads (each request stays under Cloudflare's 100 MB
 * cap). Every step is safe to repeat: creating with the same
 * Idempotency-Key returns the same session, a chunk sent twice rewrites the
 * same bytes, and completing twice returns the same job.
 */
@Injectable()
export class UploadsService {
  constructor(@Inject(ClipsService) private readonly clips: ClipsService) {}

  async create(actor: Actor, filename: string, sizeBytes: number, idempotencyKey?: string): Promise<UploadSessionView> {
    const env = loadEnv();
    const ext = extname(filename).toLowerCase();
    if (!ALLOWED_VIDEO_EXTENSIONS.includes(ext)) {
      throw new UnsupportedMediaTypeException(
        `Only video files are accepted (${ALLOWED_VIDEO_EXTENSIONS.join(', ')}); got "${ext || 'no extension'}"`,
      );
    }
    if (sizeBytes > env.MAX_UPLOAD_MB * 1024 * 1024) {
      throw new PayloadTooLargeException(`The file is larger than the ${env.MAX_UPLOAD_MB} MB upload limit.`);
    }
    if (idempotencyKey) {
      const existing = await UploadSession.findOne({ userId: actor?.id ?? null, idempotencyKey }).lean().exec();
      if (existing) return toView(existing);
    }
    // Fail before the user spends minutes uploading a file their plan can't process now.
    if (actor) await this.clips.assertCanStartJob(actor);

    const chunkBytes = env.UPLOAD_CHUNK_BYTES;
    const session = new UploadSession({
      userId: actor?.id,
      idempotencyKey,
      filename: filename.slice(0, 255),
      path: 'pending',
      sizeBytes,
      chunkBytes,
      totalChunks: Math.ceil(sizeBytes / chunkBytes),
      expiresAt: new Date(Date.now() + UPLOAD_SESSION_TTL_MS),
    });
    // The file name is the session id (never the client's name): no path tricks possible.
    session.path = join(await ensureDir(mediaPaths.uploadsDir()), `${session.id}${ext}`);
    await reserveFile(session.path, sizeBytes);
    try {
      await session.save();
    } catch (err) {
      // Same key raced in from a double-click: return the session that won.
      const winner = idempotencyKey
        ? await UploadSession.findOne({ userId: actor?.id ?? null, idempotencyKey }).lean().exec()
        : null;
      if (winner) return toView(winner);
      throw err;
    }
    return toView(session.toObject());
  }

  async get(actor: Actor, id: string): Promise<UploadSessionView> {
    return toView(await this.load(actor, id));
  }

  async putChunk(actor: Actor, id: string, index: number, contentLength: number, body: Readable): Promise<{ received: number }> {
    const session = await this.load(actor, id);
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      throw new BadRequestException(`Chunk index must be 0–${session.totalChunks - 1}`);
    }
    const expected = expectedChunkBytes(index, session.chunkBytes, session.sizeBytes);
    if (session.status !== 'open' || session.received.includes(index)) {
      body.resume(); // already have it: drain and acknowledge (idempotent repeat)
      return { received: session.received.length };
    }
    if (contentLength !== expected) {
      body.resume();
      throw new BadRequestException(`Chunk ${index} must be exactly ${expected} bytes (Content-Length was ${contentLength})`);
    }
    try {
      await writeChunk(body, session.path, index * session.chunkBytes, expected);
    } catch (err) {
      if (err instanceof ChunkSizeError) throw new BadRequestException(err.message);
      throw err;
    }
    const updated = await UploadSession.findOneAndUpdate(
      { _id: id },
      { $addToSet: { received: index }, $set: { expiresAt: new Date(Date.now() + UPLOAD_SESSION_TTL_MS) } },
      { new: true, projection: { received: 1 } },
    )
      .lean()
      .exec();
    return { received: updated?.received.length ?? 0 };
  }

  async complete(actor: Actor, id: string, settings?: ClipSettingsDto) {
    const session = await this.load(actor, id);
    if (session.status === 'completed' && session.jobId) return this.clips.findOne(actor, String(session.jobId));

    // One finisher at a time; a stale claim (crashed finisher) can be taken over.
    const claimed = await UploadSession.findOneAndUpdate(
      {
        _id: id,
        $or: [{ status: 'open' }, { status: 'completing', claimedAt: { $lt: new Date(Date.now() - COMPLETE_LEASE_MS) } }],
      },
      { $set: { status: 'completing', claimedAt: new Date() } },
      { new: true },
    )
      .lean()
      .exec();
    if (!claimed) {
      const now = await this.load(actor, id);
      if (now.status === 'completed' && now.jobId) return this.clips.findOne(actor, String(now.jobId));
      throw new ConflictException('This upload is being finished right now — try again in a few seconds.');
    }

    try {
      const missing = missingChunks(claimed.totalChunks, claimed.received);
      if (missing.length > 0) {
        throw new BadRequestException(`Upload is incomplete: ${missing.length} chunk(s) missing (first: ${missing[0]}).`);
      }
      const { size } = await stat(claimed.path);
      if (size !== claimed.sizeBytes) throw new BadRequestException('Uploaded file size does not match; upload it again.');

      // Deterministic key: a retried completion (even after a crash) maps to the same job.
      const job = await this.clips.createFromUpload(
        actor,
        { path: claimed.path, originalname: claimed.filename, size },
        settings,
        `upload-${id}`,
        { ownsFile: false },
      );
      await UploadSession.updateOne({ _id: id }, { $set: { status: 'completed', jobId: job._id } }).exec();
      return job;
    } catch (err) {
      // Leave it resumable: the user can fix the cause (e.g. wait for a job slot) and finish again.
      await UploadSession.updateOne({ _id: id, status: 'completing' }, { $set: { status: 'open' }, $unset: { claimedAt: 1 } }).exec();
      throw err;
    }
  }

  private async load(actor: Actor, id: string) {
    if (!isObjectId(id)) throw new NotFoundException('Upload not found');
    const session = await UploadSession.findOne({ _id: id, userId: actor?.id ?? null }).lean().exec();
    if (!session) throw new NotFoundException('Upload not found');
    return session;
  }
}

function missingChunks(total: number, received: number[]): number[] {
  const have = new Set(received);
  const missing: number[] = [];
  for (let i = 0; i < total; i++) if (!have.has(i)) missing.push(i);
  return missing;
}

function toView(s: {
  _id: unknown;
  status: string;
  sizeBytes: number;
  chunkBytes: number;
  totalChunks: number;
  received: number[];
  jobId?: unknown;
}): UploadSessionView {
  return {
    id: String(s._id),
    status: s.status,
    sizeBytes: s.sizeBytes,
    chunkBytes: s.chunkBytes,
    totalChunks: s.totalChunks,
    received: [...s.received].sort((a, b) => a - b),
    ...(s.jobId ? { jobId: String(s.jobId) } : {}),
  };
}
