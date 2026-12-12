import { mkdir } from 'node:fs/promises';
import { join, relative, isAbsolute } from 'node:path';
import { loadEnv } from '../config/env.js';

/**
 * Single source of truth for on-disk layout under MEDIA_DIR:
 *
 *   uploads/<uuid>.<ext>                 raw browser uploads (server writes)
 *   jobs/<jobId>/source.<ext>            downloaded / moved source
 *   jobs/<jobId>/transcript.json         full Transcript
 *   jobs/<jobId>/work/                   scratch (safe to delete)
 *   jobs/<jobId>/clips/clip-01.mp4       rendered reels (local storage driver)
 *   jobs/<jobId>/clips/clip-01.jpg       thumbnails
 */
export const mediaPaths = {
  root: () => loadEnv().MEDIA_DIR,
  uploadsDir: () => join(loadEnv().MEDIA_DIR, 'uploads'),
  jobDir: (jobId: string) => join(loadEnv().MEDIA_DIR, 'jobs', jobId),
  workDir: (jobId: string) => join(loadEnv().MEDIA_DIR, 'jobs', jobId, 'work'),
  transcriptPath: (jobId: string) => join(loadEnv().MEDIA_DIR, 'jobs', jobId, 'transcript.json'),
  clipKey: (jobId: string, index: number, ext: 'mp4' | 'jpg') =>
    `jobs/${jobId}/clips/clip-${String(index + 1).padStart(2, '0')}.${ext}`,
  /** Absolute path for a storage key (local driver). */
  keyToPath: (key: string) => join(loadEnv().MEDIA_DIR, key),
  /** Storage key for an absolute path inside MEDIA_DIR; throws if outside. */
  pathToKey: (absPath: string) => {
    const rel = relative(loadEnv().MEDIA_DIR, absPath);
    if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`Path is outside MEDIA_DIR: ${absPath}`);
    return rel.split('\\').join('/');
  },
};

export async function ensureDir(dir: string): Promise<string> {
  await mkdir(dir, { recursive: true });
  return dir;
}
