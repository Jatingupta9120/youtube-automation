import { Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { loadEnv } from '@youtube-automation/core';

export interface VideoMetadata {
  title: string;
  description?: string;
  tags?: string[];
  privacyStatus: 'private' | 'unlisted' | 'public';
  /** YouTube category id, e.g. '22' People & Blogs, '24' Entertainment. */
  categoryId?: string;
}

export interface UploadVideoInput extends VideoMetadata {
  videoUrl: string; // Cloudinary URL — streamed, not downloaded to disk first
}

export interface UploadStreamInput extends VideoMetadata {
  body: NodeJS.ReadableStream;
}

@Injectable()
export class YoutubeClient {
  private getClient() {
    const env = loadEnv();
    if (!env.YOUTUBE_CLIENT_ID || !env.YOUTUBE_CLIENT_SECRET || !env.YOUTUBE_REFRESH_TOKEN) {
      throw new Error(
        'YOUTUBE_CLIENT_ID / YOUTUBE_CLIENT_SECRET / YOUTUBE_REFRESH_TOKEN are required. ' +
          'Run `npm run youtube:auth` once to generate the refresh token (see scripts/youtube-auth.ts).',
      );
    }

    const oauth2Client = new google.auth.OAuth2(
      env.YOUTUBE_CLIENT_ID,
      env.YOUTUBE_CLIENT_SECRET,
      env.YOUTUBE_REDIRECT_URI,
    );
    oauth2Client.setCredentials({ refresh_token: env.YOUTUBE_REFRESH_TOKEN });
    return google.youtube({ version: 'v3', auth: oauth2Client });
  }

  /** Streams the video straight from a URL into YouTube's resumable upload — no local temp file. */
  async uploadVideo(input: UploadVideoInput): Promise<{ videoId: string }> {
    const { videoUrl, ...meta } = input;
    const res = await fetch(videoUrl);
    if (!res.ok || !res.body) {
      throw new Error(`Failed to fetch video for upload: ${res.status}`);
    }
    return this.uploadStream({ ...meta, body: Readable.fromWeb(res.body as never) });
  }

  /** Uploads from any readable stream (local file, Cloudinary fetch, ...). */
  async uploadStream(input: UploadStreamInput): Promise<{ videoId: string }> {
    const youtube = this.getClient();

    const response = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: input.title,
          description: input.description,
          tags: input.tags,
          categoryId: input.categoryId,
        },
        status: {
          privacyStatus: input.privacyStatus,
          selfDeclaredMadeForKids: false,
        },
      },
      media: {
        body: input.body,
      },
    });

    const videoId = response.data.id;
    if (!videoId) throw new Error('YouTube upload succeeded but returned no video id');
    return { videoId };
  }
}
