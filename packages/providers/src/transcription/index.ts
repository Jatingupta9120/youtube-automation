import type { TranscriptionProvider } from '@youtube-automation/core';
import { FasterWhisperProvider } from './fasterWhisper.js';
import { OpenAiWhisperProvider } from './openaiWhisper.js';

export { FasterWhisperProvider } from './fasterWhisper.js';
export { OpenAiWhisperProvider } from './openaiWhisper.js';
export { normalizeTranscript } from './normalize.js';

/** Names: 'faster-whisper' (local, default) | 'openai' (paid). */
export function resolveTranscriptionProvider(name: string): TranscriptionProvider {
  switch (name) {
    case 'faster-whisper':
      return new FasterWhisperProvider();
    case 'openai':
      return new OpenAiWhisperProvider();
    default:
      throw new Error(`Unknown TRANSCRIPTION_PROVIDER: ${name}`);
  }
}
