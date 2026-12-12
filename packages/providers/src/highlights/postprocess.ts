import type { HighlightCandidate, HighlightInput } from '@youtube-automation/core';
import { CLIP_LIMITS } from '@youtube-automation/core';
import {
  clipEndAt,
  clipEndAtWord,
  clipStartAt,
  round2,
  sentenceAtOrAfter,
  sentenceAtOrBefore,
  sentenceContaining,
  type SentenceIndex,
} from './sentences.js';
import { cleanHashtags, cleanTitle, isDanglingOpener, pickEmphasisTimes, truncateWords } from './text.js';

export const TITLE_MAX = 70;
export const HOOK_MAX = 60;

/** A candidate before snapping — raw model output or heuristic window. */
export interface RawCandidate {
  start: number;
  end: number;
  title: string;
  hook: string;
  reason: string;
  score: number;
  hashtags: string[];
  emphasis: number[];
  source: 'llm' | 'heuristic';
}

export interface Span {
  startIdx: number; // first sentence (inclusive)
  endIdx: number; // last sentence (inclusive)
  start: number;
  end: number;
}

interface Snapped extends Span {
  cand: RawCandidate;
}

export interface Bounds {
  min: number;
  max: number;
}

/** Sanitise requested bounds against the contract's absolute limits. */
export function resolveBounds(input: Pick<HighlightInput, 'minClipSec' | 'maxClipSec'>): Bounds {
  const max = clamp(input.maxClipSec || 60, CLIP_LIMITS.absoluteMinClipSec, CLIP_LIMITS.absoluteMaxClipSec);
  const min = clamp(input.minClipSec || 20, CLIP_LIMITS.absoluteMinClipSec, max);
  return { min, max };
}

/**
 * Snap a raw [start, end] to sentence boundaries and fit it into [min, max].
 * Returns null when the transcript can't produce a valid clip there.
 */
export function snapSpan(idx: SentenceIndex, rawStart: number, rawEnd: number, b: Bounds): Span | null {
  const ss = idx.sentences;
  const n = ss.length;
  if (n === 0) return null;

  let s = clamp(rawStart, 0, idx.durationSec);
  let e = clamp(rawEnd, 0, idx.durationSec);
  if (e <= s) e = Math.min(idx.durationSec, s + b.min);

  // --- start: sentence containing s (or the next one if s is in its tail / a gap)
  let c = sentenceContaining(idx, s);
  if (c >= 0) {
    const sent = ss[c];
    const frac = (s - sent.start) / Math.max(0.01, sent.end - sent.start);
    if (frac > 0.7 && c + 1 < n && ss[c + 1].start - s <= 3) c += 1;
  } else {
    c = sentenceAtOrAfter(idx, s);
    if (c >= n) c = n - 1;
  }

  // --- end: sentence containing e (or the previous one if e barely entered a long sentence)
  let d = sentenceContaining(idx, e);
  if (d >= 0) {
    const sent = ss[d];
    const frac = (e - sent.start) / Math.max(0.01, sent.end - sent.start);
    if (frac < 0.2 && sent.end - sent.start > 4 && d - 1 >= c) d -= 1;
  } else {
    d = sentenceAtOrBefore(idx, e);
  }
  if (d < c) d = c;

  // Standalone check: a clip opening on a back-reference ("That is why…",
  // "And then…") needs its setup line, if it is contiguous and still fits.
  if (c > 0 && isDanglingOpener(ss[c].text) && ss[c].start - ss[c - 1].end < 1.5) {
    if (clipEndAt(idx, d) - clipStartAt(idx, c - 1) <= b.max) c -= 1;
  }

  return fitBounds(idx, c, d, b);
}

/** Grow/shrink a sentence range until its duration is within bounds. */
export function fitBounds(idx: SentenceIndex, c: number, d: number, b: Bounds): Span | null {
  const n = idx.sentences.length;
  const dur = (from: number, to: number) => clipEndAt(idx, to) - clipStartAt(idx, from);

  // Grow: prefer adding sentences at the end (keeps the chosen hook).
  while (dur(c, d) < b.min) {
    const growEnd = d + 1 < n ? dur(c, d + 1) : Infinity;
    const growStart = c > 0 ? dur(c - 1, d) : Infinity;
    if (!Number.isFinite(growEnd) && !Number.isFinite(growStart)) break;
    if (Number.isFinite(growEnd) && (growEnd <= b.max || growStart > b.max)) d += 1;
    else c -= 1;
  }

  // Shrink from the end while it stays ≥ min.
  while (dur(c, d) > b.max && d > c && dur(c, d - 1) >= b.min) d -= 1;

  const start = clipStartAt(idx, c);
  let end = clipEndAt(idx, d);

  if (end - start > b.max) {
    // Still too long (a very long sentence): cut at a word boundary,
    // preferring the latest word that closes a clause.
    const firstWord = idx.sentences[c].firstWord;
    const lastWord = idx.sentences[d].lastWord;
    let best = -1;
    let bestClause = -1;
    for (let w = firstWord; w <= lastWord; w++) {
      const len = clipEndAtWord(idx, w) - start;
      if (len > b.max) break;
      if (len >= b.min) {
        best = w;
        if (/[,.!?;:…]["')\]]*$/.test(idx.words[w].text)) bestClause = w;
      }
    }
    const cut = bestClause >= 0 ? bestClause : best;
    if (cut < 0) return null;
    end = clipEndAtWord(idx, cut);
  }

  if (end - start < b.min - 0.01 || end - start > b.max + 0.01) return null;
  return { startIdx: c, endIdx: d, start: round2(start), end: round2(end) };
}

function overlaps(a: Span, b: Span): boolean {
  return a.start < b.end - 1e-6 && b.start < a.end - 1e-6;
}

/**
 * Try to keep a lower-ranked candidate that collides with accepted clips by
 * trimming its TAIL (never its opening — the model's title/hook describe the
 * opening), then re-fitting bounds. Returns null if that can't be done.
 */
function salvage(idx: SentenceIndex, span: Span, accepted: Span[], b: Bounds): Span | null {
  const isFree = (i: number) =>
    !accepted.some((a) => idx.sentences[i].start < a.end && a.start < idx.sentences[i].end);
  if (!isFree(span.startIdx)) return null;
  let last = span.startIdx;
  while (last + 1 <= span.endIdx && isFree(last + 1)) last++;
  const refit = fitBounds(idx, span.startIdx, last, b);
  if (!refit || refit.startIdx !== span.startIdx || accepted.some((a) => overlaps(a, refit))) return null;
  return refit;
}

/**
 * The accuracy step: snap every candidate to sentence boundaries, enforce
 * length bounds, drop/salvage overlaps (higher score wins), top up from
 * `fill` if short, and return ≤ clipCount clips sorted by score desc.
 */
export function finalizeCandidates(
  idx: SentenceIndex,
  input: HighlightInput,
  primary: RawCandidate[],
  fill: RawCandidate[] = [],
): HighlightCandidate[] {
  const b = resolveBounds(input);
  const want = clamp(Math.round(input.clipCount || 10), 1, CLIP_LIMITS.maxClipCount);
  const accepted: Snapped[] = [];

  const consider = (cands: RawCandidate[], allowSalvage: boolean) => {
    const snapped = cands
      .map((cand) => {
        const span = snapSpan(idx, cand.start, cand.end, b);
        return span ? { ...span, cand } : null;
      })
      .filter((x): x is Snapped => x !== null)
      .sort((x, y) => y.cand.score - x.cand.score || x.start - y.start);

    for (const s of snapped) {
      if (accepted.length >= want) return;
      if (!accepted.some((a) => overlaps(a, s))) {
        accepted.push(s);
        continue;
      }
      // Near-duplicate of an accepted clip (same moment from another chunk) → drop.
      const dup = accepted.some((a) => iou(a, s) > 0.5);
      if (dup) continue;
      // Heuristic fill already has one window per start sentence, so shrinking a
      // colliding one would only produce a worse-starting duplicate: skip instead.
      if (!allowSalvage) continue;
      const rescued = salvage(idx, s, accepted, b);
      if (rescued) accepted.push({ ...rescued, cand: s.cand });
    }
  };

  consider(primary, true);
  if (accepted.length < want && fill.length) {
    // Top-ups are lower-confidence than primary picks: rank them strictly below.
    const floor = accepted.length ? Math.min(...accepted.map((a) => a.cand.score)) : Infinity;
    const cap = Number.isFinite(floor) ? Math.max(0, floor - 1) : 100;
    consider(fill.map((f) => ({ ...f, score: Math.min(f.score, cap) })), false);
  }

  return accepted
    .map((s) => toHighlight(idx, s, input.sourceTitle))
    .sort((x, y) => y.score - x.score || x.startSec - y.startSec);
}

function toHighlight(idx: SentenceIndex, s: Snapped, sourceTitle?: string): HighlightCandidate {
  const sentences = idx.sentences.slice(s.startIdx, s.endIdx + 1);
  const text = sentences.map((x) => x.text).join(' ');
  const firstSentence = sentences[0]?.text ?? '';

  // Small models sometimes just echo the video title — that is not a clip title.
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const echoesSource = !!sourceTitle && !!s.cand.title && norm(s.cand.title) === norm(sourceTitle);
  const rawTitle = echoesSource ? s.cand.hook || firstSentence : s.cand.title || firstSentence;
  const title = cleanTitle(rawTitle, TITLE_MAX) || truncateWords(firstSentence, TITLE_MAX);
  const hook =
    cleanTitle(s.cand.hook || '', HOOK_MAX) ||
    truncateWords(isDanglingOpener(firstSentence) ? title : firstSentence, HOOK_MAX);

  return {
    startSec: s.start,
    endSec: s.end,
    title,
    hook,
    reason: (s.cand.reason || '').trim().slice(0, 300) || 'Selected for strong standalone content.',
    score: Math.round(clamp(s.cand.score, 0, 100)),
    hashtags: cleanHashtags(s.cand.hashtags, text),
    emphasisTimes: pickEmphasisTimes(idx.words, s.start, s.end, s.cand.emphasis),
  };
}

export function iou(a: { start: number; end: number }, b: { start: number; end: number }): number {
  const inter = Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
  const union = Math.max(a.end, b.end) - Math.min(a.start, b.start);
  return union > 0 ? inter / union : 0;
}

export function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.min(hi, Math.max(lo, n));
}
