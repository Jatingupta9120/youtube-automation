import { runFfmpeg } from '../util/exec.js';

/** Extract a 16kHz mono PCM wav — the native input format of Whisper models. */
export async function extractWav16k(mediaPath: string, outPath: string): Promise<string> {
  await runFfmpeg(['-i', mediaPath, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', outPath], {
    timeoutMs: 30 * 60_000,
  });
  return outPath;
}
