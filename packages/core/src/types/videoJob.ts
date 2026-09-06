export const VIDEO_JOB_STATUSES = [
  'queued',
  'script_generating',
  'script_done',
  'tts_generating',
  'tts_done',
  'visuals_generating',
  'visuals_done',
  'ready_for_review',
  'rejected',
  'approved',
  'uploading',
  'uploaded',
  'failed',
] as const;

export type VideoJobStatus = (typeof VIDEO_JOB_STATUSES)[number];

export interface ProviderConfigSnapshot {
  script: string;
  tts: string;
  visual: string;
}

export interface ScriptResult {
  text: string;
  wordCount: number;
  estimatedDurationSec: number;
  provider: string;
  generatedAt: Date;
}

export interface AudioResult {
  cloudinaryUrl: string;
  publicId: string;
  durationSec: number;
  provider: string;
  generatedAt: Date;
}

export interface VisualSourceImage {
  url: string;
  source: string;
}

export interface VisualsResult {
  cloudinaryUrl: string;
  publicId: string;
  thumbnailUrl?: string;
  provider: string;
  sourceImages: VisualSourceImage[];
  generatedAt: Date;
}

export interface ReviewInfo {
  readyAt?: Date;
  reviewedBy?: string;
  reviewedAt?: Date;
  decision?: 'approved' | 'rejected';
  notes?: string;
  title?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: 'private' | 'unlisted' | 'public';
}

export interface YoutubeInfo {
  videoId?: string;
  uploadedAt?: Date;
}

export interface ErrorInfo {
  stage?: string;
  message?: string;
  attempts?: number;
  lastAttemptAt?: Date;
}
