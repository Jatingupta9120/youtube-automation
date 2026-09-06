import type { ScriptProvider } from '@youtube-automation/core';
import { OllamaScriptProvider } from './ollama.js';
import { AnthropicScriptProvider } from './anthropic.js';

export { OllamaScriptProvider } from './ollama.js';
export { AnthropicScriptProvider } from './anthropic.js';

/** Resolves the configured SCRIPT_PROVIDER name to a concrete implementation. */
export function resolveScriptProvider(name: string): ScriptProvider {
  switch (name) {
    case 'ollama':
      return new OllamaScriptProvider();
    case 'anthropic':
      return new AnthropicScriptProvider();
    default:
      throw new Error(`Unknown SCRIPT_PROVIDER: ${name}`);
  }
}
