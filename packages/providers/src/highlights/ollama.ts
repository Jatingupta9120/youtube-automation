import { loadEnv } from '@youtube-automation/core';
import { CLIPS_JSON_SCHEMA, LlmHighlightProvider, buildRepairPrompt, estimateTokens, type ChunkPlan, type CompletionRequest } from './llm.js';
import { clamp } from './postprocess.js';
import http from 'node:http';
import https from 'node:https';

const REQUEST_TIMEOUT_MS = 15 * 60_000; // whole-call cap; CPU inference on a long chunk can be slow
/** ~130 tokens per candidate × up to 15 candidates, with headroom. Bounded fields keep real output well below. */
const MAX_OUTPUT_TOKENS = 4096;

/**
 * Small local models under a JSON grammar tend to close the array after one
 * item. Ollama compiles `minItems`/`maxItems` into the grammar, which forces
 * the requested number of candidates (post-processing drops weak ones).
 */
function ollamaSchema(requested: number) {
  const clips = CLIPS_JSON_SCHEMA.properties.clips;
  const p = clips.items.properties;
  // Every string/array is bounded: an unbounded field lets a small model loop
  // inside it (e.g. appending emphasis timestamps) until num_predict truncates
  // the JSON. Limits are a little above what post-processing keeps.
  const items = {
    ...clips.items,
    properties: {
      ...p,
      title: { ...p.title, maxLength: 90 },
      hook: { ...p.hook, maxLength: 80 },
      reason: { ...p.reason, maxLength: 220 },
      hashtags: { ...p.hashtags, items: { type: 'string', maxLength: 30 }, maxItems: 5 },
      emphasis: { ...p.emphasis, maxItems: 6 },
    },
  };
  const n = Math.max(1, requested);
  return { ...CLIPS_JSON_SCHEMA, properties: { clips: { ...clips, items, minItems: n, maxItems: n } } };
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

    const body = JSON.stringify({
      model: env.OLLAMA_MODEL,
      messages,
      stream: true,
      format: ollamaSchema(req.chunk.requested),
      // Reasoning models (qwen3.x, gemma4) would otherwise emit minutes of hidden
      // thinking on CPU before the JSON; the schema-constrained task doesn't need it.
      think: false,
      keep_alive: '1m', // free ~3GB RAM soon after selection so transcription/renders aren't starved
      options: {
        temperature: 0.2,
        repeat_penalty: 1.1, // discourages degenerate repetition loops in small quantized models
        num_ctx: numCtx,
        num_predict: MAX_OUTPUT_TOKENS,
      },
    });
    const stream = await postStreaming(`${env.OLLAMA_HOST}/api/chat`, body, REQUEST_TIMEOUT_MS);

    interface Line {
      message?: { content?: string };
      done?: boolean;
      done_reason?: string;
      error?: string;
      prompt_eval_count?: number;
      eval_count?: number;
      total_duration?: number;
    }
    let content = '';
    let final: Line = {};
    let buf = '';
    const decoder = new TextDecoder();
    const handle = (raw: string) => {
      if (!raw.trim()) return;
      const line = JSON.parse(raw) as Line;
      if (line.error) throw new Error(`Ollama error: ${line.error}`);
      content += line.message?.content ?? '';
      if (line.done) final = line;
    };
    for await (const chunk of stream) {
      buf += decoder.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        handle(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    }
    handle(buf + decoder.decode());

    console.info(
      `[highlights:ollama] chunk ${req.chunk.index}${req.repair ? ' (repair)' : ''}: model=${env.OLLAMA_MODEL} ` +
        `num_ctx=${numCtx} prompt_tokens=${final.prompt_eval_count ?? '?'} output_tokens=${final.eval_count ?? '?'} ` +
        `time=${final.total_duration ? (final.total_duration / 1e9).toFixed(1) : '?'}s done=${final.done_reason ?? '?'}`,
    );
    if (final.done_reason === 'length') {
      throw new Error(`Ollama output hit num_predict=${MAX_OUTPUT_TOKENS} (truncated JSON)`);
    }
    return content;
  }
}

/**
 * POST and return the response body as a stream, using node:http directly.
 *
 * Not global fetch: undici enforces a hidden 300s headersTimeout, and Ollama
 * sends no headers until the model is loaded (cold load of a 3–4GB model on a
 * RAM-tight box can exceed 5 min). Here the only limit is our own overall
 * timeout, which also covers the body.
 */
function postStreaming(url: string, body: string, timeoutMs: number): Promise<AsyncIterable<Buffer>> {
  const u = new URL(url);
  const client = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      u,
      { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } },
      (res) => {
        if ((res.statusCode ?? 0) >= 400) {
          let text = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (text += c));
          res.on('end', () => reject(new Error(`Ollama /api/chat failed: ${res.statusCode} ${text.slice(0, 500)}`)));
          return;
        }
        res.on('close', () => clearTimeout(timer));
        resolve(res);
      },
    );
    const timer = setTimeout(
      () => req.destroy(new Error(`Ollama request timed out after ${Math.round(timeoutMs / 1000)}s`)),
      timeoutMs,
    );
    req.on('error', (err) => {
      clearTimeout(timer);
      reject(new Error(`Ollama request failed (${url}): ${err.message}`));
    });
    req.end(body);
  });
}
