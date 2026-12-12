import { Inject, Injectable } from '@nestjs/common';
import { createReadStream } from 'node:fs';
import { copyFile, rename, rm, stat, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { ensureDir, mediaPaths, type MediaStorage, type StoredAsset } from '@youtube-automation/core';
import { CloudinaryService } from './cloudinary.service.js';

/** Rejects keys that could escape the storage root. */
function assertSafeKey(key: string): void {
  if (!key || key.startsWith('/') || key.split(/[\\/]/).some((part) => part === '..' || part === '')) {
    throw new Error(`Unsafe storage key: "${key}"`);
  }
}

/** rename(), falling back to copy+unlink across filesystems (EXDEV). */
export async function moveFile(from: string, to: string): Promise<void> {
  if (resolve(from) === resolve(to)) return;
  await ensureDir(dirname(to));
  try {
    await rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    await copyFile(from, to);
    await unlink(from);
  }
}

/**
 * Default, zero-cost driver: files live under MEDIA_DIR and the API server
 * serves them at `/media/<key>`. `put` MOVES the file (renders are written
 * to scratch dirs that get deleted anyway — no point copying GBs).
 */
export class LocalMediaStorage implements MediaStorage {
  readonly name = 'local';

  async put(localPath: string, key: string, _contentType: string): Promise<StoredAsset> {
    assertSafeKey(key);
    const dest = mediaPaths.keyToPath(key);
    await moveFile(localPath, dest);
    const { size } = await stat(dest);
    return { url: `/media/${key}`, storageKey: key, localPath: dest, sizeBytes: size };
  }

  async openRead(asset: StoredAsset): Promise<NodeJS.ReadableStream> {
    assertSafeKey(asset.storageKey);
    const path = asset.localPath ?? mediaPaths.keyToPath(asset.storageKey);
    await stat(path); // fail fast with ENOENT instead of a stream error mid-upload
    return createReadStream(path);
  }

  async remove(asset: StoredAsset): Promise<void> {
    assertSafeKey(asset.storageKey);
    await rm(asset.localPath ?? mediaPaths.keyToPath(asset.storageKey), { force: true });
  }
}

const CLOUDINARY_ROOT = 'youtube-automation/reels';

/** Cloudinary public_id for a storage key: root + key without extension (Cloudinary appends its own). */
function cloudinaryPublicId(key: string): string {
  return `${CLOUDINARY_ROOT}/${key.replace(/\.[^./]+$/, '')}`;
}

function resourceTypeFor(contentType: string): 'video' | 'image' {
  return contentType.startsWith('image/') ? 'image' : 'video';
}

/**
 * Optional hosted driver. Note the free plan's limits (≈25 credits/month,
 * 100MB max per video) — fine for 30–60s reels, not for source videos,
 * which always stay on local disk.
 */
export class CloudinaryMediaStorage implements MediaStorage {
  readonly name = 'cloudinary';

  constructor(private readonly cloudinary: CloudinaryService) {}

  async put(localPath: string, key: string, contentType: string): Promise<StoredAsset> {
    assertSafeKey(key);
    const { size } = await stat(localPath);
    const uploaded = await this.cloudinary.uploadFile(localPath, {
      resourceType: resourceTypeFor(contentType),
      publicId: cloudinaryPublicId(key),
      sizeBytes: size,
    });
    // Local scratch copy is no longer needed once it's hosted.
    await rm(localPath, { force: true });
    return { url: uploaded.url, storageKey: key, sizeBytes: uploaded.bytes ?? size };
  }

  async openRead(asset: StoredAsset): Promise<NodeJS.ReadableStream> {
    const res = await fetch(asset.url);
    if (!res.ok || !res.body) throw new Error(`Failed to fetch ${asset.url} from Cloudinary: ${res.status}`);
    return Readable.fromWeb(res.body as never);
  }

  async remove(asset: StoredAsset): Promise<void> {
    const type = /\.(jpe?g|png|webp)$/i.test(asset.storageKey) ? 'image' : 'video';
    await this.cloudinary.destroy(cloudinaryPublicId(asset.storageKey), type);
  }
}

/** Resolves a job's snapshotted `providerConfig.storage` name to a driver. */
@Injectable()
export class MediaStorageResolver {
  private readonly local = new LocalMediaStorage();
  private cloud?: CloudinaryMediaStorage;

  constructor(@Inject(CloudinaryService) private readonly cloudinary: CloudinaryService) {}

  get(name: string): MediaStorage {
    switch (name) {
      case 'local':
        return this.local;
      case 'cloudinary':
        return (this.cloud ??= new CloudinaryMediaStorage(this.cloudinary));
      default:
        throw new Error(`Unknown storage driver: ${name}`);
    }
  }
}
