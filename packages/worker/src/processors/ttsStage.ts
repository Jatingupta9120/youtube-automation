import { Inject, Injectable, Logger } from '@nestjs/common';
import { VideoJob } from '@youtube-automation/core';
import { resolveTTSProvider } from '@youtube-automation/providers';
import { CloudinaryService } from '../storage/cloudinary.service.js';

@Injectable()
export class TtsStageProcessor {
  private readonly logger = new Logger(TtsStageProcessor.name);

  constructor(@Inject(CloudinaryService) private readonly cloudinary: CloudinaryService) {}

  async process(jobId: string): Promise<void> {
    const job = await VideoJob.findById(jobId).exec();
    if (!job) throw new Error(`Job ${jobId} not found`);
    if (!job.script?.text) throw new Error(`Job ${jobId} has no script to synthesize`);

    job.status = 'tts_generating';
    await job.save();

    const provider = resolveTTSProvider(job.providerConfig!.tts);
    this.logger.log(`Synthesizing voiceover for job ${jobId} via ${provider.name}`);

    const result = await provider.synthesize({ text: job.script.text });

    const uploaded = await this.cloudinary.uploadBuffer(result.audioBuffer, {
      resourceType: 'video', // Cloudinary treats audio-only files under the "video" resource type
      folder: 'youtube-automation/audio',
      publicId: jobId,
    });

    job.audio = {
      cloudinaryUrl: uploaded.url,
      publicId: uploaded.publicId,
      durationSec: result.durationSec,
      provider: provider.name,
      generatedAt: new Date(),
    };
    job.status = 'tts_done';
    await job.save();
  }
}
