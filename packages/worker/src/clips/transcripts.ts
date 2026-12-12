import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import {
  CLIP_LIMITS,
  type ClipJobSettings,
  type HighlightCandidate,
  type Transcript,
  type TranscriptWord,
} from '@youtube-automation/core';

/** Atomic write (tmp + rename) so a crash never leaves a half-written transcript. */
export async function writeTranscript(path: string, transcript: Transcript): Promise<void> {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(transcript), 'utf-8');
  await rename(tmp, path);
}

export function countWords(transcript: Transcript): number {
  return transcript.segments.reduce((n, s) => n + (s.words?.length ?? 0), 0);
}

/**
 * Small mtime-validated cache: N parallel renders of the same job would
 * otherwise each parse the same (possibly multi-MB) transcript.
 */
const CACHE_SIZE = 4;
const cache = new Map<string, { mtimeMs: number; transcript: Transcript }>();

export async function readTranscript(path: string): Promise<Transcript> {
  const { mtimeMs } = await stat(path);
  const hit = cache.get(path);
  if (hit && hit.mtimeMs === mtimeMs) return hit.transcript;
  const transcript = JSON.parse(await readFile(path, 'utf-8')) as Transcript;
  cache.delete(path);
  cache.set(path, { mtimeMs, transcript });
  while (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return transcript;
}

/** Words overlapping [startSec, endSec] (absolute times), in order. */
export function wordsBetween(transcript: Transcript, startSec: number, endSec: number): TranscriptWord[] {
  const out: TranscriptWord[] = [];
  for (const seg of transcript.segments) {
    if (seg.end < startSec || seg.start > endSec) continue;
    for (const w of seg.words ?? []) {
      if (w.end > startSec && w.start < endSec) out.push(w);
    }
  }
  return out;
}

const clean = (s: unknown, max: number) =>
  (typeof s === 'string' ? s : '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Defensive normalisation of provider output (LLMs drift): valid finite
 * times inside the source, absolute length limits, no heavy overlaps
 * (keeps the higher score), bounded text fields, sorted by score desc,
 * at most clipCount.
 */
export function sanitizeCandidates(
  candidates: HighlightCandidate[],
  settings: Pick<ClipJobSettings, 'clipCount'>,
  sourceDurationSec?: number,
): HighlightCandidate[] {
  const maxEnd = sourceDurationSec && sourceDurationSec > 0 ? sourceDurationSec : Number.POSITIVE_INFINITY;

  const valid = candidates
    .filter((c) => c && Number.isFinite(c.startSec) && Number.isFinite(c.endSec))
    .map((c) => {
      const startSec = Math.max(0, c.startSec);
      let endSec = Math.min(maxEnd, c.endSec);
      if (endSec - startSec > CLIP_LIMITS.absoluteMaxClipSec) endSec = startSec + CLIP_LIMITS.absoluteMaxClipSec;
      return {
        startSec,
        endSec,
        title: clean(c.title, 100) || 'Untitled clip',
        hook: clean(c.hook, 140),
        reason: clean(c.reason, 600),
        score: Number.isFinite(c.score) ? Math.max(0, Math.min(100, c.score)) : 0,
        hashtags: (Array.isArray(c.hashtags) ? c.hashtags : [])
          .map((h) => clean(h, 40).replace(/^#+/, '').replace(/\s+/g, ''))
          .filter(Boolean)
          .slice(0, 10),
        emphasisTimes: (Array.isArray(c.emphasisTimes) ? c.emphasisTimes : []).filter(
          (t) => Number.isFinite(t) && t >= startSec && t <= endSec,
        ),
      } satisfies HighlightCandidate;
    })
    .filter((c) => c.endSec - c.startSec >= CLIP_LIMITS.absoluteMinClipSec)
    .sort((a, b) => b.score - a.score);

  const kept: HighlightCandidate[] = [];
  for (const c of valid) {
    const len = c.endSec - c.startSec;
    const overlapsHeavily = kept.some((k) => {
      const overlap = Math.min(k.endSec, c.endSec) - Math.max(k.startSec, c.startSec);
      return overlap > 0.5 * Math.min(len, k.endSec - k.startSec);
    });
    if (!overlapsHeavily) kept.push(c);
    if (kept.length >= settings.clipCount) break;
  }
  return kept;
}
