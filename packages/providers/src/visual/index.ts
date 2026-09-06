import type { VisualProvider } from '@youtube-automation/core';
import { FfmpegKenBurnsVisualProvider } from './ffmpeg-kenburns.js';
import { AiVideoGenVisualProvider } from './ai-video-gen.js';

export { FfmpegKenBurnsVisualProvider } from './ffmpeg-kenburns.js';
export { AiVideoGenVisualProvider } from './ai-video-gen.js';

export function resolveVisualProvider(name: string): VisualProvider {
  switch (name) {
    case 'ffmpeg-kenburns':
      return new FfmpegKenBurnsVisualProvider();
    case 'ai-video-gen':
      return new AiVideoGenVisualProvider();
    default:
      throw new Error(`Unknown VISUAL_PROVIDER: ${name}`);
  }
}
