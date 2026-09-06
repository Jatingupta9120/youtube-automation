import { spawn } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { VisualInput, VisualResult, VisualProvider } from '@youtube-automation/core';
import { fetchStockImages } from '../stockImages/pexels.js';

const WIDTH = 1080;
const HEIGHT = 1920; // vertical, for Shorts
const IMAGE_COUNT = 5;

/**
 * Local/free default visual provider. No AI video generation — instead:
 * free stock photos -> per-image Ken Burns (zoompan) clips -> concat ->
 * burn in naive time-sliced captions -> mux with the narration track.
 * Requires the `ffmpeg` binary on PATH.
 */
export class FfmpegKenBurnsVisualProvider implements VisualProvider {
  readonly name = 'ffmpeg-kenburns';

  async generateVisuals(input: VisualInput): Promise<VisualResult> {
    const workDir = await mkdtemp(join(tmpdir(), 'kenburns-'));
    try {
      const query = deriveSearchQuery(input.script);
      const images = await fetchStockImages(query, IMAGE_COUNT);

      const imagePaths = await Promise.all(
        images.map((img, i) => downloadToFile(img.url, join(workDir, `img-${i}.jpg`))),
      );
      const audioPath = await downloadToFile(input.audioUrl, join(workDir, 'audio.mp3'));

      const perImageDuration = input.audioDurationSec / imagePaths.length;
      const clipPaths = await Promise.all(
        imagePaths.map((imgPath, i) => makeKenBurnsClip(imgPath, join(workDir, `clip-${i}.mp4`), perImageDuration)),
      );

      const concatPath = join(workDir, 'concat.mp4');
      await concatClips(clipPaths, concatPath, workDir);

      let videoWithCaptionsPath = concatPath;
      if (input.captionsEnabled) {
        const srtPath = join(workDir, 'captions.srt');
        await writeFile(srtPath, buildSrt(input.script, input.audioDurationSec), 'utf-8');
        videoWithCaptionsPath = join(workDir, 'captioned.mp4');
        await burnInCaptions(concatPath, srtPath, videoWithCaptionsPath);
      }

      const finalPath = join(workDir, 'final.mp4');
      await muxAudio(videoWithCaptionsPath, audioPath, finalPath, input.audioDurationSec);

      const thumbnailPath = join(workDir, 'thumb.jpg');
      await extractThumbnail(finalPath, thumbnailPath);

      const [videoBuffer, thumbnailBuffer] = await Promise.all([
        readFile(finalPath),
        readFile(thumbnailPath).catch(() => undefined),
      ]);

      return {
        videoBuffer,
        format: 'mp4',
        durationSec: input.audioDurationSec,
        thumbnailBuffer,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
}

function deriveSearchQuery(script: string): string {
  // Naive keyword extraction: first ~6 words of the script. Good enough for
  // a free stock-photo search; swap for real NLP later if relevance suffers.
  return script.split(/\s+/).slice(0, 6).join(' ');
}

async function downloadToFile(url: string, destPath: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to download ${url}: ${res.status}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  await writeFile(destPath, buffer);
  return destPath;
}

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn('ffmpeg', ['-y', ...args]);
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', reject);
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}: ${stderr.slice(-2000)}`));
    });
  });
}

/** Ken Burns effect: slow zoom-in over the image's duration via zoompan. */
async function makeKenBurnsClip(imagePath: string, outPath: string, durationSec: number): Promise<string> {
  const fps = 30;
  const frames = Math.round(durationSec * fps);
  await runFfmpeg([
    '-loop', '1',
    '-i', imagePath,
    '-vf',
    `scale=${WIDTH * 2}:${HEIGHT * 2},zoompan=z='min(zoom+0.0015,1.3)':d=${frames}:s=${WIDTH}x${HEIGHT}:fps=${fps}`,
    '-t', String(durationSec),
    '-pix_fmt', 'yuv420p',
    outPath,
  ]);
  return outPath;
}

async function concatClips(clipPaths: string[], outPath: string, workDir: string): Promise<void> {
  const listPath = join(workDir, 'concat-list.txt');
  const listContent = clipPaths.map((p) => `file '${p}'`).join('\n');
  await writeFile(listPath, listContent, 'utf-8');
  await runFfmpeg(['-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', outPath]);
}

/** Splits the script evenly across the total duration — a naive stand-in for real word-timing alignment. */
function buildSrt(script: string, totalDurationSec: number): string {
  const words = script.split(/\s+/).filter(Boolean);
  const wordsPerCaption = 8;
  const chunks: string[] = [];
  for (let i = 0; i < words.length; i += wordsPerCaption) {
    chunks.push(words.slice(i, i + wordsPerCaption).join(' '));
  }
  const perChunkSec = totalDurationSec / chunks.length;

  return chunks
    .map((text, i) => {
      const start = formatSrtTime(i * perChunkSec);
      const end = formatSrtTime((i + 1) * perChunkSec);
      return `${i + 1}\n${start} --> ${end}\n${text}\n`;
    })
    .join('\n');
}

function formatSrtTime(totalSeconds: number): string {
  const ms = Math.round((totalSeconds % 1) * 1000);
  const s = Math.floor(totalSeconds) % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');
  return `${pad(h)}:${pad(m)}:${pad(s)},${pad(ms, 3)}`;
}

async function burnInCaptions(inputPath: string, srtPath: string, outPath: string): Promise<void> {
  // subtitles filter needs an escaped path on most shells; simple paths from mkdtemp are safe here.
  await runFfmpeg(['-i', inputPath, '-vf', `subtitles=${srtPath}`, '-c:a', 'copy', outPath]);
}

async function muxAudio(videoPath: string, audioPath: string, outPath: string, durationSec: number): Promise<void> {
  await runFfmpeg([
    '-i', videoPath,
    '-i', audioPath,
    '-c:v', 'copy',
    '-c:a', 'aac',
    '-shortest',
    '-t', String(durationSec),
    outPath,
  ]);
}

async function extractThumbnail(videoPath: string, outPath: string): Promise<void> {
  await runFfmpeg(['-i', videoPath, '-frames:v', '1', '-ss', '00:00:01', outPath]);
}
