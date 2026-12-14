import { Inject, Injectable, Logger } from '@nestjs/common';
import { VideoJob, loadEnv } from '@youtube-automation/core';
import { YoutubeClient } from '../youtube/client.js';

@Injectable()
export class UploadStageProcessor {
  private readonly logger = new Logger(UploadStageProcessor.name);

  constructor(@Inject(YoutubeClient) private readonly youtube: YoutubeClient) {}

  async process(jobId: string): Promise<void> {
    const job = await VideoJob.findById(jobId).exec();
    if (!job) throw new Error(`Job ${jobId} not found`);
    if (job.status !== 'approved') {
      throw new Error(`Job ${jobId} is not approved (status: ${job.status}) — refusing to upload`);
    }
    if (!job.visuals?.cloudinaryUrl) throw new Error(`Job ${jobId} has no final video to upload`);
    if (!job.review?.title) throw new Error(`Job ${jobId} is missing review metadata (title)`);

    job.status = 'uploading';
    await job.save();

    this.logger.log(`Uploading job ${jobId} to YouTube`);

    const { videoId } = await this.youtube.uploadVideo({
      videoUrl: job.visuals.cloudinaryUrl,
      title: job.review.title,
      description: job.review.description ?? undefined,
      tags: job.review.tags ?? undefined,
      privacyStatus: job.review.privacyStatus ?? loadEnv().YOUTUBE_DEFAULT_PRIVACY,
    });

    job.youtube = { videoId, uploadedAt: new Date() };
    job.status = 'uploaded';
    await job.save();
  }
}
