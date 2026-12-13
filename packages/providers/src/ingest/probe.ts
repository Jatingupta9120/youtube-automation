import { stat } from 'node:fs/promises';
import type { MediaProbe } from '@youtube-automation/core';
import { runFfprobe } from '../util/exec.js';

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  r_frame_rate?: string;
  avg_frame_rate?: string;
  duration?: string;
  disposition?: { attached_pic?: number };
}

interface FfprobeOutput {
  streams?: FfprobeStream[];
  format?: { duration?: string; size?: string };
}

function parseFraction(value: string | undefined): number {
  if (!value) return 0;
  const [num, den] = value.split('/').map(Number);
  if (!den) return Number.isFinite(num) ? num : 0;
  const fps = num / den;
  return Number.isFinite(fps) ? fps : 0;
}

/**
 * ffprobe a local file. Throws if it has no real video stream, unless
 * `requireVideo` is false (audio-only sources): then width/height/fps are 0.
 */
export async function probeMedia(localPath: string, { requireVideo = true } = {}): Promise<MediaProbe> {
  const { stdout } = await runFfprobe(
    ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', localPath],
    { timeoutMs: 60_000 },
  );

  let data: FfprobeOutput;
  try {
    data = JSON.parse(stdout) as FfprobeOutput;
  } catch {
    throw new Error(`ffprobe returned unreadable output for ${localPath}`);
  }

  const streams = data.streams ?? [];
  // Cover art in audio files shows up as a video stream with attached_pic — not a real video.
  const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const hasVideo = Boolean(video?.width && video?.height);
  if (!hasVideo && requireVideo) {
    throw new Error('The file has no video stream — upload a video file, not audio-only or an image.');
  }

  const durationSec = Number(data.format?.duration ?? video?.duration ?? 0);
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error('Could not determine the video duration — the file may be corrupt or still uploading.');
  }

  let fps = 0;
  if (video && hasVideo) {
    fps = parseFraction(video.avg_frame_rate);
    if (fps <= 0 || fps > 240) fps = parseFraction(video.r_frame_rate);
    if (fps <= 0 || fps > 240) fps = 30;
  }

  const sizeFromFormat = Number(data.format?.size);
  const sizeBytes = Number.isFinite(sizeFromFormat) && sizeFromFormat > 0 ? sizeFromFormat : (await stat(localPath)).size;

  return {
    durationSec,
    width: hasVideo ? video!.width! : 0,
    height: hasVideo ? video!.height! : 0,
    fps: Math.round(fps * 1000) / 1000,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
    sizeBytes,
  };
}
