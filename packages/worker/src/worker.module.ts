import { Module } from '@nestjs/common';
import { PipelineService } from './pipeline.js';
import { ReconciliationService } from './reconciliation.service.js';
import { ScriptStageProcessor } from './processors/scriptStage.js';
import { TtsStageProcessor } from './processors/ttsStage.js';
import { VisualStageProcessor } from './processors/visualStage.js';
import { UploadStageProcessor } from './processors/uploadStage.js';
import { CloudinaryService } from './storage/cloudinary.service.js';
import { YoutubeClient } from './youtube/client.js';

@Module({
  providers: [
    PipelineService,
    ReconciliationService,
    ScriptStageProcessor,
    TtsStageProcessor,
    VisualStageProcessor,
    UploadStageProcessor,
    CloudinaryService,
    YoutubeClient,
  ],
})
export class WorkerModule {}
