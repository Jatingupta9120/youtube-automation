import type { HighlightProvider } from '@youtube-automation/core';
import { OllamaHighlightProvider } from './ollama.js';
import { AnthropicHighlightProvider } from './anthropic.js';
import { HeuristicHighlightProvider } from './heuristic.js';

export { OllamaHighlightProvider } from './ollama.js';
export { AnthropicHighlightProvider, type AnthropicUsageTotals } from './anthropic.js';
export { HeuristicHighlightProvider } from './heuristic.js';
export { buildSentenceIndex, type Sentence, type SentenceIndex } from './sentences.js';

/**
 * Names: 'ollama' (local, default) | 'anthropic' (paid, ANTHROPIC_MODEL) |
 * 'anthropic:<model-id>' (paid, pinned model — used per SaaS plan) | 'heuristic' (no LLM).
 */
export function resolveHighlightProvider(name: string): HighlightProvider {
  if (name.startsWith('anthropic:')) {
    const model = name.slice('anthropic:'.length);
    if (!/^claude-[a-z0-9-]+$/.test(model)) throw new Error(`Invalid Claude model in highlight provider: ${name}`);
    return new AnthropicHighlightProvider(model);
  }
  switch (name) {
    case 'ollama':
      return new OllamaHighlightProvider();
    case 'anthropic':
      return new AnthropicHighlightProvider();
    case 'heuristic':
      return new HeuristicHighlightProvider();
    default:
      throw new Error(`Unknown HIGHLIGHT_PROVIDER: ${name}`);
  }
}
