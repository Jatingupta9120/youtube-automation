import type { HighlightProvider } from '@youtube-automation/core';

/** STUB — names: 'ollama' (local, default) | 'anthropic' (paid) | 'heuristic' (no LLM). */
export function resolveHighlightProvider(name: string): HighlightProvider {
  throw new Error(`resolveHighlightProvider(${name}): not implemented yet`);
}
