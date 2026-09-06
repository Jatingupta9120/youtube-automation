import { Injectable, NotFoundException } from '@nestjs/common';
import { VideoJob, enqueueStage, loadEnv, type VideoJobStatus } from '@youtube-automation/core';
import type { CreateJobDto } from './dto/create-job.dto.js';

@Injectable()
export class JobsService {
  async create(dto: CreateJobDto) {
    const env = loadEnv();

    const job = await VideoJob.create({
      topic: dto.topic,
      status: 'queued',
      providerConfig: {
        script: env.SCRIPT_PROVIDER,
        tts: env.TTS_PROVIDER,
        visual: env.VISUAL_PROVIDER,
      },
    });

    // The server only ever enqueues the FIRST stage. Every stage after this
    // is pushed by the worker itself once it finishes the previous one.
    await enqueueStage({ jobId: job.id, stage: 'script', attempt: 1 });

    return job;
  }

  async findAll(status?: VideoJobStatus) {
    const filter = status ? { status } : {};
    return VideoJob.find(filter).sort({ createdAt: -1 }).exec();
  }

  async findOne(id: string) {
    const job = await VideoJob.findById(id).exec();
    if (!job) throw new NotFoundException(`Job ${id} not found`);
    return job;
  }
}
