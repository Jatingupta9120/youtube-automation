import type { ScriptGenerationInput, ScriptGenerationResult, ScriptProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';

const WORDS_PER_SECOND = 2.5;
const ANTHROPIC_API_URL = 'https://api.anthropic.com/v1/messages';
const ANTHROPIC_VERSION = '2023-06-01';

/**
 * Paid alternative script provider. Same ScriptProvider interface as
 * OllamaScriptProvider — swapping SCRIPT_PROVIDER=anthropic in .env is the
 * only change needed anywhere in the pipeline.
 */
export class AnthropicScriptProvider implements ScriptProvider {
  readonly name = 'anthropic';

  async generateScript(input: ScriptGenerationInput): Promise<ScriptGenerationResult> {
    const env = loadEnv();
    if (!env.ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY is required when SCRIPT_PROVIDER=anthropic');
    }

    const targetLengthSec = input.targetLengthSec ?? 45;
    const targetWords = Math.round(targetLengthSec * WORDS_PER_SECOND);
    const prompt = [
      `Write a spoken narration script for a short vertical video about: "${input.topic}".`,
      `Target length: about ${targetWords} words (~${targetLengthSec} seconds spoken aloud).`,
      input.style ? `Style: ${input.style}.` : '',
      'Output ONLY the narration text — no titles, headings, stage directions, or markdown.',
    ]
      .filter(Boolean)
      .join('\n');

    const res = await fetch(ANTHROPIC_API_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.ANTHROPIC_API_KEY,
        'anthropic-version': ANTHROPIC_VERSION,
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 1024,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    if (!res.ok) {
      throw new Error(`Anthropic request failed: ${res.status} ${await res.text()}`);
    }

    const data = (await res.json()) as { content: Array<{ type: string; text?: string }> };
    const text = data.content
      .filter((block) => block.type === 'text' && block.text)
      .map((block) => block.text)
      .join('\n')
      .trim();
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    const estimatedDurationSec = Math.round(wordCount / WORDS_PER_SECOND);

    return { text, wordCount, estimatedDurationSec };
  }
}
