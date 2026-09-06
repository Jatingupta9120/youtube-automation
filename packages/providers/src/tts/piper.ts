import { spawn } from 'node:child_process';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { TTSInput, TTSResult, TTSProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';

/**
 * Local/free default TTS provider — shells out to the Piper binary
 * (https://github.com/rhasspy/piper, MIT). Requires the `piper` executable
 * and a downloaded .onnx voice model on disk (see PIPER_BINARY_PATH /
 * PIPER_VOICE_MODEL_PATH in .env).
 */
export class PiperTTSProvider implements TTSProvider {
  readonly name = 'piper';

  async synthesize(input: TTSInput): Promise<TTSResult> {
    const env = loadEnv();
    if (!env.PIPER_VOICE_MODEL_PATH) {
      throw new Error('PIPER_VOICE_MODEL_PATH is required when TTS_PROVIDER=piper');
    }

    const outFile = join(tmpdir(), `piper-${randomUUID()}.wav`);

    await new Promise<void>((resolve, reject) => {
      const proc = spawn(env.PIPER_BINARY_PATH, [
        '--model',
        env.PIPER_VOICE_MODEL_PATH,
        '--output_file',
        outFile,
      ]);

      let stderr = '';
      proc.stderr.on('data', (chunk) => {
        stderr += chunk.toString();
      });
      proc.on('error', reject);
      proc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`piper exited with code ${code}: ${stderr}`));
      });

      proc.stdin.write(input.text);
      proc.stdin.end();
    });

    const audioBuffer = await readFile(outFile);
    const durationSec = estimateWavDurationSec(audioBuffer);
    await unlink(outFile).catch(() => undefined);

    return { audioBuffer, format: 'wav', durationSec };
  }
}

/** Reads duration straight from the WAV header instead of shelling out to ffprobe. */
function estimateWavDurationSec(buffer: Buffer): number {
  const byteRate = buffer.readUInt32LE(28);
  const dataSize = buffer.readUInt32LE(40);
  if (!byteRate) return 0;
  return dataSize / byteRate;
}
