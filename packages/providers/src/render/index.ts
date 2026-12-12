import type { ReelRenderer } from '@youtube-automation/core';
import { FfmpegReelRenderer } from './ffmpegReelRenderer.js';

export { FfmpegReelRenderer } from './ffmpegReelRenderer.js';
export { buildAss, chunkWords } from './captions.js';
export { buildZoomCurve } from './zoom.js';
export { planCamera, decideLayout } from './cameraPath.js';

/** name: 'ffmpeg-reel' (subject tracker chosen by REFRAME_TRACKER env). */
export function resolveReelRenderer(name: string): ReelRenderer {
  switch (name) {
    case 'ffmpeg-reel':
      return new FfmpegReelRenderer();
    default:
      throw new Error(`Unknown reel renderer: ${name}`);
  }
}
