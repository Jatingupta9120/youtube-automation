import { Inject, Injectable, Logger } from '@nestjs/common';
import { VideoJob } from '@youtube-automation/core';
import { resolveVisualProvider } from '@youtube-automation/providers';
import { CloudinaryService } from '../storage/cloudinary.service.js';

@Injectable()
export class VisualStageProcessor {
  private readonly logger = new Logger(VisualStageProcessor.name);

  constructor(@Inject(CloudinaryService) private readonly cloudinary: CloudinaryService) {}

  async process(jobId: string): Promise<void> {
    const job = await VideoJob.findById(jobId).exec();
    if (!job) throw new Error(`Job ${jobId} not found`);
    if (!job.script?.text) throw new Error(`Job ${jobId} has no script`);
    if (!job.audio?.cloudinaryUrl) throw new Error(`Job ${jobId} has no audio`);

    job.status = 'visuals_generating';
    await job.save();

    const provider = resolveVisualProvider(job.providerConfig!.visual);
    this.logger.log(`Generating visuals for job ${jobId} via ${provider.name}`);

    const result = await provider.generateVisuals({
      script: job.script.text,
      audioUrl: job.audio.cloudinaryUrl,
      audioDurationSec: job.audio.durationSec ?? job.script.estimatedDurationSec ?? 30,
      captionsEnabled: true,
    });

    const uploaded = await this.cloudinary.uploadBuffer(result.videoBuffer, {
      resourceType: 'video',
      folder: 'youtube-automation/video',
      publicId: jobId,
    });

    let thumbnailUrl: string | undefined;
    if (result.thumbnailBuffer) {
      const thumb = await this.cloudinary.uploadBuffer(result.thumbnailBuffer, {
        resourceType: 'image',
        folder: 'youtube-automation/thumbnails',
        publicId: jobId,
      });
      thumbnailUrl = thumb.url;
    }

    job.visuals = {
      cloudinaryUrl: uploaded.url,
      publicId: uploaded.publicId,
      thumbnailUrl,
      provider: provider.name,
      // Mongoose's InferSchemaType wants its own DocumentArray type here, not
      // a plain array literal — a plain [] is what the schema's `default: []`
      // produces at runtime regardless, so the cast is safe.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      sourceImages: [] as any,
      generatedAt: new Date(),
    };

    // Pipeline stalls here by design — no further stage is enqueued until a
    // human calls POST /api/jobs/:id/approve.
    job.status = 'ready_for_review';
    job.review = { ...job.review, tags: job.review?.tags ?? [], readyAt: new Date() };
    await job.save();
  }
}
