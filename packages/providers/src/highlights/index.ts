import type { HighlightProvider } from '@youtube-automation/core';
import { OllamaHighlightProvider } from './ollama.js';
import { AnthropicHighlightProvider } from './anthropic.js';
import { HeuristicHighlightProvider } from './heuristic.js';

export { OllamaHighlightProvider } from './ollama.js';
export { AnthropicHighlightProvider, type AnthropicUsageTotals } from './anthropic.js';
export { HeuristicHighlightProvider } from './heuristic.js';
export { buildSentenceIndex, type Sentence, type SentenceIndex } from './sentences.js';

/** Names: 'ollama' (local, default) | 'anthropic' (paid) | 'heuristic' (no LLM). */
export function resolveHighlightProvider(name: string): HighlightProvider {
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
