import { Injectable, OnModuleInit } from '@nestjs/common';
import { v2 as cloudinary } from 'cloudinary';
import { loadEnv } from '@youtube-automation/core';

export interface UploadedAsset {
  url: string;
  publicId: string;
}

@Injectable()
export class CloudinaryService implements OnModuleInit {
  onModuleInit() {
    const env = loadEnv();
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
    });
  }

  async uploadBuffer(
    buffer: Buffer,
    options: { resourceType: 'video' | 'image'; folder: string; publicId?: string },
  ): Promise<UploadedAsset> {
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
}
