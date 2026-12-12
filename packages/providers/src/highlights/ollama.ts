import { loadEnv } from '@youtube-automation/core';
import { CLIPS_JSON_SCHEMA, LlmHighlightProvider, buildRepairPrompt, estimateTokens, type ChunkPlan, type CompletionRequest } from './llm.js';
import { clamp } from './postprocess.js';

const REQUEST_TIMEOUT_MS = 10 * 60_000; // CPU inference on a long chunk can be slow
const MAX_OUTPUT_TOKENS = 2048;

/**
 * Small local models under a JSON grammar tend to close the array after one
 * item. Ollama compiles `minItems`/`maxItems` into the grammar, which forces
 * the requested number of candidates (post-processing drops weak ones).
 */
function ollamaSchema(requested: number) {
  const clips = CLIPS_JSON_SCHEMA.properties.clips;
  return {
    ...CLIPS_JSON_SCHEMA,
    properties: { clips: { ...clips, minItems: Math.max(1, requested), maxItems: Math.max(1, requested) } },
  };
}

/**
 * Local/free highlight selection via Ollama. Small local models (3–8B) lose
 * accuracy on long contexts, so transcripts are cut into ~8-minute windows
 * (1 min overlap) processed sequentially (CPU-bound; parallel calls just queue).
 * Output is constrained with Ollama structured outputs (JSON-schema `format`).
 */
export class OllamaHighlightProvider extends LlmHighlightProvider {
  readonly name = 'ollama';
  protected readonly concurrency = 1;

  protected chunkPlan(): ChunkPlan {
    return {
      windowSec: 8 * 60,
      overlapSec: 60,
      // Ask each window for ~2× its proportional share so merging has spares.
      request: (chunkSec, totalSec, clipCount, chunkCount) =>
        chunkCount === 1
          ? clamp(Math.ceil(clipCount * 1.5), 3, 15)
          : clamp(Math.ceil((clipCount * chunkSec * 2) / totalSec) + 1, 3, 8),
    };
  }

  protected async complete(req: CompletionRequest): Promise<string> {
    const env = loadEnv();
    const messages = [
      { role: 'system', content: req.system },
      { role: 'user', content: req.user },
    ];
    if (req.repair) {
      messages.push({ role: 'assistant', content: req.repair.previous.slice(0, 4000) });
      messages.push({ role: 'user', content: buildRepairPrompt(req.repair.error) });
    }

    const promptTokens = estimateTokens(messages.map((m) => m.content).join('\n'));
    const numCtx = clamp(Math.ceil((promptTokens + MAX_OUTPUT_TOKENS + 512) / 4096) * 4096, 8192, 32768);

    const res = await fetch(`${env.OLLAMA_HOST}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      body: JSON.stringify({
        model: env.OLLAMA_MODEL,
        messages,
        stream: false,
        format: ollamaSchema(req.chunk.requested),
        keep_alive: '10m',
        options: { temperature: 0.2, num_ctx: numCtx, num_predict: MAX_OUTPUT_TOKENS },
      }),
    });
    if (!res.ok) {
      throw new Error(`Ollama /api/chat failed: ${res.status} ${(await res.text()).slice(0, 500)}`);
    }
    const data = (await res.json()) as {
      message?: { content?: string };
      prompt_eval_count?: number;
      eval_count?: number;
      total_duration?: number;
    };
    console.info(
      `[highlights:ollama] chunk ${req.chunk.index}${req.repair ? ' (repair)' : ''}: model=${env.OLLAMA_MODEL} ` +
        `num_ctx=${numCtx} prompt_tokens=${data.prompt_eval_count ?? '?'} output_tokens=${data.eval_count ?? '?'} ` +
        `time=${data.total_duration ? (data.total_duration / 1e9).toFixed(1) : '?'}s`,
    );
    return data.message?.content ?? '';
  }
}
