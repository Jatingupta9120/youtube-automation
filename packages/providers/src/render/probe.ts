import { runFfprobe } from '../util/exec.js';

export interface DisplayProbe {
  /** Dimensions AFTER applying rotation metadata (what ffmpeg filters see). */
  width: number;
  height: number;
  hasAudio: boolean;
}

interface FfprobeStream {
  codec_type?: string;
  width?: number;
  height?: number;
  tags?: { rotate?: string };
  side_data_list?: Array<{ rotation?: number }>;
}

export async function probeDisplay(path: string): Promise<DisplayProbe> {
  const { stdout } = await runFfprobe(['-v', 'error', '-show_streams', '-of', 'json', path]);
  const streams = (JSON.parse(stdout) as { streams?: FfprobeStream[] }).streams ?? [];
  const video = streams.find((s) => s.codec_type === 'video' && s.width && s.height);
  if (!video) throw new Error(`No video stream in ${path}`);

  const rotation =
    Number(video.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? video.tags?.rotate ?? 0) || 0;
  const swap = Math.abs(rotation) % 180 === 90;
  return {
    width: swap ? video.height! : video.width!,
    height: swap ? video.width! : video.height!,
    hasAudio: streams.some((s) => s.codec_type === 'audio'),
  };
}
