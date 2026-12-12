import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runMlScript } from '../util/exec.js';
import { YUNET_MODEL_PATH } from './assets.js';

export interface FaceBox {
  /** Normalised 0–1 to the frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  score: number;
}

export interface TrackSample {
  /** Seconds from clip start. */
  t: number;
  faces: FaceBox[];
}

export interface TrackingResult {
  sampleFps: number;
  duration: number;
  samples: TrackSample[];
  /** Hard scene cuts, seconds from clip start. */
  sceneCuts: number[];
}

export const TRACK_SAMPLE_FPS = 5;

export async function trackSubjects(opts: {
  sourcePath: string;
  startSec: number;
  durationSec: number;
  srcWidth: number;
  srcHeight: number;
  workDir: string;
}): Promise<TrackingResult> {
  const sampleWidth = Math.min(640, even(opts.srcWidth));
  const sampleHeight = even((sampleWidth * opts.srcHeight) / opts.srcWidth);
  const outPath = join(opts.workDir, 'tracking.json');

  await runMlScript(
    'track_subjects.py',
    [
      '--input', opts.sourcePath,
      '--start', opts.startSec.toFixed(3),
      '--duration', opts.durationSec.toFixed(3),
      '--sample-fps', String(TRACK_SAMPLE_FPS),
      '--sample-width', String(sampleWidth),
      '--sample-height', String(sampleHeight),
      '--model', YUNET_MODEL_PATH,
      '--out', outPath,
    ],
    { timeoutMs: Math.max(120_000, opts.durationSec * 10_000), captureStdout: false },
  );

  return JSON.parse(await readFile(outPath, 'utf-8')) as TrackingResult;
}

function even(n: number): number {
  return Math.max(2, Math.round(n / 2) * 2);
}
