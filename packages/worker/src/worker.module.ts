import { Module } from '@nestjs/common';
import { PipelineService } from './pipeline.js';
import { ReconciliationService } from './reconciliation.service.js';
import { ScriptStageProcessor } from './processors/scriptStage.js';
import { TtsStageProcessor } from './processors/ttsStage.js';
import { VisualStageProcessor } from './processors/visualStage.js';
import { UploadStageProcessor } from './processors/uploadStage.js';
import { CloudinaryService } from './storage/cloudinary.service.js';
import { MediaStorageResolver } from './storage/mediaStorage.js';
import { YoutubeClient } from './youtube/client.js';
import { CLIP_PIPELINE_CONFIG, DEFAULT_CLIP_PIPELINE_CONFIG } from './clips/clipConfig.js';
import { CLIP_PROVIDERS, DefaultClipProviders } from './clips/clipProviders.js';
import { ClipJobStore } from './clips/clipJobStore.js';
import { DelayedEnqueuer, LivenessService } from './clips/liveness.js';
import { IngestStage, SelectStage, TranscribeStage } from './clips/stages/jobStages.js';
import { RenderStage, UploadStage } from './clips/stages/clipStages.js';
import { ClipPipelineService } from './clips/clipPipeline.service.js';
import { ClipReconciliationService } from './clips/clipReconciliation.service.js';
import { ClipSourceResolver } from './clips/clipSource.js';

@Module({
  providers: [
    // Topic → narrated video pipeline
    PipelineService,
    ReconciliationService,
    ScriptStageProcessor,
    TtsStageProcessor,
    VisualStageProcessor,
    UploadStageProcessor,

    // Shared infrastructure
    CloudinaryService,
    MediaStorageResolver,
    YoutubeClient,

    // Source video → reels pipeline
    { provide: CLIP_PIPELINE_CONFIG, useValue: DEFAULT_CLIP_PIPELINE_CONFIG },
    { provide: CLIP_PROVIDERS, useClass: DefaultClipProviders },
    ClipJobStore,
    LivenessService,
    DelayedEnqueuer,
    ClipSourceResolver,
    IngestStage,
    TranscribeStage,
    SelectStage,
    RenderStage,
    UploadStage,
    ClipPipelineService,
    ClipReconciliationService,
  ],
})
export class WorkerModule {}
