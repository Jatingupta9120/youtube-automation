import type { TTSProvider } from '@youtube-automation/core';
import { PiperTTSProvider } from './piper.js';
import { ElevenLabsTTSProvider } from './elevenlabs.js';

export { PiperTTSProvider } from './piper.js';
export { ElevenLabsTTSProvider } from './elevenlabs.js';

export function resolveTTSProvider(name: string): TTSProvider {
  switch (name) {
    case 'piper':
      return new PiperTTSProvider();
    case 'elevenlabs':
      return new ElevenLabsTTSProvider();
    default:
      throw new Error(`Unknown TTS_PROVIDER: ${name}`);
  }
}
