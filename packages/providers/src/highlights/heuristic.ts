import type { HighlightCandidate, HighlightInput, HighlightProvider } from '@youtube-automation/core';
import { buildSentenceIndex, clipEndAt, clipStartAt, type SentenceIndex } from './sentences.js';
import { clamp, finalizeCandidates, resolveBounds, HOOK_MAX, TITLE_MAX, type RawCandidate } from './postprocess.js';
import { countHookHits, extractHashtags, isDanglingOpener, truncateWords } from './text.js';

/**
 * Deterministic, LLM-free scorer. Every sentence-aligned window within the
 * length bounds is scored on hook strength, speech density, punctuation
 * energy, completeness and dead air; the best window per start sentence is
 * returned as a candidate. Used standalone and to top up LLM results.
 */
export function heuristicCandidates(idx: SentenceIndex, input: HighlightInput): RawCandidate[] {
  const b = resolveBounds(input);
  const ss = idx.sentences;
  const target = clamp(b.min + (b.max - b.min) * 0.45, b.min, b.max);
  const out: RawCandidate[] = [];

  for (let i = 0; i < ss.length; i++) {
    let best: { j: number; score: number } | null = null;
    for (let j = i; j < ss.length; j++) {
      const dur = clipEndAt(idx, j) - clipStartAt(idx, i);
      // A lone over-long sentence still counts (snapping will word-cut it).
      if (dur > b.max && j > i) break;
      if (dur < b.min && j + 1 < ss.length) continue;
      const score = scoreWindow(idx, i, j, dur, target, b.max - b.min);
      if (!best || score > best.score) best = { j, score };
      if (dur > b.max) break;
    }
    if (!best) continue;

    const window = ss.slice(i, best.j + 1);
    const text = window.map((s) => s.text).join(' ');
    const first = window[0].text;
    const question = window.slice(0, 2).find((s) => s.text.trim().endsWith('?'))?.text;
    out.push({
      start: window[0].start,
      end: window[window.length - 1].end,
      title: truncateWords(first, TITLE_MAX),
      hook: truncateWords(question ?? first, HOOK_MAX),
      reason: describe(idx, i, best.j),
      score: best.score,
      hashtags: extractHashtags(text),
      emphasis: [],
      source: 'heuristic',
    });
  }
  return out;
}

const FILLER_RE = /\b(um+|uh+|you know|i guess|i mean|anyway|whatever|let me check|where were we|moving on|kind of|sort of)\b/i;

function scoreWindow(idx: SentenceIndex, i: number, j: number, dur: number, target: number, span: number): number {
  const ss = idx.sentences.slice(i, j + 1);
  const words = ss.reduce((n, s) => n + s.wordCount, 0);
  const speech = ss.reduce((t, s) => t + Math.max(0.01, s.end - s.start), 0);
  const text = ss.map((s) => s.text).join(' ');
  const first = ss[0].text;

  const wps = words / Math.max(1, speech);
  const fDensity = clamp((wps - 1.2) / (2.8 - 1.2), 0, 1);
  const fSilence = 1 - clamp((dur - speech) / dur / 0.35, 0, 1);

  const hookHits =
    countHookHits(first) + (first.includes('?') ? 1 : 0) + (/\d/.test(first) ? 1 : 0) + (/\byou(r)?\b/i.test(first) ? 0.5 : 0);
  const fHook = Math.min(1, hookHits / 2);
  const fBody = Math.min(1, countHookHits(text) / Math.max(1, dur / 10));
  const fPunct = Math.min(1, (text.match(/[?!]/g) ?? []).length / 3);
  const fComplete = ss[ss.length - 1].terminal ? 1 : 0.3;
  const fLen = 1 - clamp(Math.abs(dur - target) / Math.max(5, span), 0, 1);

  // Filler / low-energy sentences (hedges, verbal tics, unpunctuated mumbling) drag a window down.
  const filler = ss.filter((s) => FILLER_RE.test(s.text) || (!s.terminal && /^[a-z]/.test(s.text))).length;
  const fFocus = 1 - clamp((filler / ss.length) * 2, 0, 1);

  const raw =
    0.22 * fHook + 0.16 * fDensity + 0.14 * fBody + 0.08 * fPunct + 0.14 * fComplete +
    0.06 * fSilence + 0.06 * fLen + 0.14 * fFocus;
  const penalty = isDanglingOpener(first) ? 0.75 : 1;
  return Math.round(raw * penalty * 1000) / 10;
}

function describe(idx: SentenceIndex, i: number, j: number): string {
  const ss = idx.sentences.slice(i, j + 1);
  const text = ss.map((s) => s.text).join(' ');
  const parts: string[] = [];
  if (countHookHits(ss[0].text) > 0 || ss[0].text.includes('?')) parts.push('strong opening line');
  if ((text.match(/[?!]/g) ?? []).length >= 2) parts.push('high-energy delivery');
  if (/\d/.test(text)) parts.push('concrete numbers');
  if (ss[ss.length - 1].terminal) parts.push('ends on a complete thought');
  return `Auto-selected (heuristic): ${parts.length ? parts.join(', ') : 'dense, continuous speech'}.`;
}

export class HeuristicHighlightProvider implements HighlightProvider {
  readonly name = 'heuristic';

  async selectHighlights(input: HighlightInput): Promise<HighlightCandidate[]> {
    const idx = buildSentenceIndex(input.transcript);
    if (idx.sentences.length === 0) return [];
    return finalizeCandidates(idx, input, heuristicCandidates(idx, input));
  }
}
