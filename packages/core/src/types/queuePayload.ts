export const PIPELINE_STAGES = ['script', 'tts', 'visual', 'upload'] as const;
export type PipelineStage = (typeof PIPELINE_STAGES)[number];

export interface QueuePayload {
  jobId: string;
  stage: PipelineStage;
  attempt: number;
}

/** The single Redis list key every pipeline stage is pushed/popped from. */
export const PIPELINE_QUEUE_KEY = 'queue:pipeline';

// ---------------------------------------------------------------------------
// Clip (reels) pipeline queue
// ---------------------------------------------------------------------------

/**
 * ingest → transcribe → select → render ×N (fan-out, one message per clip)
 *   → [human approve per clip] → upload (one message per clip)
 */
export const CLIP_STAGES = ['ingest', 'transcribe', 'select', 'render', 'upload'] as const;
export type ClipStage = (typeof CLIP_STAGES)[number];

export interface ClipQueuePayload {
  jobId: string;
  stage: ClipStage;
  /** Required for 'render' and 'upload' (per-clip stages). */
  clipIndex?: number;
  attempt: number;
}

/** Separate list so hour-long clip jobs never starve the topic pipeline. */
export const CLIP_QUEUE_KEY = 'queue:clips';
