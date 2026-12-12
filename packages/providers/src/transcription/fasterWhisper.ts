import { cpus } from 'node:os';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { Transcript, TranscriptionInput, TranscriptionProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';
import { runMlScript } from '../util/exec.js';
import { extractWav16k } from './audio.js';
import { normalizeTranscript } from './normalize.js';

/**
 * CTranslate2 CPU scaling flattens past ~8 threads, and the worker runs
 * transcription alongside renders (CLIP_WORKER_CONCURRENCY) — capping leaves
 * cores for those instead of oversubscribing the machine.
 */
const MAX_WHISPER_THREADS = 8;

/** Generous ceiling: a 3h source on `small` int8 should be ≪ this on 16 cores. */
const TRANSCRIBE_TIMEOUT_MS = 4 * 60 * 60_000;

/**
 * Local/free default: faster-whisper (CTranslate2, int8 on CPU) running as a
 * Python sidecar via `uv run` — see ml/transcribe.py. First run downloads the
 * model (~460MB for `small`) into the HuggingFace cache.
 */
export class FasterWhisperProvider implements TranscriptionProvider {
  readonly name = 'faster-whisper';

  async transcribe(input: TranscriptionInput): Promise<Transcript> {
    const env = loadEnv();
    input.onProgress?.(0, 'Extracting audio');
    const wavPath = await extractWav16k(input.mediaPath, join(input.workDir, 'audio-16k.wav'));
    const outPath = join(input.workDir, 'transcript.raw.json');

    const args = [
      '--audio', wavPath,
      '--out', outPath,
      '--model', env.WHISPER_MODEL,
      '--compute-type', env.WHISPER_COMPUTE_TYPE,
      '--threads', String(Math.max(1, Math.min(MAX_WHISPER_THREADS, cpus().length))),
    ];
    if (input.language) args.push('--language', input.language);

    input.onProgress?.(1, `Loading Whisper model "${env.WHISPER_MODEL}"`);
    try {
      await runMlScript('transcribe.py', args, {
        timeoutMs: TRANSCRIBE_TIMEOUT_MS,
        captureStdout: false,
        onStderrLine: (line) => {
          if (!line.startsWith('{')) return;
          try {
            const evt = JSON.parse(line) as { progress?: number; stage?: string };
            if (typeof evt.progress === 'number') {
              input.onProgress?.(evt.progress, `Transcribing ${evt.progress.toFixed(0)}%`);
            }
          } catch {
            /* non-JSON log line from a library — ignore */
          }
        },
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/Failed to start/.test(msg)) {
        throw new Error(`uv is not installed or UV_BIN is wrong — run scripts/setup-media-tools.sh. (${msg})`);
      }
      throw new Error(`faster-whisper transcription failed: ${msg}`);
    }

    const raw = JSON.parse(await readFile(outPath, 'utf-8')) as Transcript;
    return normalizeTranscript(raw);
  }
}
