import type { TTSInput, TTSResult, TTSProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';

/** Paid alternative — ElevenLabs free tier covers a monthly character allowance. */
export class ElevenLabsTTSProvider implements TTSProvider {
  readonly name = 'elevenlabs';

  async synthesize(input: TTSInput): Promise<TTSResult> {
    const env = loadEnv();
    if (!env.ELEVENLABS_API_KEY || !env.ELEVENLABS_VOICE_ID) {
      throw new Error('ELEVENLABS_API_KEY and ELEVENLABS_VOICE_ID are required when TTS_PROVIDER=elevenlabs');
    }

    const voiceId = input.voice ?? env.ELEVENLABS_VOICE_ID;
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'xi-api-key': env.ELEVENLABS_API_KEY,
      },
      body: JSON.stringify({
        text: input.text,
        model_id: 'eleven_multilingual_v2',
      }),
    });

    if (!res.ok) {
      throw new Error(`ElevenLabs request failed: ${res.status} ${await res.text()}`);
    }

    const audioBuffer = Buffer.from(await res.arrayBuffer());
    // ElevenLabs doesn't return duration directly; approximate from a typical
    // mp3 bitrate (128kbps) since exact duration isn't load-bearing here —
    // the visual stage re-measures against the actual audio file it fetches.
    const durationSec = audioBuffer.byteLength / (128_000 / 8);

    return { audioBuffer, format: 'mp3', durationSec };
  }
}
