import type { ScriptGenerationInput, ScriptGenerationResult, ScriptProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';

// Rough narration pace used to turn word count into an estimated duration.
const WORDS_PER_SECOND = 2.5;

/**
 * Local/free default script provider — talks to a local Ollama instance
 * (https://ollama.com). Requires `ollama pull <model>` and `ollama serve`
 * running on the host already; this adapter just calls its HTTP API.
 */
export class OllamaScriptProvider implements ScriptProvider {
  readonly name = 'ollama';

  async generateScript(input: ScriptGenerationInput): Promise<ScriptGenerationResult> {
    const env = loadEnv();
    const targetLengthSec = input.targetLengthSec ?? 45;
    const prompt = buildPrompt(input.topic, targetLengthSec, input.style);

    const res = await fetch(`${env.OLLAMA_HOST}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: env.OLLAMA_MODEL,
        prompt,
        stream: false,
      }),
    });

    if (!res.ok) {
      throw new Error(`Ollama request failed: ${res.status} ${await res.text()}`);
    }

    const data = (await res.json()) as { response: string };
    const text = data.response.trim();
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const estimatedDurationSec = Math.round(wordCount / WORDS_PER_SECOND);

    return { text, wordCount, estimatedDurationSec };
  }
}

function buildPrompt(topic: string, targetLengthSec: number, style?: string): string {
  const targetWords = Math.round(targetLengthSec * WORDS_PER_SECOND);
  return [
    `Write a spoken narration script for a short vertical video about: "${topic}".`,
    `Target length: about ${targetWords} words (~${targetLengthSec} seconds spoken aloud).`,
    style ? `Style: ${style}.` : '',
    'Output ONLY the narration text — no titles, headings, stage directions, or markdown.',
  ]
    .filter(Boolean)
    .join('\n');
}
