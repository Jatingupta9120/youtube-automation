import { Injectable, OnModuleInit } from '@nestjs/common';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { loadEnv } from '@youtube-automation/core';

export interface UploadedAsset {
  url: string;
  publicId: string;
  bytes?: number;
}

/** Above this size, use Cloudinary's chunked upload (its single-request limit is 100MB, and big single POSTs are fragile). */
const LARGE_UPLOAD_THRESHOLD_BYTES = 20 * 1024 * 1024;
const CHUNK_SIZE_BYTES = 20 * 1024 * 1024;

@Injectable()
export class CloudinaryService implements OnModuleInit {
  private configured = false;

  onModuleInit() {
    this.ensureConfigured();
  }

  private ensureConfigured() {
    if (this.configured) return;
    const env = loadEnv();
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
    });
    this.configured = true;
  }

  async uploadBuffer(
    buffer: Buffer,
    options: { resourceType: 'video' | 'image'; folder: string; publicId?: string },
  ): Promise<UploadedAsset> {
    this.ensureConfigured();
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        {
          resource_type: options.resourceType,
          folder: options.folder,
          public_id: options.publicId,
        },
        (error, result) => {
          if (error || !result) return reject(error ?? new Error('Cloudinary upload returned no result'));
          resolve({ url: result.secure_url, publicId: result.public_id });
        },
      );
      stream.end(buffer);
    });
  }

  /** Upload a file from disk; chunked for large files. Overwrites an existing asset with the same publicId. */
  async uploadFile(
    path: string,
    options: { resourceType: 'video' | 'image'; publicId: string; sizeBytes: number },
  ): Promise<UploadedAsset> {
    this.ensureConfigured();
    const uploadOptions = {
      resource_type: options.resourceType,
      public_id: options.publicId,
      overwrite: true,
      invalidate: true,
    };

    const result = await new Promise<UploadApiResponse>((resolve, reject) => {
      const cb = (error?: unknown, res?: UploadApiResponse) => {
        if (error || !res) return reject(error ?? new Error('Cloudinary upload returned no result'));
        resolve(res);
      };
      if (options.resourceType === 'video' && options.sizeBytes > LARGE_UPLOAD_THRESHOLD_BYTES) {
        cloudinary.uploader.upload_large(path, { ...uploadOptions, chunk_size: CHUNK_SIZE_BYTES }, cb);
      } else {
        cloudinary.uploader.upload(path, uploadOptions, cb);
      }
    });

    return { url: result.secure_url, publicId: result.public_id, bytes: result.bytes };
  }

  async destroy(publicId: string, resourceType: 'video' | 'image'): Promise<void> {
    this.ensureConfigured();
    await cloudinary.uploader.destroy(publicId, { resource_type: resourceType, invalidate: true });
  }
}
