import { mkdir, symlink, writeFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import type { ReelLayout, ReelRenderInput, ReelRenderResult, ReelRenderer } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';
import { runFfmpeg, runFfprobe } from '../util/exec.js';
import { FONTS_DIR } from './assets.js';
import { buildAss } from './captions.js';
import { decideLayout, planCamera, TARGET_ASPECT, type CameraWindows } from './cameraPath.js';
import { seriesExpr } from './expr.js';
import { probeDisplay } from './probe.js';
import { trackSubjects, type TrackingResult } from './tracking.js';
import { buildZoomCurve, type RelWord } from './zoom.js';

const OUT_W = 1080;
const OUT_H = 1920;
const FPS = 30;
/** Max intermediate canvas edge — bounds per-frame pixel work for 4K sources. */
const MAX_CANVAS = 2400;
/** Path simplification tolerance in canvas pixels (sub-pixel = invisible). */
const PATH_TOLERANCE = 0.35;

/**
 * Renders one vertical 9:16 reel from a segment of a source video:
 *
 *   1. subject tracking (ml/track_subjects.py, OpenCV YuNet) → layout choice
 *   2. virtual camera: per-shot subject selection, deadzone + spring
 *      smoothing, hard reset at scene cuts, punch-in zoom curve
 *   3. ONE ffmpeg pass: sub-pixel crop/zoom via a per-frame `perspective`
 *      warp (piecewise-linear expressions) → lanczos scale → ASS captions
 *      (libass) → x264; audio loudness-normalised to -14 LUFS
 *   4. thumbnail from the frame with the biggest face
 *
 * Falls back to blur-fit (letterboxed over a blurred fill) when there is no
 * dominant face or tracking is unavailable — never loses content.
 */
export class FfmpegReelRenderer implements ReelRenderer {
  readonly name = 'ffmpeg-reel';

  async render(input: ReelRenderInput): Promise<ReelRenderResult> {
    const durationSec = input.endSec - input.startSec;
    if (!(durationSec > 0.5)) throw new Error(`Invalid clip range ${input.startSec}–${input.endSec}`);
    const progress = input.onProgress ?? (() => undefined);
    const workDir = resolve(input.workDir);
    const outPath = resolve(input.outPath);
    const thumbnailPath = resolve(input.thumbnailPath);
    await mkdir(workDir, { recursive: true });

    const probe = await probeDisplay(input.sourcePath);
    const srcAspect = probe.width / probe.height;
    progress(2, 'probed source');

    // --- layout + tracking -------------------------------------------------
    let layout: ReelLayout;
    let tracking: TrackingResult | null = null;
    if (srcAspect <= TARGET_ASPECT * 1.02) {
      // Already vertical (or narrower): fit, don't crop.
      layout = Math.abs(srcAspect - TARGET_ASPECT) < 0.02 ? 'center' : 'blur-fit';
    } else if (loadEnv().REFRAME_TRACKER === 'center') {
      layout = 'center';
    } else {
      try {
        progress(5, 'tracking subjects');
        tracking = await trackSubjects({
          sourcePath: input.sourcePath,
          startSec: input.startSec,
          durationSec,
          srcWidth: probe.width,
          srcHeight: probe.height,
          workDir,
        });
        layout = decideLayout(tracking).layout;
      } catch (err) {
        // Tracking is an enhancement, not a requirement: degrade to the layout that never loses content.
        console.warn(`[ffmpeg-reel] subject tracking failed, using blur-fit: ${(err as Error).message}`);
        layout = 'blur-fit';
      }
    }
    progress(20, `layout: ${layout}`);

    // --- zoom + captions -----------------------------------------------------
    const words: RelWord[] = input.words
      .filter((w) => w.end > input.startSec && w.start < input.endSec)
      .map((w) => ({ text: w.text, start: w.start - input.startSec, end: w.end - input.startSec }));
    const emphasis = input.emphasisTimes
      .map((t) => t - input.startSec)
      .filter((t) => t >= 0 && t <= durationSec);
    const zoom = buildZoomCurve({ intensity: input.zoomIntensity, durationSec, fps: FPS, words, emphasisTimes: emphasis });

    await writeFile(
      join(workDir, 'captions.ass'),
      buildAss({
        words,
        durationSec,
        style: input.captionStyle,
        emphasisTimes: emphasis,
        hook: input.hook,
        showHook: input.showHook,
      }),
      'utf-8',
    );
    // Relative names + cwd=workDir sidestep filtergraph path escaping entirely.
    await symlink(FONTS_DIR, join(workDir, 'fonts')).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'EEXIST') throw e;
    });

    // --- filter graph -------------------------------------------------------
    const subs = `ass=filename=captions.ass:fontsdir=fonts`;
    let video: string;
    if (layout === 'blur-fit') {
      video = blurFitGraph(probe.width, probe.height, zoom, subs);
    } else {
      const cam = planCamera({
        mode: layout === 'face-track' ? 'face-track' : 'center',
        tracking,
        srcWidth: probe.width,
        srcHeight: probe.height,
        durationSec,
        fps: FPS,
        zoom,
      });
      video = cropGraph(probe.width, probe.height, cam, subs);
    }
    const audio = probe.hasAudio
      ? `[0:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,aformat=channel_layouts=stereo[a]`
      : `[1:a]anull[a]`;
    await writeFile(join(workDir, 'filtergraph.txt'), `${video};\n${audio}`, 'utf-8');

    // --- encode -------------------------------------------------------------
    const args = [
      '-ss', input.startSec.toFixed(3), '-t', durationSec.toFixed(3), '-i', resolve(input.sourcePath),
      ...(probe.hasAudio ? [] : ['-f', 'lavfi', '-t', durationSec.toFixed(3), '-i', 'anullsrc=r=48000:cl=stereo']),
      (await ffmpegMajorVersion()) >= 7 ? '-/filter_complex' : '-filter_complex_script', 'filtergraph.txt',
      '-map', '[v]', '-map', '[a]',
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-profile:v', 'high', '-pix_fmt', 'yuv420p',
      '-r', String(FPS), '-g', String(FPS * 2),
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart',
      '-threads', '6', '-filter_threads', '4',
      '-progress', 'pipe:1', '-nostats',
      outPath,
    ];
    const totalUs = durationSec * 1_000_000;
    await runFfmpeg(args, {
      cwd: workDir,
      captureStdout: false,
      timeoutMs: Math.max(10 * 60_000, durationSec * 20_000),
      onStdoutLine: (line) => {
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m) progress(20 + Math.min(1, Number(m[1]) / totalUs) * 75, 'encoding');
      },
    });

    // --- thumbnail ------------------------------------------------------------
    const thumbAt = pickThumbnailTime(tracking, durationSec);
    await runFfmpeg(['-ss', thumbAt.toFixed(2), '-i', outPath, '-frames:v', '1', '-q:v', '3', '-update', '1', thumbnailPath]);

    const outDuration = await probeDuration(outPath);
    const { size } = await stat(outPath);
    if (size < 1000) throw new Error(`Rendered file is suspiciously small (${size} bytes)`);
    progress(100, 'done');
    return { outPath, thumbnailPath, durationSec: outDuration ?? durationSec, layout };
  }
}

/**
 * Pre-crop to the camera's horizontal/vertical range, scale that to a canvas
 * where the zoom-1 window ≈ output resolution, then a per-frame perspective
 * warp maps the (sub-pixel, smoothly moving) window onto the full frame.
 */
function cropGraph(srcW: number, srcH: number, cam: CameraWindows, subs: string): string {
  const n = cam.x.length;
  let rx0 = Infinity, ry0 = Infinity, rx1 = -Infinity, ry1 = -Infinity, maxW = 0;
  for (let f = 0; f < n; f++) {
    rx0 = Math.min(rx0, cam.x[f]);
    ry0 = Math.min(ry0, cam.y[f]);
    rx1 = Math.max(rx1, cam.x[f] + cam.w[f]);
    ry1 = Math.max(ry1, cam.y[f] + cam.h[f]);
    maxW = Math.max(maxW, cam.w[f]);
  }
  // Integer, even pre-crop that contains every window.
  const cx0 = Math.max(0, Math.floor(rx0 / 2) * 2);
  const cy0 = Math.max(0, Math.floor(ry0 / 2) * 2);
  const cw = Math.min(srcW - cx0, Math.ceil((rx1 - cx0) / 2) * 2);
  const ch = Math.min(srcH - cy0, Math.ceil((ry1 - cy0) / 2) * 2);

  // Canvas scale: zoom-1 window → ~OUT_W pixels wide (never below source detail needs).
  let k = OUT_W / maxW;
  const kMax = Math.min(MAX_CANVAS / cw, (MAX_CANVAS * 1.6) / ch);
  k = Math.min(k, kMax);
  let canvasW = Math.max(2, Math.round((cw * k) / 2) * 2);
  // Height chosen so the canvas keeps the source aspect after scaling (isotropic).
  let canvasH = Math.max(2, Math.round((ch * k) / 2) * 2);
  canvasW = Math.max(canvasW, 2);
  canvasH = Math.max(canvasH, 2);
  const sx = canvasW / cw;
  const sy = canvasH / ch;

  // Fast path: a camera that never moves or zooms needs no per-frame warp.
  const isStatic = [cam.x, cam.y, cam.w, cam.h].every((s) => s.every((v) => Math.abs(v - s[0]) < 0.25));
  if (isStatic) {
    const w = Math.round(cam.w[0] / 2) * 2;
    const h = Math.round(cam.h[0] / 2) * 2;
    const x = Math.min(srcW - w, Math.max(0, Math.round(cam.x[0])));
    const y = Math.min(srcH - h, Math.max(0, Math.round(cam.y[0])));
    return `[0:v]fps=${FPS},crop=${w}:${h}:${x}:${y},scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,${subs},format=yuv420p[v]`;
  }

  const X = seriesExpr(cam.x, sx, cx0, PATH_TOLERANCE);
  const Y = seriesExpr(cam.y, sy, cy0, PATH_TOLERANCE);
  const Wd = seriesExpr(cam.w, sx, 0, PATH_TOLERANCE);
  const Hd = seriesExpr(cam.h, sy, 0, PATH_TOLERANCE);
  const right = `(${X})+(${Wd})`;
  const bottom = `(${Y})+(${Hd})`;

  return [
    `[0:v]fps=${FPS},crop=${cw}:${ch}:${cx0}:${cy0},scale=${canvasW}:${canvasH}:flags=lanczos`,
    `perspective=x0='${X}':y0='${Y}':x1='${right}':y1='${Y}':x2='${X}':y2='${bottom}':x3='${right}':y3='${bottom}'` +
      `:interpolation=linear:eval=frame`,
    `scale=${OUT_W}:${OUT_H}:flags=lanczos,setsar=1,${subs},format=yuv420p[v]`,
  ].join(',');
}

/** Letterbox over a blurred, darkened fill (blur done at 1/4 res — cheap). */
function blurFitGraph(srcW: number, srcH: number, zoom: Float64Array, subs: string): string {
  const zoomed = zoom.some((z) => z > 1.001);
  let fgZoom = '';
  if (zoomed) {
    // Centre zoom on the foreground via the same per-frame perspective warp.
    const halfW = Float64Array.from(zoom, (z) => srcW / z / 2);
    const halfH = Float64Array.from(zoom, (z) => srcH / z / 2);
    const x0 = seriesExpr(halfW, -1, srcW / 2, PATH_TOLERANCE); // srcW/2 - halfW
    const x1 = seriesExpr(halfW, 1, -srcW / 2, PATH_TOLERANCE); // srcW/2 + halfW
    const y0 = seriesExpr(halfH, -1, srcH / 2, PATH_TOLERANCE);
    const y1 = seriesExpr(halfH, 1, -srcH / 2, PATH_TOLERANCE);
    fgZoom =
      `,perspective=x0='${x0}':y0='${y0}':x1='${x1}':y1='${y0}':x2='${x0}':y2='${y1}':x3='${x1}':y3='${y1}'` +
      `:interpolation=linear:eval=frame`;
  }
  return [
    `[0:v]fps=${FPS},split=2[bgsrc][fgsrc]`,
    `[bgsrc]scale=${OUT_W / 4}:${OUT_H / 4}:force_original_aspect_ratio=increase,crop=${OUT_W / 4}:${OUT_H / 4},` +
      `gblur=sigma=12,eq=brightness=-0.10:saturation=1.15,scale=${OUT_W}:${OUT_H}:flags=bicubic[bg]`,
    `[fgsrc]setsar=1${fgZoom},scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=decrease:flags=lanczos[fg]`,
    `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1,${subs},format=yuv420p[v]`,
  ].join(';');
}

function pickThumbnailTime(tracking: TrackingResult | null, durationSec: number): number {
  const fallback = Math.min(durationSec * 0.4, Math.max(0, durationSec - 0.2));
  if (!tracking) return fallback;
  let best = -1;
  let bestT = fallback;
  for (const s of tracking.samples) {
    if (s.t < durationSec * 0.15 || s.t > durationSec * 0.85) continue;
    const top = Math.max(0, ...s.faces.map((f) => f.h * f.score));
    if (top > best) {
      best = top;
      bestT = s.t;
    }
  }
  return bestT;
}

let ffmpegMajor: Promise<number> | undefined;
/** `-/filter_complex <file>` exists since 7.0; `-filter_complex_script` is deprecated there. */
function ffmpegMajorVersion(): Promise<number> {
  ffmpegMajor ??= runFfmpeg(['-version'])
    .then(({ stdout }) => {
      const m = /ffmpeg version n?(\d+)\./.exec(stdout);
      return m ? Number(m[1]) : 7; // git builds ("N-12345-g…") are recent
    })
    .catch(() => 7);
  return ffmpegMajor;
}

async function probeDuration(path: string): Promise<number | undefined> {
  const { stdout } = await runFfprobe(['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]);
  const d = Number.parseFloat(stdout.trim());
  return Number.isFinite(d) ? d : undefined;
}
