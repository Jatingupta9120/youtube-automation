// Hand-mirrored from packages/core/src/types/clipJob.ts — the dashboard must
// not import @youtube-automation/core (it drags mongoose/ioredis into the
// browser bundle). Keep in sync by hand when the contract changes.

export type ClipJobStatus =
  | 'queued'
  | 'ingesting'
  | 'transcribing'
  | 'selecting'
  | 'rendering'
  | 'ready_for_review'
  | 'failed'
  | 'cancelled';

export type ClipStatus =
  | 'pending'
  | 'rendering'
  | 'rendered'
  | 'render_failed'
  | 'approved'
  | 'uploading'
  | 'uploaded'
  | 'upload_failed'
  | 'rejected';

export type CaptionStyle = 'bold-pop' | 'karaoke-highlight' | 'minimal';
export type ZoomIntensity = 'none' | 'subtle' | 'punchy';
export type ReelLayout = 'face-track' | 'blur-fit' | 'center';
export type PrivacyStatus = 'private' | 'unlisted' | 'public';

export interface ClipJobSettings {
  clipCount: number;
  minClipSec: number;
  maxClipSec: number;
  language?: string;
  captionStyle: CaptionStyle;
  zoomIntensity: ZoomIntensity;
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

export interface StoredAsset {
  url: string;
  storageKey: string;
  sizeBytes?: number;
}

export interface ClipReview {
  title?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: PrivacyStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  notes?: string;
}

export interface Clip {
  index: number;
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
  youtube?: { videoId?: string; uploadedAt?: string };
  error?: { message?: string; at?: string };
  attempts: number;
}

export interface ClipJob {
  _id: string;
  status: ClipJobStatus;
  source: {
    kind: 'url' | 'upload';
    url?: string;
    originalFilename?: string;
    title?: string;
    durationSec?: number;
    width?: number;
    height?: number;
    fps?: number;
    sizeBytes?: number;
  };
  settings: ClipJobSettings;
  providerConfig?: { transcription: string; highlight: string; renderer: string; storage: string };
  transcript?: { language?: string; wordCount?: number; provider?: string };
  clips: Clip[];
  progress?: { stage?: string; percent?: number; message?: string; updatedAt?: string };
  error?: { stage?: string; message?: string; attempts?: number; lastAttemptAt?: string };
  createdAt: string;
  updatedAt: string;
}

/** List endpoint returns a projection: clips carry only index/status/thumbnail/score. */
export type ClipJobSummary = Omit<ClipJob, 'clips'> & {
  clips: Pick<Clip, 'index' | 'status' | 'thumbnail' | 'score'>[];
};

export interface ApproveClipBody {
  title: string;
  description?: string;
  tags?: string[];
  privacyStatus?: PrivacyStatus;
  reviewedBy: string;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...init?.headers },
  });
  if (!res.ok) throw new Error(await errorMessage(res));
  return res.json() as Promise<T>;
}

async function errorMessage(res: Response): Promise<string> {
  const body = await res.json().catch(() => ({}));
  return formatError(body, res.status);
}

function formatError(body: unknown, status: number): string {
  const msg = (body as { message?: unknown })?.message;
  if (Array.isArray(msg)) return msg.join('; ');
  if (typeof msg === 'string') return msg;
  return `Request failed (${status})`;
}

export interface UploadHandle {
  promise: Promise<ClipJob>;
  abort: () => void;
}

/**
 * Multipart upload via XHR (fetch has no upload-progress events).
 * `onProgress` receives 0–1.
 */
export function uploadClipSource(
  file: File,
  settings: Partial<ClipJobSettings>,
  onProgress: (fraction: number) => void,
  idempotencyKey?: string,
): UploadHandle {
  const xhr = new XMLHttpRequest();
  const promise = new Promise<ClipJob>((resolve, reject) => {
    xhr.open('POST', '/api/clip-jobs/upload');
    xhr.responseType = 'json';
    if (idempotencyKey) xhr.setRequestHeader('Idempotency-Key', idempotencyKey);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve(xhr.response as ClipJob);
      else reject(new Error(formatError(xhr.response, xhr.status)));
    };
    xhr.onerror = () => reject(new Error('Network error during upload'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    const form = new FormData();
    form.append('settings', JSON.stringify(settings));
    form.append('file', file); // file last: lets the server read settings first
    xhr.send(form);
  });
  return { promise, abort: () => xhr.abort() };
}

export const clipsApi = {
  list: () => request<ClipJobSummary[]>('/clip-jobs'),
  get: (id: string) => request<ClipJob>(`/clip-jobs/${id}`),
  createFromUrl: (url: string, settings: Partial<ClipJobSettings>, idempotencyKey?: string) =>
    request<ClipJob>('/clip-jobs', {
      method: 'POST',
      body: JSON.stringify({ url, settings }),
      headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    }),
  retry: (id: string) => request<ClipJob>(`/clip-jobs/${id}/retry`, { method: 'POST' }),
  remove: (id: string) => request<{ id: string }>(`/clip-jobs/${id}`, { method: 'DELETE' }),
  approve: (id: string, index: number, body: ApproveClipBody) =>
    request<ClipJob>(`/clip-jobs/${id}/clips/${index}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  reject: (id: string, index: number, body: { reviewedBy: string; notes?: string }) =>
    request<ClipJob>(`/clip-jobs/${id}/clips/${index}/reject`, { method: 'POST', body: JSON.stringify(body) }),
  rerender: (id: string, index: number, body: { startSec?: number; endSec?: number; hook?: string } = {}) =>
    request<ClipJob>(`/clip-jobs/${id}/clips/${index}/rerender`, { method: 'POST', body: JSON.stringify(body) }),
};

// ---------------------------------------------------------------------------
// Presentation helpers shared by pages
// ---------------------------------------------------------------------------

export const TERMINAL_JOB_STATUSES: ClipJobStatus[] = ['ready_for_review', 'failed', 'cancelled'];

export const JOB_STEPS = [
  { key: 'ingest', label: 'Ingest', statuses: ['queued', 'ingesting'] },
  { key: 'transcribe', label: 'Transcribe', statuses: ['transcribing'] },
  { key: 'select', label: 'Find moments', statuses: ['selecting'] },
  { key: 'render', label: 'Render', statuses: ['rendering'] },
  { key: 'review', label: 'Review', statuses: ['ready_for_review'] },
] as const;

/** Index of the active step; failed jobs report the step that failed (from error.stage). */
export function activeStepIndex(job: Pick<ClipJob, 'status' | 'error'>): number {
  if (job.status === 'failed') {
    const map: Record<string, number> = { ingest: 0, transcribe: 1, select: 2, render: 3, upload: 4 };
    return map[job.error?.stage ?? ''] ?? 0;
  }
  const idx = JOB_STEPS.findIndex((s) => (s.statuses as readonly string[]).includes(job.status));
  return idx === -1 ? 0 : idx;
}

export function jobTitle(job: Pick<ClipJob, 'source'>): string {
  return job.source.title || job.source.originalFilename || job.source.url || 'Untitled source';
}

export function formatDuration(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec)) return '–';
  const s = Math.round(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function formatBytes(bytes?: number): string {
  if (!bytes) return '–';
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v >= 10 || i === 0 ? 0 : 1)} ${units[i]}`;
}

export function humanStatus(status: string): string {
  return status.replace(/_/g, ' ');
}
