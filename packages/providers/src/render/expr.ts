/**
 * Turns a per-frame numeric series into a compact ffmpeg expression over the
 * frame counter `in`, as a flat sum of linear pieces (no deep nesting, so
 * ffmpeg's expression parser never recurses deeply):
 *
 *   gte(in,f0)*lt(in,f1)*(v0+k0*(in-f0)) + ... + gte(in,fN)*vN
 *
 * The series is first simplified with Ramer–Douglas–Peucker so a mostly
 * still camera costs a handful of terms instead of one per frame.
 */

export interface Keyframe {
  f: number;
  v: number;
}

export function simplify(series: ArrayLike<number>, tolerance: number): Keyframe[] {
  const n = series.length;
  if (n === 0) return [];
  if (n === 1) return [{ f: 0, v: series[0] }];
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    const va = series[a];
    const vb = series[b];
    for (let i = a + 1; i < b; i++) {
      const lin = va + ((vb - va) * (i - a)) / (b - a);
      const d = Math.abs(series[i] - lin);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > tolerance) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  const out: Keyframe[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push({ f: i, v: series[i] });
  return out;
}

const num = (x: number, digits = 3) => {
  const s = x.toFixed(digits);
  return s === '-0.000' ? '0' : s;
};

export function piecewiseExpr(keys: Keyframe[]): string {
  if (keys.length === 0) return '0';
  if (keys.length === 1) return num(keys[0].v);
  const allSame = keys.every((k) => Math.abs(k.v - keys[0].v) < 1e-6);
  if (allSame) return num(keys[0].v);
  const terms: string[] = [];
  for (let i = 0; i + 1 < keys.length; i++) {
    const { f: f0, v: v0 } = keys[i];
    const { f: f1, v: v1 } = keys[i + 1];
    const slope = (v1 - v0) / (f1 - f0);
    const body = Math.abs(slope) < 1e-9 ? num(v0) : `(${num(v0)}+${num(slope, 6)}*(in-${f0}))`;
    terms.push(`gte(in,${f0})*lt(in,${f1})*${body}`);
  }
  const last = keys[keys.length - 1];
  terms.push(`gte(in,${last.f})*${num(last.v)}`);
  return terms.join('+');
}

/** Map a series through an affine transform then build its expression. */
export function seriesExpr(series: ArrayLike<number>, scale: number, offset: number, tolerance: number): string {
  const mapped = Float64Array.from({ length: series.length }, (_, i) => (series[i] - offset) * scale);
  return piecewiseExpr(simplify(mapped, tolerance));
}
