import Anthropic from '@anthropic-ai/sdk';
import { loadEnv } from '@youtube-automation/core';
import {
  CLIPS_JSON_SCHEMA,
  LlmHighlightProvider,
  buildRepairPrompt,
  estimateTokens,
  type ChunkPlan,
  type CompletionRequest,
} from './llm.js';
import { formatSentenceLines, type SentenceIndex } from './sentences.js';
import { clamp } from './postprocess.js';

/** Send the whole transcript in one call below this estimate; chunk above it. */
const SINGLE_CALL_TOKEN_LIMIT = 150_000;
const MAX_OUTPUT_TOKENS = 16_000;

/** Models that accept server-side refusal fallbacks (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set([
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5',
]);
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface AnthropicUsageTotals {
  requests: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

/**
 * Paid highlight selection via the Claude API. A 1M-context model reads a
 * multi-hour transcript in one call, so it sees the whole video arc and ranks
 * moments globally. JSON is guaranteed by structured outputs
 * (output_config.format). Token usage is logged per call and accumulated in
 * `usage` for cost tracking.
 */
export class AnthropicHighlightProvider extends LlmHighlightProvider {
  readonly name = 'anthropic';
  protected readonly concurrency = 3;
  readonly usage: AnthropicUsageTotals = {
    requests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  private client?: Anthropic;

  /** @param model Claude model id; defaults to ANTHROPIC_MODEL. */
  constructor(private readonly modelOverride?: string) {
    super();
  }

  protected chunkPlan(idx: SentenceIndex): ChunkPlan {
    const fits = estimateTokens(formatSentenceLines(idx.sentences)) < SINGLE_CALL_TOKEN_LIMIT;
    return {
      windowSec: fits ? Math.max(idx.durationSec, 1) : 60 * 60,
      overlapSec: fits ? 0 : 2 * 60,
      request: (chunkSec, totalSec, clipCount, chunkCount) =>
        chunkCount === 1
          ? clamp(Math.ceil(clipCount * 1.5) + 2, 3, 30)
          : clamp(Math.ceil((clipCount * chunkSec * 1.5) / totalSec) + 2, 3, 20),
    };
  }

  private getClient(): Anthropic {
    if (this.client) return this.client;
    const env = loadEnv();
    if (!env.ANTHROPIC_API_KEY) {
      throw new Error('ANTHROPIC_API_KEY is required when HIGHLIGHT_PROVIDER=anthropic');
    }
    this.client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
    return this.client;
  }

  protected async complete(req: CompletionRequest): Promise<string> {
    const env = loadEnv();
    const client = this.getClient();
    const model = this.modelOverride ?? env.ANTHROPIC_MODEL;

    // The transcript block is cached so the repair retry (same prefix) reads it from cache.
    const messages: Anthropic.MessageParam[] = [
      { role: 'user', content: [{ type: 'text', text: req.user, cache_control: { type: 'ephemeral' } }] },
    ];
    if (req.repair) {
      messages.push({ role: 'assistant', content: req.repair.previous.slice(0, 8000) || '{}' });
      messages.push({ role: 'user', content: buildRepairPrompt(req.repair.error) });
    }

    const body = {
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: [{ type: 'text' as const, text: req.system, cache_control: { type: 'ephemeral' as const } }],
      messages,
      output_config: {
        effort: 'medium' as const,
        format: { type: 'json_schema' as const, schema: CLIPS_JSON_SCHEMA as unknown as Record<string, unknown> },
      },
    };

    const message = FALLBACK_MODELS.has(model)
      ? await client.beta.messages
          .stream({
            ...body,
            messages: messages as Anthropic.Beta.BetaMessageParam[],
            betas: [FALLBACK_BETA],
            fallbacks: 'default',
          })
          .finalMessage()
      : await client.messages.stream(body).finalMessage();

    const u = message.usage;
    this.usage.requests += 1;
    this.usage.inputTokens += u.input_tokens ?? 0;
    this.usage.outputTokens += u.output_tokens ?? 0;
    this.usage.cacheReadTokens += u.cache_read_input_tokens ?? 0;
    this.usage.cacheWriteTokens += u.cache_creation_input_tokens ?? 0;
    console.info(
      `[highlights:anthropic] chunk ${req.chunk.index}${req.repair ? ' (repair)' : ''}: model=${message.model} ` +
        `stop=${message.stop_reason} input=${u.input_tokens} output=${u.output_tokens} ` +
        `cache_read=${u.cache_read_input_tokens ?? 0} cache_write=${u.cache_creation_input_tokens ?? 0}`,
    );

    if (message.stop_reason === 'refusal') {
      throw new Error(`Claude declined to select highlights for chunk ${req.chunk.index} (refusal)`);
    }
    // With max_tokens the JSON may be truncated; the base class's repair retry handles that.
    const blocks: Array<{ type: string; text?: string }> = message.content;
    return blocks
      .map((b) => (b.type === 'text' ? (b.text ?? '') : ''))
      .join('')
      .trim();
  }
}
