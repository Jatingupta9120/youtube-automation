import { Injectable, Logger } from '@nestjs/common';
import { VideoJob } from '@youtube-automation/core';
import { resolveScriptProvider } from '@youtube-automation/providers';

@Injectable()
export class ScriptStageProcessor {
  private readonly logger = new Logger(ScriptStageProcessor.name);

  async process(jobId: string): Promise<void> {
    const job = await VideoJob.findById(jobId).exec();
    if (!job) throw new Error(`Job ${jobId} not found`);

    job.status = 'script_generating';
    await job.save();

    // providerConfig is always set at job creation (see JobsService.create) —
    // non-null assertion here reflects that invariant, not a runtime guess.
    const provider = resolveScriptProvider(job.providerConfig!.script);
    this.logger.log(`Generating script for job ${jobId} via ${provider.name}`);

    const result = await provider.generateScript({ topic: job.topic });

    job.script = {
      text: result.text,
      wordCount: result.wordCount,
      estimatedDurationSec: result.estimatedDurationSec,
      provider: provider.name,
      generatedAt: new Date(),
    };
    job.status = 'script_done';
    await job.save();
  }
}
