import type {
  CaptionStyle,
  HighlightCandidate,
  ReelLayout,
  StoredAsset,
  Transcript,
  TranscriptWord,
  ZoomIntensity,
} from '../types/clipJob.js';

/** Progress callback: percent 0–100 within the current operation. */
export type ProgressFn = (percent: number, message?: string) => void;

// ---------------------------------------------------------------------------
// Ingest
// ---------------------------------------------------------------------------

export interface MediaProbe {
  durationSec: number;
  /** 0 when the file has no video stream (audio-only source). */
  width: number;
  height: number;
  fps: number;
  hasAudio: boolean;
  sizeBytes: number;
}

export interface IngestUrlInput {
  url: string;
  /** Directory to download into (exists). */
  destDir: string;
  /** Reject sources longer than this. */
  maxDurationSec: number;
  /**
   * Fetch only the audio track (enough to transcribe and pick moments). The
   * video for each clip is fetched later, section by section. Sites without a
   * separate audio stream still return a full file: check `hasVideo`.
   */
  audioOnly?: boolean;
  onProgress?: ProgressFn;
}

export interface IngestResult extends MediaProbe {
  localPath: string;
  title?: string;
}

export interface SourceIngestor {
  readonly name: string;
  /** Download a URL (YouTube or any yt-dlp-supported site / direct media link). */
  ingestUrl(input: IngestUrlInput): Promise<IngestResult>;
  /** Probe an already-local file (uploads). Throws if it has no video stream. */
  probe(localPath: string): Promise<MediaProbe>;
}

export interface FetchSectionInput {
  url: string;
  /** Absolute source seconds. */
  startSec: number;
  endSec: number;
  /** Directory to write into (exists, owned by this call). */
  destDir: string;
  onProgress?: ProgressFn;
}

/** Downloads one time range of a remote video (the part a single reel needs). */
export interface SourceSectionFetcher {
  readonly name: string;
  fetchSection(input: FetchSectionInput): Promise<{ localPath: string } & MediaProbe>;
}

// ---------------------------------------------------------------------------
// Transcription
// ---------------------------------------------------------------------------

export interface TranscriptionInput {
  /** Any audio/video file ffmpeg can read. */
  mediaPath: string;
  /** Scratch directory owned by this call. */
  workDir: string;
  /** ISO-639-1; undefined = auto-detect. */
  language?: string;
  onProgress?: ProgressFn;
}

export interface TranscriptionProvider {
  readonly name: string;
  /** Must return WORD-level timestamps (absolute seconds). */
  transcribe(input: TranscriptionInput): Promise<Transcript>;
}

// ---------------------------------------------------------------------------
// Highlight selection
// ---------------------------------------------------------------------------

export interface HighlightInput {
  transcript: Transcript;
  sourceTitle?: string;
  clipCount: number;
  minClipSec: number;
  maxClipSec: number;
}

export interface HighlightProvider {
  readonly name: string;
  /**
   * Returns up to clipCount NON-OVERLAPPING candidates, sorted by score desc,
   * each within [minClipSec, maxClipSec] and snapped to word boundaries.
   */
  selectHighlights(input: HighlightInput): Promise<HighlightCandidate[]>;
}

// ---------------------------------------------------------------------------
// Reel rendering (reframe + zoom + captions + encode)
// ---------------------------------------------------------------------------

export interface ReelRenderInput {
  sourcePath: string;
  startSec: number;
  endSec: number;
  /** Words inside [startSec, endSec], ABSOLUTE source timestamps. */
  words: TranscriptWord[];
  hook?: string;
  showHook: boolean;
  captionStyle: CaptionStyle;
  zoomIntensity: ZoomIntensity;
  emphasisTimes: number[];
  /** Final mp4 path to write (1080x1920, H.264/AAC, faststart). */
  outPath: string;
  /** JPEG thumbnail path to write. */
  thumbnailPath: string;
  /** Scratch directory owned by this call. */
  workDir: string;
  onProgress?: ProgressFn;
}

export interface ReelRenderResult {
  outPath: string;
  thumbnailPath: string;
  durationSec: number;
  layout: ReelLayout;
}

export interface ReelRenderer {
  readonly name: string;
  render(input: ReelRenderInput): Promise<ReelRenderResult>;
}

// ---------------------------------------------------------------------------
// Storage for rendered outputs
// ---------------------------------------------------------------------------

export interface MediaStorage {
  readonly name: string;
  /** Persist a local file under `key` and return a browser-reachable asset. */
  put(localPath: string, key: string, contentType: string): Promise<StoredAsset>;
  /** Open a readable stream of a stored asset (used by the YouTube upload). */
  openRead(asset: StoredAsset): Promise<NodeJS.ReadableStream>;
  remove(asset: StoredAsset): Promise<void>;
}
