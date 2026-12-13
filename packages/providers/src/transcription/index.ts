import type { TranscriptionProvider } from '@youtube-automation/core';
import { FasterWhisperProvider } from './fasterWhisper.js';
import { GROQ_CONFIG, OpenAiWhisperProvider } from './openaiWhisper.js';

export { FasterWhisperProvider } from './fasterWhisper.js';
export { OpenAiWhisperProvider } from './openaiWhisper.js';
export { normalizeTranscript } from './normalize.js';

/** Names: 'faster-whisper' (local, default) | 'openai' (paid) | 'groq' (hosted open-source Whisper). */
export function resolveTranscriptionProvider(name: string): TranscriptionProvider {
  switch (name) {
    case 'faster-whisper':
      return new FasterWhisperProvider();
    case 'openai':
      return new OpenAiWhisperProvider();
    case 'groq':
      return new OpenAiWhisperProvider(GROQ_CONFIG);
    default:
      throw new Error(`Unknown TRANSCRIPTION_PROVIDER: ${name}`);
  }
}
