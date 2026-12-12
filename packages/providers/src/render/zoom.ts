import type { ZoomIntensity } from '@youtube-automation/core';

/** A word with times RELATIVE to clip start. */
export interface RelWord {
  text: string;
  start: number;
  end: number;
}

interface ZoomProfile {
  /** Slow push added across each sentence (subtle) or each beat (punchy). */
  push: number;
  /** Alternating base levels per beat (punchy only). */
  alternate?: { level: number; beatSec: number };
  /** Peak of a punch-in on an emphasis time. */
  punch: number;
  punchIn: number;
  punchHold: number;
  punchOut: number;
  /** Ease duration for base-level changes / push resets. */
  ease: number;
}

const PROFILES: Record<Exclude<ZoomIntensity, 'none'>, ZoomProfile> = {
  subtle: { push: 0.07, punch: 1.12, punchIn: 0.22, punchHold: 0.5, punchOut: 0.28, ease: 0.28 },
  punchy: {
    push: 0.03,
    alternate: { level: 1.15, beatSec: 3.5 },
    punch: 1.24,
    punchIn: 0.12,
    punchHold: 0.45,
    punchOut: 0.2,
    ease: 0.16,
  },
};

const smooth = (x: number) => {
  const c = Math.min(1, Math.max(0, x));
  return c * c * (3 - 2 * c);
};

/** Sentence-ish spans: break on terminal punctuation or a pause > 0.6s. */
export function sentenceStarts(words: RelWord[]): number[] {
  if (words.length === 0) return [0];
  const starts = [0];
  for (let i = 1; i < words.length; i++) {
    const prev = words[i - 1];
    if (/[.?!…]["')\]]*$/.test(prev.text.trim()) || words[i].start - prev.end > 0.6) starts.push(words[i].start);
  }
  return starts;
}

/** Snap beat boundaries (~every beatSec) to the nearest word start so zoom jumps land on speech rhythm. */
function beatStarts(words: RelWord[], durationSec: number, beatSec: number): number[] {
  const starts = [0];
  const candidates = words.map((w) => w.start);
  for (let t = beatSec; t < durationSec - 1; t += beatSec) {
    let best = t;
    let bestDist = Infinity;
    for (const c of candidates) {
      const d = Math.abs(c - t);
      if (d < bestDist && d < beatSec * 0.4) {
        bestDist = d;
        best = c;
      }
    }
    if (best - starts[starts.length - 1] > 1.2) starts.push(best);
  }
  return starts;
}

/**
 * Zoom factor per output frame (1 = no zoom). Pure and deterministic.
 *
 * - subtle: slow 1.0→1.07 push across each sentence (eased reset between
 *   sentences) + 1.12 punch-ins on emphasis times.
 * - punchy: base alternates 1.0 / 1.15 every ~3.5s beat (snapped to words),
 *   slight push within a beat, + 1.24 punch-ins on emphasis times.
 */
export function buildZoomCurve(opts: {
  intensity: ZoomIntensity;
  durationSec: number;
  fps: number;
  words: RelWord[];
  emphasisTimes: number[];
}): Float64Array {
  const n = Math.max(1, Math.ceil(opts.durationSec * opts.fps));
  const z = new Float64Array(n).fill(1);
  if (opts.intensity === 'none') return z;
  const p = PROFILES[opts.intensity];

  const segStarts = p.alternate
    ? beatStarts(opts.words, opts.durationSec, p.alternate.beatSec)
    : sentenceStarts(opts.words);
  const bounds = [...segStarts, opts.durationSec];

  // Base level per segment, and the push within it.
  const baseAt = (t: number): number => {
    let k = 0;
    while (k + 1 < segStarts.length && t >= segStarts[k + 1]) k++;
    const a = bounds[k];
    const b = bounds[k + 1];
    const level = p.alternate && k % 2 === 1 ? p.alternate.level : 1;
    const frac = b > a ? (t - a) / (b - a) : 0;
    return level + p.push * frac;
  };

  for (let f = 0; f < n; f++) z[f] = baseAt(f / opts.fps);

  // Ease every discontinuity at a segment boundary over p.ease seconds
  // (ending AT the boundary so the new level is in place when speech starts).
  for (let k = 1; k < segStarts.length; k++) {
    const tb = segStarts[k];
    const t0 = Math.max(bounds[k - 1], tb - p.ease);
    const f0 = Math.floor(t0 * opts.fps);
    const f1 = Math.min(n - 1, Math.round(tb * opts.fps));
    if (f1 <= f0) continue;
    const from = z[f0];
    const to = baseAt(tb + 1e-6);
    for (let f = f0; f <= f1; f++) z[f] = from + (to - from) * smooth((f - f0) / (f1 - f0));
  }

  // Punch-ins: z = max(base, envelope).
  for (const e of opts.emphasisTimes) {
    if (e < 0 || e > opts.durationSec) continue;
    const tIn = e - p.punchIn;
    const tHold = e + p.punchHold;
    const tOut = tHold + p.punchOut;
    const fStart = Math.max(0, Math.floor(tIn * opts.fps));
    const fEnd = Math.min(n - 1, Math.ceil(tOut * opts.fps));
    for (let f = fStart; f <= fEnd; f++) {
      const t = f / opts.fps;
      let env: number;
      if (t < e) env = smooth((t - tIn) / p.punchIn);
      else if (t <= tHold) env = 1;
      else env = 1 - smooth((t - tHold) / p.punchOut);
      const target = 1 + (p.punch - 1) * env;
      if (target > z[f]) z[f] = target;
    }
  }
  return z;
}
