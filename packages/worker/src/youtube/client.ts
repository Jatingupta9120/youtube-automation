import { Injectable } from '@nestjs/common';
import { Readable } from 'node:stream';
import { google } from 'googleapis';
import { loadEnv } from '@youtube-automation/core';

export interface UploadVideoInput {
  videoUrl: string; // Cloudinary URL — streamed, not downloaded to disk first
  title: string;
  description?: string;
  tags?: string[];
  privacyStatus: 'private' | 'unlisted' | 'public';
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

  /** Streams the video straight from Cloudinary into YouTube's resumable upload — no local temp file. */
  async uploadVideo(input: UploadVideoInput): Promise<{ videoId: string }> {
    const youtube = this.getClient();

    const res = await fetch(input.videoUrl);
    if (!res.ok || !res.body) {
      throw new Error(`Failed to fetch video from Cloudinary for upload: ${res.status}`);
    }
    const bodyStream = Readable.fromWeb(res.body as never);

    const response = await youtube.videos.insert({
      part: ['snippet', 'status'],
      requestBody: {
        snippet: {
          title: input.title,
          description: input.description,
          tags: input.tags,
        },
        status: {
          privacyStatus: input.privacyStatus,
        },
      },
      media: {
        body: bodyStream,
      },
    });

    const videoId = response.data.id;
    if (!videoId) throw new Error('YouTube upload succeeded but returned no video id');
    return { videoId };
  }
}
