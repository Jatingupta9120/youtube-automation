import { UnsupportedMediaTypeException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface.js';
import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';
import multer from 'multer';
import { ensureDir, loadEnv, mediaPaths } from '@youtube-automation/core';

export const ALLOWED_VIDEO_EXTENSIONS = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v'];

/**
 * Multer streams the upload straight to MEDIA_DIR/uploads/<uuid>.<ext> —
 * multi-GB files never sit in memory. The client filename is only used to
 * pick an extension from an allow-list; it never becomes part of the path.
 */
export function buildUploadOptions(): MulterOptions {
  const env = loadEnv();
  return {
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        ensureDir(mediaPaths.uploadsDir()).then(
          (dir) => cb(null, dir),
          (err: Error) => cb(err, ''),
        );
      },
      filename: (_req, file, cb) => {
        cb(null, `${randomUUID()}${extname(file.originalname).toLowerCase()}`);
      },
    }),
    limits: {
      fileSize: env.MAX_UPLOAD_MB * 1024 * 1024,
      files: 1,
      fields: 4,
      fieldSize: 16 * 1024,
    },
    fileFilter: (_req, file, cb) => {
      const ext = extname(file.originalname).toLowerCase();
      // Some browsers report .mkv/.avi as application/octet-stream; the extension allow-list still applies.
      const mimeOk = file.mimetype.startsWith('video/') || file.mimetype === 'application/octet-stream';
      if (!ALLOWED_VIDEO_EXTENSIONS.includes(ext) || !mimeOk) {
        return cb(
          new UnsupportedMediaTypeException(
            `Only video files are accepted (${ALLOWED_VIDEO_EXTENSIONS.join(', ')}); got "${ext || 'no extension'}" / ${file.mimetype}`,
          ),
          false,
        );
      }
      cb(null, true);
    },
  };
}
