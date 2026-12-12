import type { TranscriptionProvider } from '@youtube-automation/core';

/** STUB — names: 'faster-whisper' (local, default) | 'openai' (paid). */
export function resolveTranscriptionProvider(name: string): TranscriptionProvider {
  throw new Error(`resolveTranscriptionProvider(${name}): not implemented yet`);
}
