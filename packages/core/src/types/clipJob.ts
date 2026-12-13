/**
 * Clip (reels) pipeline — long source video (URL or upload) → N vertical
 * 9:16 short clips with subject-tracked reframing, punch-in zooms and
 * word-synced captions, ready for YouTube Shorts.
 *
 * This file is the CONTRACT shared by server, worker, providers and
 * (mirrored by hand) the dashboard. Change it deliberately.
 */

export const CLIP_JOB_STATUSES = [
  'queued',
  'ingesting', // downloading URL / probing uploaded file
  'transcribing', // speech → word-level timestamps
  'selecting', // picking the N best moments
  'rendering', // per-clip render fan-out in progress
  'ready_for_review', // every clip reached a terminal render state (≥1 rendered)
  'failed',
  'cancelled',
] as const;
export type ClipJobStatus = (typeof CLIP_JOB_STATUSES)[number];

/** Jobs a worker is (or will be) working on — counts toward concurrency limits and stale-job sweeps. */
export const ACTIVE_CLIP_JOB_STATUSES: readonly ClipJobStatus[] = [
  'queued',
  'ingesting',
  'transcribing',
  'selecting',
  'rendering',
];

export const CLIP_STATUSES = [
  'pending', // selected, waiting for a render slot
  'rendering',
  'rendered', // ready for human review
  'render_failed',
  'approved', // human approved → upload enqueued
  'uploading',
  'uploaded',
  'upload_failed',
  'rejected',
] as const;
export type ClipStatus = (typeof CLIP_STATUSES)[number];

export const CAPTION_STYLES = ['bold-pop', 'karaoke-highlight', 'minimal'] as const;
export type CaptionStyle = (typeof CAPTION_STYLES)[number];

export const ZOOM_INTENSITIES = ['none', 'subtle', 'punchy'] as const;
export type ZoomIntensity = (typeof ZOOM_INTENSITIES)[number];

export const REEL_LAYOUTS = ['face-track', 'blur-fit', 'center'] as const;
export type ReelLayout = (typeof REEL_LAYOUTS)[number];

export type SourceKind = 'url' | 'upload';

export interface ClipJobSettings {
  /** How many reels to produce. Default 10, range 1–20. */
  clipCount: number;
  /** Clip length bounds in seconds. Defaults 20 / 60 (Shorts allows up to 180). */
  minClipSec: number;
  maxClipSec: number;
  /** ISO-639-1 code; undefined = auto-detect. */
  language?: string;
  captionStyle: CaptionStyle;
  zoomIntensity: ZoomIntensity;
  /** Burn the clip's hook line as a title card for the first ~2.5s. */
  showHook: boolean;
}

export const DEFAULT_CLIP_SETTINGS: ClipJobSettings = {
  clipCount: 10,
  minClipSec: 20,
  maxClipSec: 60,
  captionStyle: 'karaoke-highlight',
  zoomIntensity: 'subtle',
  showHook: true,
};

export const CLIP_LIMITS = {
  minClipCount: 1,
  maxClipCount: 20,
  absoluteMinClipSec: 8,
  absoluteMaxClipSec: 180,
} as const;

/** What `source.localPath` contains. */
export const SOURCE_MEDIA = ['full', 'audio'] as const;
export type SourceMedia = (typeof SOURCE_MEDIA)[number];

export interface SourceInfo {
  kind: SourceKind;
  /** Original URL (kind === 'url'). */
  url?: string;
  /** Original browser filename (kind === 'upload'). */
  originalFilename?: string;
  /** Absolute path of the source media on the worker's disk (inside MEDIA_DIR). */
  localPath?: string;
  /**
   * 'audio': localPath holds only the audio track; each clip's video is
   * fetched from `url` on demand (smart URL fetch). Absent = full video.
   */
  media?: SourceMedia;
  title?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  fps?: number;
  sizeBytes?: number;
}

/** All times are absolute seconds from the start of the SOURCE video. */
export interface TranscriptWord {
  text: string;
  start: number;
  end: number;
  confidence?: number;
}

export interface TranscriptSegment {
  text: string;
  start: number;
  end: number;
  words: TranscriptWord[];
}

export interface Transcript {
  language: string;
  durationSec: number;
  segments: TranscriptSegment[];
}

export interface HighlightCandidate {
  startSec: number;
  endSec: number;
  /** Short punchy title, usable as the YouTube Shorts title (without #Shorts). */
  title: string;
  /** One-line on-screen hook for the first seconds. */
  hook: string;
  /** Why this moment works — shown to the reviewer. */
  reason: string;
  /** 0–100 virality/quality estimate; candidates are returned sorted desc. */
  score: number;
  hashtags: string[];
  /** Absolute timestamps (s) of words worth a punch-in zoom. Optional. */
  emphasisTimes?: number[];
}

export interface StoredAsset {
  /** Browser-reachable URL: `/media/<key>` for local storage, https URL for Cloudinary. */
  url: string;
  /** Storage key relative to the storage root, e.g. `jobs/<id>/clips/clip-01.mp4`. */
  storageKey: string;
  /** Present for local storage: absolute path on disk. */
  localPath?: string;
  sizeBytes?: number;
}

export interface ClipReview {
  title?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: 'private' | 'unlisted' | 'public';
  reviewedBy?: string;
  reviewedAt?: Date;
  notes?: string;
}

export interface ClipRecord {
  index: number; // 0-based, stable
  status: ClipStatus;
  startSec: number;
  endSec: number;
  title: string;
  hook: string;
  reason: string;
  score: number;
  hashtags: string[];
  emphasisTimes: number[];
  durationSec?: number;
  layout?: ReelLayout;
  video?: StoredAsset;
  thumbnail?: StoredAsset;
  review?: ClipReview;
  youtube?: { videoId?: string; uploadedAt?: Date };
  error?: { message?: string; at?: Date };
  attempts: number;
}

export interface ClipJobProgress {
  stage?: string;
  /** 0–100 within the current stage. */
  percent?: number;
  message?: string;
  updatedAt?: Date;
}
