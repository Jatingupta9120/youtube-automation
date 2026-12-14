import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { VideoJob, enqueueStage, loadEnv } from '@youtube-automation/core';
import type { ApproveJobDto } from './dto/approve-job.dto.js';
import type { RejectJobDto } from './dto/reject-job.dto.js';

@Injectable()
export class ReviewService {
  async approve(jobId: string, dto: ApproveJobDto) {
    const job = await this.loadReviewableJob(jobId);

    job.review = {
      ...job.review,
      reviewedBy: dto.reviewedBy,
      reviewedAt: new Date(),
      decision: 'approved',
      notes: dto.notes,
      title: dto.title,
      description: dto.description,
      tags: dto.tags ?? [],
      privacyStatus: dto.privacyStatus ?? loadEnv().YOUTUBE_DEFAULT_PRIVACY,
    };
    job.status = 'approved';
    await job.save();

    // The ONLY place the 'upload' stage gets enqueued — approval is the gate.
    await enqueueStage({ jobId: job.id, stage: 'upload', attempt: 1 });

    return job;
  }

  async reject(jobId: string, dto: RejectJobDto) {
    const job = await this.loadReviewableJob(jobId);

    job.review = {
      ...job.review,
      tags: job.review?.tags ?? [],
      reviewedBy: dto.reviewedBy,
      reviewedAt: new Date(),
      decision: 'rejected',
      notes: dto.notes,
    };
    job.status = 'rejected';
    await job.save();

    // Terminal state — no auto-regeneration. Operator re-submits a fresh
    // topic via POST /api/jobs if they want another attempt.
    return job;
  }

  private async loadReviewableJob(jobId: string) {
    const job = await VideoJob.findById(jobId).exec();
    if (!job) throw new NotFoundException(`Job ${jobId} not found`);
    if (job.status !== 'ready_for_review') {
      throw new ConflictException(
        `Job ${jobId} is not ready for review (current status: ${job.status})`,
      );
    }
    return job;
  }
}
