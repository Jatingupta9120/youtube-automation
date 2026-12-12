import type { Transcript, TranscriptWord } from '@youtube-automation/core';

/** Gap between words that ends a sentence even without punctuation. */
const PAUSE_BREAK_SEC = 0.6;
/** Hard cap so one unpunctuated ramble can't become a 2-minute "sentence". */
const MAX_SENTENCE_SEC = 20;
/** Lead-in before the first word / tail after the last word of a clip. */
export const LEAD_IN_SEC = 0.1;
export const TAIL_SEC = 0.25;

export interface Sentence {
  index: number;
  start: number; // first word start
  end: number; // last word end
  text: string;
  /** Inclusive indices into the flat word list. */
  firstWord: number;
  lastWord: number;
  wordCount: number;
  /** Ends with . ! ? … (a "complete" sentence rather than a pause/length break). */
  terminal: boolean;
}

export interface SentenceIndex {
  words: TranscriptWord[];
  sentences: Sentence[];
  durationSec: number;
}

const TERMINAL_RE = /[.!?…]["')\]]*$/;
const SOFT_BREAK_RE = /[,;:—–-]["')\]]*$/;

/** Flatten + sort words, dropping empties and fixing inverted timestamps. */
export function flattenWords(transcript: Transcript): TranscriptWord[] {
  const words: TranscriptWord[] = [];
  for (const seg of transcript.segments) {
    for (const w of seg.words ?? []) {
      const text = (w.text ?? '').trim();
      if (!text || !Number.isFinite(w.start) || !Number.isFinite(w.end)) continue;
      const start = Math.max(0, w.start);
      words.push({ ...w, text, start, end: Math.max(start, w.end) });
    }
  }
  words.sort((a, b) => a.start - b.start || a.end - b.end);
  return words;
}

/**
 * Groups words into sentences using terminal punctuation and pauses, with a
 * length cap (preferring to split at a comma) for unpunctuated ASR output.
 */
export function buildSentenceIndex(transcript: Transcript): SentenceIndex {
  const words = flattenWords(transcript);
  const sentences: Sentence[] = [];
  let first = 0;
  let lastSoftBreak = -1;

  const push = (from: number, to: number) => {
    if (to < from) return;
    const slice = words.slice(from, to + 1);
    const text = slice.map((w) => w.text).join(' ').replace(/\s+([,.!?;:…])/g, '$1');
    sentences.push({
      index: sentences.length,
      start: words[from].start,
      end: words[to].end,
      text,
      firstWord: from,
      lastWord: to,
      wordCount: slice.length,
      terminal: TERMINAL_RE.test(words[to].text),
    });
  };

  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = words[i + 1];
    if (SOFT_BREAK_RE.test(w.text)) lastSoftBreak = i;

    const isLast = !next;
    const terminal = TERMINAL_RE.test(w.text);
    const pause = next ? next.start - w.end >= PAUSE_BREAK_SEC : false;

    if (isLast || terminal || pause) {
      push(first, i);
      first = i + 1;
      lastSoftBreak = -1;
      continue;
    }

    if (w.end - words[first].start > MAX_SENTENCE_SEC) {
      // Too long: split at the last comma if it leaves a reasonable piece, else here.
      const cut = lastSoftBreak > first + 2 ? lastSoftBreak : i;
      push(first, cut);
      first = cut + 1;
      lastSoftBreak = -1;
    }
  }

  const durationSec = Math.max(transcript.durationSec || 0, words.length ? words[words.length - 1].end : 0);
  return { words, sentences, durationSec };
}

/** Clip start for a sentence: small lead-in, never before the midpoint of the gap to the previous word. */
export function clipStartAt(idx: SentenceIndex, sentenceIdx: number): number {
  const s = idx.sentences[sentenceIdx];
  const first = idx.words[s.firstWord];
  const prev = idx.words[s.firstWord - 1];
  const floor = prev ? (prev.end + first.start) / 2 : 0;
  return round2(Math.max(floor, first.start - LEAD_IN_SEC, 0));
}

/** Clip end for a sentence: small tail, never past the midpoint of the gap to the next word. */
export function clipEndAt(idx: SentenceIndex, sentenceIdx: number): number {
  const s = idx.sentences[sentenceIdx];
  const last = idx.words[s.lastWord];
  const next = idx.words[s.lastWord + 1];
  const ceil = next ? Math.max(last.end, (last.end + next.start) / 2) : idx.durationSec || last.end + TAIL_SEC;
  return round2(Math.min(ceil, last.end + TAIL_SEC));
}

/** Clip end right after an arbitrary word (used for word-level hard cuts). */
export function clipEndAtWord(idx: SentenceIndex, wordIdx: number): number {
  const last = idx.words[wordIdx];
  const next = idx.words[wordIdx + 1];
  const ceil = next ? Math.max(last.end, (last.end + next.start) / 2) : idx.durationSec || last.end + TAIL_SEC;
  return round2(Math.min(ceil, last.end + TAIL_SEC));
}

/** Index of the sentence containing t, or -1 if t falls in a gap / outside. */
export function sentenceContaining(idx: SentenceIndex, t: number): number {
  const ss = idx.sentences;
  let lo = 0;
  let hi = ss.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (t < ss[mid].start) hi = mid - 1;
    else if (t > ss[mid].end) lo = mid + 1;
    else return mid;
  }
  return -1;
}

/** First sentence starting at or after t (ss.length if none). */
export function sentenceAtOrAfter(idx: SentenceIndex, t: number): number {
  const ss = idx.sentences;
  let lo = 0;
  let hi = ss.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ss[mid].start < t) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Last sentence ending at or before t (-1 if none). */
export function sentenceAtOrBefore(idx: SentenceIndex, t: number): number {
  const ss = idx.sentences;
  let lo = 0;
  let hi = ss.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ss[mid].end <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Compact LLM-facing transcript lines: `[12.3-17.8] text`. */
export function formatSentenceLines(sentences: Sentence[]): string {
  return sentences.map((s) => `[${s.start.toFixed(1)}-${s.end.toFixed(1)}] ${s.text}`).join('\n');
}
