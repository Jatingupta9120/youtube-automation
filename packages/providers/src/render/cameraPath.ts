import type { FaceBox, TrackingResult } from './tracking.js';

/**
 * Virtual-camera planning for 9:16 reframing. Everything here is PURE
 * (no I/O) so it can be unit-tested with synthetic tracking data.
 *
 * Coordinate system: source display pixels. A "window" is the crop rect
 * (x, y, w, h) that becomes the full 1080x1920 output frame.
 */

export const TARGET_ASPECT = 9 / 16;

/** Faces smaller than this (fraction of frame height) are ignored — e.g. tiny background people. */
const MIN_FACE_H = 0.06;
const MIN_FACE_SCORE = 0.6;
/** Head centre lands this far down the window (≈ upper third, leaves room for captions). */
const HEAD_ANCHOR_Y = 0.36;

export interface CameraWindows {
  x: Float64Array;
  y: Float64Array;
  w: Float64Array;
  h: Float64Array;
}

export interface LayoutDecision {
  layout: 'face-track' | 'blur-fit';
  faceCoverage: number;
  medianFaceH: number;
}

/**
 * face-track when a reasonably sized face is present in most samples;
 * otherwise blur-fit (screen recordings, slides, b-roll, small facecams —
 * cropping those to 9:16 would throw away the content).
 */
export function decideLayout(tracking: TrackingResult): LayoutDecision {
  const samples = tracking.samples;
  if (samples.length === 0) return { layout: 'blur-fit', faceCoverage: 0, medianFaceH: 0 };
  const heights: number[] = [];
  let withFace = 0;
  for (const s of samples) {
    const faces = usableFaces(s.faces);
    if (faces.length) {
      withFace++;
      heights.push(Math.max(...faces.map((f) => f.h)));
    }
  }
  const faceCoverage = withFace / samples.length;
  heights.sort((a, b) => a - b);
  const medianFaceH = heights.length ? heights[Math.floor(heights.length / 2)] : 0;
  const layout = faceCoverage >= 0.6 && medianFaceH >= 0.1 ? 'face-track' : 'blur-fit';
  return { layout, faceCoverage, medianFaceH };
}

function usableFaces(faces: FaceBox[]): FaceBox[] {
  return faces.filter((f) => f.score >= MIN_FACE_SCORE && f.h >= MIN_FACE_H);
}

// ---------------------------------------------------------------------------
// Tracks: associate per-sample detections into identities
// ---------------------------------------------------------------------------

interface Track {
  id: number;
  /** sample index → face */
  boxes: Map<number, FaceBox>;
  lastIdx: number;
}

function centre(f: FaceBox): [number, number] {
  return [f.x + f.w / 2, f.y + f.h / 2];
}

function buildTracks(tracking: TrackingResult, fromIdx: number, toIdx: number): Track[] {
  const tracks: Track[] = [];
  const maxGap = Math.round(tracking.sampleFps * 1.0);
  let nextId = 0;
  for (let i = fromIdx; i < toIdx; i++) {
    const faces = usableFaces(tracking.samples[i].faces);
    const taken = new Set<number>();
    // Greedy: biggest faces claim tracks first.
    for (const f of [...faces].sort((a, b) => b.h - a.h)) {
      const [cx, cy] = centre(f);
      let best: Track | undefined;
      let bestD = Infinity;
      for (const t of tracks) {
        if (taken.has(t.id) || i - t.lastIdx > maxGap) continue;
        const last = t.boxes.get(t.lastIdx)!;
        const [lx, ly] = centre(last);
        const d = Math.hypot(cx - lx, cy - ly);
        // must be near, and of similar size
        if (d < Math.max(0.08, last.w * 1.2) && f.h / last.h < 1.8 && last.h / f.h < 1.8 && d < bestD) {
          best = t;
          bestD = d;
        }
      }
      if (!best) {
        best = { id: nextId++, boxes: new Map(), lastIdx: i };
        tracks.push(best);
      }
      best.boxes.set(i, f);
      best.lastIdx = i;
      taken.add(best.id);
    }
  }
  return tracks;
}

/** persistence × size × centrality — the subject the shot is "about". */
function trackWeight(t: Track): number {
  let sum = 0;
  for (const f of t.boxes.values()) {
    const [cx] = centre(f);
    sum += f.h * f.score * (1 - 0.6 * Math.abs(cx - 0.5));
  }
  return sum;
}

/**
 * Sticky per-sample subject choice: keep following the current subject while
 * visible (tolerating short detection dropouts); when it is gone, switch to
 * the strongest visible track. Returns times where the switch also implies a
 * big jump in position (> minJump, normalised to frame width).
 */
export function findIdentitySwitches(
  tracking: TrackingResult,
  i0: number,
  i1: number,
  minJump: number,
): number[] {
  const tracks = buildTracks(tracking, i0, i1);
  if (tracks.length < 2) return [];
  const weight = new Map(tracks.map((t) => [t.id, trackWeight(t)]));
  const grace = Math.round(tracking.sampleFps * 0.8);
  const out: number[] = [];
  let current: Track | undefined;
  let lastX = NaN;
  for (let i = i0; i < i1; i++) {
    const present = tracks.filter((t) => t.boxes.has(i));
    if (current && current.boxes.has(i)) {
      lastX = centre(current.boxes.get(i)!)[0];
      continue;
    }
    if (present.length === 0) continue;
    if (current) {
      // Will the current subject be back shortly? Then it's a dropout — hold.
      let returns = false;
      for (let k = i + 1; k <= Math.min(i1 - 1, i + grace); k++) if (current.boxes.has(k)) returns = true;
      if (returns) continue;
    }
    const next = present.sort((a, b) => weight.get(b.id)! - weight.get(a.id)!)[0];
    const x = centre(next.boxes.get(i)!)[0];
    if (current && !Number.isNaN(lastX) && Math.abs(x - lastX) > minJump) out.push(i / tracking.sampleFps);
    current = next;
    lastX = x;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Signal helpers
// ---------------------------------------------------------------------------

function medianFilter(v: number[], radius: number): number[] {
  return v.map((_, i) => {
    const win = v.slice(Math.max(0, i - radius), i + radius + 1).sort((a, b) => a - b);
    return win[Math.floor(win.length / 2)];
  });
}

function movingAverage(v: number[], radius: number): number[] {
  return v.map((_, i) => {
    const win = v.slice(Math.max(0, i - radius), i + radius + 1);
    return win.reduce((a, b) => a + b, 0) / win.length;
  });
}

/** Fill gaps (NaN) by linear interpolation; hold ends. Returns null if all NaN. */
function fillGaps(v: number[]): number[] | null {
  const known = v.map((x, i) => (Number.isNaN(x) ? -1 : i)).filter((i) => i >= 0);
  if (known.length === 0) return null;
  return v.map((x, i) => {
    if (!Number.isNaN(x)) return x;
    const next = known.find((k) => k > i);
    const prev = [...known].reverse().find((k) => k < i);
    if (prev === undefined) return v[next!];
    if (next === undefined) return v[prev];
    return v[prev] + ((v[next] - v[prev]) * (i - prev)) / (next - prev);
  });
}

/**
 * Critically damped spring (Unity-style SmoothDamp) with a hysteresis
 * deadzone: the camera stays still while the subject drifts inside the
 * deadzone, then glides to re-centre — the "human operator" look, no jitter.
 */
function springFollow(
  target: Float64Array,
  from: number,
  to: number,
  fps: number,
  opts: { smoothTime: number; maxSpeed: number; dzOuter: number; dzInner: number },
  out: Float64Array,
): void {
  const dt = 1 / fps;
  let pos = target[from];
  let vel = 0;
  let moving = false;
  for (let f = from; f < to; f++) {
    const err = target[f] - pos;
    if (!moving && Math.abs(err) > opts.dzOuter) moving = true;
    if (moving && Math.abs(err) < opts.dzInner && Math.abs(vel) < opts.maxSpeed * 0.05) moving = false;
    const goal = moving ? target[f] : pos;

    const omega = 2 / opts.smoothTime;
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    let change = pos - goal;
    const maxChange = opts.maxSpeed * opts.smoothTime;
    change = Math.max(-maxChange, Math.min(maxChange, change));
    const temp = (vel + omega * change) * dt;
    vel = (vel - omega * temp) * exp;
    let next = pos - change + (change + temp) * exp;
    if ((goal - pos > 0) === (next > goal)) {
      next = goal;
      vel = 0;
    }
    pos = next;
    out[f] = pos;
  }
}

// ---------------------------------------------------------------------------
// Public: plan the per-frame crop windows
// ---------------------------------------------------------------------------

export function planCamera(opts: {
  mode: 'face-track' | 'center';
  tracking: TrackingResult | null;
  srcWidth: number;
  srcHeight: number;
  durationSec: number;
  fps: number;
  /** Per-frame zoom factor (≥1), length = frame count. */
  zoom: Float64Array;
}): CameraWindows {
  const { srcWidth: W, srcHeight: H, fps, zoom } = opts;
  const n = zoom.length;
  // Base (zoom = 1) window: tallest 9:16 rect that fits.
  const baseH = Math.min(H, W / TARGET_ASPECT);
  const baseW = baseH * TARGET_ASPECT;

  const camX = new Float64Array(n).fill(W / 2);
  const camY = new Float64Array(n).fill(H * 0.4); // head-centre y

  const tracking = opts.tracking;
  if (opts.mode === 'face-track' && tracking && tracking.samples.length > 0) {
    const sFps = tracking.sampleFps;
    const detectedCuts = tracking.sceneCuts.filter((c) => c > 0 && c < opts.durationSec);
    // Pass 1: inside each detected shot, find where the followed subject changes
    // identity at a different position (missed cut, speaker leaves frame) —
    // those become virtual cuts so the camera SNAPS instead of panning.
    const switches: number[] = [];
    {
      const bounds = [0, ...detectedCuts, opts.durationSec];
      for (let s = 0; s + 1 < bounds.length; s++) {
        const i0 = Math.max(0, Math.round(bounds[s] * sFps));
        const i1 = Math.min(tracking.samples.length, Math.round(bounds[s + 1] * sFps));
        if (i1 > i0) switches.push(...findIdentitySwitches(tracking, i0, i1, (baseW / W) * 0.2));
      }
    }
    const cutTimes = [...detectedCuts, ...switches]
      .sort((a, b) => a - b)
      .filter((t, i, arr) => i === 0 || t - arr[i - 1] > 0.3);
    const shotBounds = [0, ...cutTimes, opts.durationSec];

    const targetX = new Float64Array(n);
    const targetY = new Float64Array(n);
    const shotFrameStarts: number[] = [];

    for (let s = 0; s + 1 < shotBounds.length; s++) {
      const t0 = shotBounds[s];
      const t1 = shotBounds[s + 1];
      const i0 = Math.max(0, Math.round(t0 * sFps));
      const i1 = Math.min(tracking.samples.length, Math.max(i0 + 1, Math.round(t1 * sFps)));
      const tracks = buildTracks(tracking, i0, i1);

      // Per-sample target in normalised coords (NaN = unknown).
      let xs: number[] = [];
      let ys: number[] = [];
      if (tracks.length) {
        const ranked = [...tracks].sort((a, b) => trackWeight(b) - trackWeight(a));
        const primary = ranked[0];
        const shotLen = i1 - i0;
        // Group framing: if every significant person fits in the window, frame them all.
        const significant = ranked.filter(
          (t) => t.boxes.size >= shotLen * 0.4 && trackWeight(t) >= trackWeight(primary) * 0.4,
        );
        let group = false;
        if (significant.length >= 2) {
          const xsMin = Math.min(...significant.flatMap((t) => [...t.boxes.values()].map((f) => f.x)));
          const xsMax = Math.max(...significant.flatMap((t) => [...t.boxes.values()].map((f) => f.x + f.w)));
          group = (xsMax - xsMin) * W <= baseW * 0.85;
        }
        for (let i = i0; i < i1; i++) {
          if (group) {
            const faces = significant.map((t) => t.boxes.get(i)).filter((f): f is FaceBox => !!f);
            if (faces.length === 0) {
              xs.push(NaN);
              ys.push(NaN);
            } else {
              const minX = Math.min(...faces.map((f) => f.x));
              const maxX = Math.max(...faces.map((f) => f.x + f.w));
              xs.push((minX + maxX) / 2);
              ys.push(Math.min(...faces.map((f) => centre(f)[1])));
            }
          } else {
            const f = primary.boxes.get(i);
            xs.push(f ? centre(f)[0] : NaN);
            ys.push(f ? centre(f)[1] : NaN);
          }
        }
      }
      const fx = fillGaps(xs);
      const fy = fillGaps(ys);
      xs = fx ? movingAverage(medianFilter(fx, 2), 2) : [];
      ys = fy ? movingAverage(medianFilter(fy, 3), 3) : [];

      // Resample to output frames with a small look-ahead (counters spring lag).
      const lookahead = 0.15;
      const f0 = Math.min(n, Math.round(t0 * fps));
      const f1 = Math.min(n, Math.round(t1 * fps));
      shotFrameStarts.push(f0);
      for (let f = f0; f < f1; f++) {
        if (!xs.length) {
          targetX[f] = W / 2;
          targetY[f] = H * 0.4;
          continue;
        }
        const si = Math.min(xs.length - 1, Math.max(0, (f / fps + lookahead) * sFps - i0));
        const a = Math.floor(si);
        const b = Math.min(xs.length - 1, a + 1);
        const r = si - a;
        targetX[f] = (xs[a] + (xs[b] - xs[a]) * r) * W;
        targetY[f] = (ys[a] + (ys[b] - ys[a]) * r) * H;
      }
    }

    // Spring per shot — hard reset (no pan) across scene cuts.
    for (let s = 0; s < shotFrameStarts.length; s++) {
      const from = shotFrameStarts[s];
      const to = s + 1 < shotFrameStarts.length ? shotFrameStarts[s + 1] : n;
      if (to <= from) continue;
      springFollow(targetX, from, to, fps, {
        smoothTime: 0.45,
        maxSpeed: baseW * 0.9,
        dzOuter: baseW * 0.08,
        dzInner: baseW * 0.015,
      }, camX);
      springFollow(targetY, from, to, fps, {
        smoothTime: 0.6,
        maxSpeed: baseH * 0.5,
        dzOuter: baseH * 0.05,
        dzInner: baseH * 0.01,
      }, camY);
    }
  }

  const out: CameraWindows = {
    x: new Float64Array(n),
    y: new Float64Array(n),
    w: new Float64Array(n),
    h: new Float64Array(n),
  };
  for (let f = 0; f < n; f++) {
    const z = Math.max(1, zoom[f]);
    const w = baseW / z;
    const h = baseH / z;
    const x = Math.min(W - w, Math.max(0, camX[f] - w / 2));
    const y = Math.min(H - h, Math.max(0, camY[f] - h * HEAD_ANCHOR_Y));
    out.x[f] = x;
    out.y[f] = y;
    out.w[f] = w;
    out.h[f] = h;
  }
  return out;
}
