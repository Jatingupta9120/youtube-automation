export const PIPELINE_STAGES = ['script', 'tts', 'visual', 'upload'] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export interface QueuePayload {
  jobId: string;
  stage: PipelineStage;
  attempt: number;
}

/** The single Redis list key every pipeline stage is pushed/popped from. */
export const PIPELINE_QUEUE_KEY = 'queue:pipeline';
