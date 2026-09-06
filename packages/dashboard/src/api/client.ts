// Deliberately a standalone type, not imported from @youtube-automation/core —
// that package pulls in mongoose/ioredis, which aren't meant for a browser bundle.
// Keep this shape in sync with packages/core/src/types/videoJob.ts by hand.
export interface VideoJob {
  _id: string;
  topic: string;
  status: string;
  providerConfig: { script: string; tts: string; visual: string };
  script?: { text: string; wordCount: number; estimatedDurationSec: number };
  audio?: { cloudinaryUrl: string; durationSec: number };
  visuals?: { cloudinaryUrl: string; thumbnailUrl?: string };
  review?: {
    readyAt?: string;
    title?: string;
    description?: string;
    tags?: string[];
    privacyStatus?: 'private' | 'unlisted' | 'public';
  };
  youtube?: { videoId?: string; uploadedAt?: string };
  error?: { stage?: string; message?: string };
  createdAt: string;
  updatedAt: string;
}

const BASE_URL = '/api';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? `Request failed: ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  listJobs: (status?: string) => request<VideoJob[]>(`/jobs${status ? `?status=${status}` : ''}`),
  getJob: (id: string) => request<VideoJob>(`/jobs/${id}`),
  createJob: (topic: string) =>
    request<VideoJob>('/jobs', { method: 'POST', body: JSON.stringify({ topic }) }),
  approveJob: (
    id: string,
    body: { title: string; description?: string; tags?: string[]; privacyStatus?: string; reviewedBy: string },
  ) => request<VideoJob>(`/jobs/${id}/approve`, { method: 'POST', body: JSON.stringify(body) }),
  rejectJob: (id: string, body: { reviewedBy: string; notes?: string }) =>
    request<VideoJob>(`/jobs/${id}/reject`, { method: 'POST', body: JSON.stringify(body) }),
};
