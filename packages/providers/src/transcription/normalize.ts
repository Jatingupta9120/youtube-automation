import type { Transcript, TranscriptSegment, TranscriptWord } from '@youtube-automation/core';

/**
 * Defensive cleanup shared by all providers: trims words, drops empties,
 * enforces start ≤ end and monotonic word order, drops segments with no
 * words, and recomputes segment bounds from their words.
 */
export function normalizeTranscript(t: Transcript): Transcript {
  const segments: TranscriptSegment[] = [];
  let lastEnd = 0;
  for (const seg of t.segments ?? []) {
    const words: TranscriptWord[] = [];
    for (const w of seg.words ?? []) {
      const text = (w.text ?? '').trim();
      if (!text) continue;
      let start = Number(w.start);
      let end = Number(w.end);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
      if (start < lastEnd) start = lastEnd; // keep words monotonic (Whisper occasionally overlaps by a few ms)
      if (end < start) end = start;
      const word: TranscriptWord = { text, start: round3(start), end: round3(end) };
      if (typeof w.confidence === 'number') word.confidence = w.confidence;
      words.push(word);
      lastEnd = end;
    }
    if (words.length === 0) continue;
    segments.push({
      text: (seg.text ?? '').trim() || words.map((w) => w.text).join(' '),
      start: words[0].start,
      end: words[words.length - 1].end,
      words,
    });
  }
  const durationSec = Number(t.durationSec) || (segments.length ? segments[segments.length - 1].end : 0);
  return { language: t.language || 'unknown', durationSec, segments };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
