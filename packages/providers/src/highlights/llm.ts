import { z } from 'zod';
import type { HighlightCandidate, HighlightInput, HighlightProvider } from '@youtube-automation/core';
import { buildSentenceIndex, formatSentenceLines, type Sentence, type SentenceIndex } from './sentences.js';
import { finalizeCandidates, resolveBounds, type Bounds, type RawCandidate } from './postprocess.js';
import { heuristicCandidates } from './heuristic.js';

// ---------------------------------------------------------------------------
// Prompt
// ---------------------------------------------------------------------------

/** Stable across every call (cache-friendly): no per-request values in here. */
export const SYSTEM_PROMPT = `You are a senior short-form video editor. You cut long videos (podcasts, interviews, talks, vlogs, tutorials) into viral vertical clips for YouTube Shorts, Instagram Reels and TikTok.

You receive a transcript excerpt. Each line is "[start-end] sentence", with times in seconds from the start of the FULL video.

What makes a great clip:
- A HOOK in the first 3 seconds: a bold claim, a surprising fact, a question, a conflict, or a strong emotion. Never start with filler ("so", "and", "um", "like I said").
- A PAYOFF: the punchline, answer, insight, twist or emotional peak lands before the clip ends. End on a complete thought, never mid-sentence.
- STANDALONE: it makes sense to someone who has never seen the rest of the video (no unresolved "he", "that thing", "as I said earlier").
- High value density: an actionable tip, a contrarian or controversial opinion, a personal story with an arc, a funny moment, a quotable line, a clear explanation of one idea.
- Prefer moments with energy and conviction over slow, hedged or rambling passages.

Rules:
- "start" must be the start time of a line and "end" must be the end time of a line (copy the numbers exactly from the transcript).
- Respect the requested minimum and maximum duration (end - start).
- Clips must not overlap each other.
- "title": curiosity-driven YouTube Shorts title, max 70 characters, no hashtags, no clickbait lies, in the same language as the transcript.
- "hook": short on-screen text shown during the first seconds, max 60 characters, same language as the transcript.
- "reason": one sentence explaining why this moment works.
- "score": honest 0-100 estimate of viral potential; reserve 90+ for exceptional moments.
- "hashtags": 3 to 5 relevant lowercase single-word tags WITHOUT the '#' character.
- "emphasis": up to 5 timestamps (seconds) of punchy words inside the clip, for zoom-in effects.
- Return the requested number of clips, each a DIFFERENT moment, ranked best first. Only return fewer if the excerpt genuinely lacks enough distinct moments.
- Output ONLY a JSON object of the form {"clips": [...]}. No prose, no markdown.`;

export function buildUserPrompt(chunk: LlmChunk, input: HighlightInput, b: Bounds): string {
  const title = input.sourceTitle?.trim();
  const lang = input.transcript.language?.trim();
  return [
    title ? `Video title: ${title}` : '',
    lang ? `Transcript language: ${lang}` : '',
    `Excerpt covers ${chunk.start.toFixed(0)}s to ${chunk.end.toFixed(0)}s of the video.`,
    '',
    'TRANSCRIPT:',
    formatSentenceLines(chunk.sentences),
    '',
    `TASK: Find the ${chunk.requested} best standalone clips in this excerpt. Return ${chunk.requested} clips spread across the excerpt, best first.`,
    `Each clip must be between ${b.min} and ${b.max} seconds long (end - start).`,
    'Return {"clips":[{"start":number,"end":number,"title":string,"hook":string,"reason":string,"score":number,"hashtags":[string],"emphasis":[number]}]}',
  ]
    .filter((l, i) => l !== '' || i > 2)
    .join('\n');
}

export function buildRepairPrompt(error: string): string {
  return `Your previous answer could not be used: ${error}\nReply again with ONLY the JSON object {"clips":[...]} following every rule. Use start/end times copied from the transcript lines.`;
}

/** JSON Schema for structured outputs (Anthropic output_config / Ollama `format`). */
export const CLIPS_JSON_SCHEMA = {
  type: 'object',
  properties: {
    clips: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          start: { type: 'number' },
          end: { type: 'number' },
          title: { type: 'string' },
          hook: { type: 'string' },
          reason: { type: 'string' },
          score: { type: 'number' },
          hashtags: { type: 'array', items: { type: 'string' } },
          emphasis: { type: 'array', items: { type: 'number' } },
        },
        required: ['start', 'end', 'title', 'hook', 'reason', 'score', 'hashtags', 'emphasis'],
        additionalProperties: false,
      },
    },
  },
  required: ['clips'],
  additionalProperties: false,
} as const;

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

export interface LlmChunk {
  index: number;
  start: number;
  end: number;
  sentences: Sentence[];
  /** How many candidates to ask this chunk for. */
  requested: number;
}

export interface ChunkPlan {
  windowSec: number;
  overlapSec: number;
  /** Candidates requested from a chunk given its share of the video. */
  request: (chunkSec: number, totalSec: number, clipCount: number, chunkCount: number) => number;
}

export function planChunks(idx: SentenceIndex, clipCount: number, plan: ChunkPlan): LlmChunk[] {
  const total = idx.durationSec;
  const ss = idx.sentences;
  const ranges: Array<[number, number]> = [];
  if (total <= plan.windowSec * 1.15) {
    ranges.push([0, total]);
  } else {
    const step = plan.windowSec - plan.overlapSec;
    for (let s = 0; s < total; s += step) {
      const e = Math.min(total, s + plan.windowSec);
      ranges.push([s, e]);
      if (e >= total) break;
    }
    // Fold a tiny trailing window into the previous one.
    if (ranges.length > 1) {
      const last = ranges[ranges.length - 1];
      if (last[1] - last[0] < plan.windowSec * 0.35) {
        ranges.pop();
        ranges[ranges.length - 1][1] = total;
      }
    }
  }

  return ranges
    .map(([s, e], i) => {
      const sentences = ss.filter((x) => x.start >= s && x.start < e);
      const end = sentences.length ? Math.max(e, sentences[sentences.length - 1].end) : e;
      return {
        index: i,
        start: s,
        end,
        sentences,
        requested: plan.request(end - s, total, clipCount, ranges.length),
      };
    })
    .filter((c) => c.sentences.length > 0);
}

// ---------------------------------------------------------------------------
// Response parsing (tolerant)
// ---------------------------------------------------------------------------

/** Accepts 12.5, "12.5", "12.5s", "1:02.5", "01:02:03". */
export function parseTime(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v !== 'string') return NaN;
  const s = v.trim().replace(/s$/i, '');
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const m = s.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
  if (m) return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  return NaN;
}

const looseNumber = z.union([z.number(), z.string()]).transform(parseTime);

const clipItemSchema = z.object({
  start: looseNumber,
  end: looseNumber,
  title: z.string().catch(''),
  hook: z.string().catch(''),
  reason: z.string().catch(''),
  score: z.union([z.number(), z.string()]).transform(Number).catch(50),
  hashtags: z
    .union([z.array(z.string()), z.string().transform((s) => s.split(/[\s,]+/).filter(Boolean))])
    .catch([]),
  emphasis: z.array(looseNumber).catch([]),
});

const KEY_ALIASES: Record<string, string> = {
  start_time: 'start', startTime: 'start', start_sec: 'start', startSec: 'start', from: 'start',
  end_time: 'end', endTime: 'end', end_sec: 'end', endSec: 'end', to: 'end',
  emphasis_times: 'emphasis', emphasisTimes: 'emphasis', tags: 'hashtags',
  virality: 'score', viral_score: 'score', why: 'reason', explanation: 'reason',
};

function normalizeKeys(o: unknown): unknown {
  if (!o || typeof o !== 'object' || Array.isArray(o)) return o;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
    const key = KEY_ALIASES[k] ?? k;
    if (!(key in out)) out[key] = v;
  }
  return out;
}

/** Pull a JSON value out of model text: fenced blocks, leading prose, trailing commas. */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1] : text).trim();
  const attempts = [body];
  const firstObj = body.indexOf('{');
  const firstArr = body.indexOf('[');
  const first = firstObj < 0 ? firstArr : firstArr < 0 ? firstObj : Math.min(firstObj, firstArr);
  if (first >= 0) {
    const close = body[first] === '{' ? '}' : ']';
    const last = body.lastIndexOf(close);
    if (last > first) attempts.push(body.slice(first, last + 1));
  }
  for (const a of attempts) {
    for (const candidate of [a, a.replace(/,\s*([}\]])/g, '$1')]) {
      try {
        return JSON.parse(candidate);
      } catch {
        /* try next */
      }
    }
  }
  throw new Error('response is not valid JSON');
}

export interface ParsedClips {
  clips: RawCandidate[];
  rawCount: number;
  invalid: number;
}

/** Validate a model response against a chunk; throws if it is unusable. */
export function parseClipsResponse(text: string, chunk: LlmChunk): ParsedClips {
  const data = extractJson(text);
  let items: unknown[] | undefined;
  if (Array.isArray(data)) items = data;
  else if (data && typeof data === 'object') {
    const o = data as Record<string, unknown>;
    const arr = o.clips ?? o.highlights ?? o.results ?? Object.values(o).find(Array.isArray);
    if (Array.isArray(arr)) items = arr;
    else if ('start' in o && 'end' in o) items = [o];
  }
  if (!items) throw new Error('JSON has no "clips" array');

  const parsed = items
    .map((it) => clipItemSchema.safeParse(normalizeKeys(it)))
    .filter((r) => r.success)
    .map((r) => r.data);

  // Some models answer on a 0–1 or 0–10 scale.
  const maxScore = Math.max(0, ...parsed.map((p) => (Number.isFinite(p.score) ? p.score : 0)));
  const scale = maxScore > 0 && maxScore <= 1 ? 100 : maxScore > 1 && maxScore <= 10 ? 10 : 1;

  const slack = 5;
  const clips: RawCandidate[] = [];
  for (const p of parsed) {
    if (!Number.isFinite(p.start) || !Number.isFinite(p.end) || p.end <= p.start) continue;
    if (p.start < chunk.start - slack || p.start > chunk.end + slack) continue;
    clips.push({
      start: p.start,
      end: Math.min(p.end, chunk.end + 60),
      title: p.title,
      hook: p.hook,
      reason: p.reason,
      score: Number.isFinite(p.score) ? p.score * scale : 50,
      hashtags: p.hashtags,
      emphasis: p.emphasis.filter(Number.isFinite),
      source: 'llm',
    });
  }
  if (items.length > 0 && clips.length === 0) {
    throw new Error(`none of the ${items.length} clips had valid start/end times inside ${chunk.start.toFixed(0)}-${chunk.end.toFixed(0)}s`);
  }
  return { clips, rawCount: items.length, invalid: items.length - clips.length };
}

// ---------------------------------------------------------------------------
// Base provider
// ---------------------------------------------------------------------------

export interface CompletionRequest {
  system: string;
  user: string;
  /** Present on the single repair retry. */
  repair?: { previous: string; error: string };
  chunk: LlmChunk;
}

export function log(provider: string, msg: string): void {
  console.info(`[highlights:${provider}] ${msg}`);
}

/**
 * Chunk → ask the model → validate (one repair retry) → merge → snap/dedupe
 * → top up from the heuristic scorer. Subclasses only implement complete().
 */
export abstract class LlmHighlightProvider implements HighlightProvider {
  abstract readonly name: string;
  protected abstract chunkPlan(idx: SentenceIndex): ChunkPlan;
  protected abstract readonly concurrency: number;
  protected abstract complete(req: CompletionRequest): Promise<string>;

  async selectHighlights(input: HighlightInput): Promise<HighlightCandidate[]> {
    const idx = buildSentenceIndex(input.transcript);
    if (idx.sentences.length === 0) return [];
    const b = resolveBounds(input);
    const chunks = planChunks(idx, input.clipCount, this.chunkPlan(idx));
    log(this.name, `${chunks.length} chunk(s) for ${idx.durationSec.toFixed(0)}s / ${idx.sentences.length} sentences`);

    const errors: unknown[] = [];
    const results = await mapPool(chunks, this.concurrency, async (chunk) => {
      try {
        return await this.runChunk(chunk, input, b);
      } catch (err) {
        errors.push(err);
        log(this.name, `chunk ${chunk.index} failed: ${err instanceof Error ? err.message : String(err)}`);
        return [] as RawCandidate[];
      }
    });

    if (errors.length === chunks.length) {
      // Nothing came back at all (model down / misconfigured): surface it so the
      // worker's retry/backoff kicks in instead of silently degrading.
      throw errors[0] instanceof Error ? errors[0] : new Error(String(errors[0]));
    }

    const llm = results.flat();
    const final = finalizeCandidates(idx, input, llm, heuristicCandidates(idx, input));
    const fromLlm = final.filter((c) => !c.reason.startsWith('Auto-selected (heuristic)')).length;
    log(this.name, `${llm.length} raw LLM candidates → ${final.length} clips (${fromLlm} LLM, ${final.length - fromLlm} heuristic top-up)`);
    return final;
  }

  private async runChunk(chunk: LlmChunk, input: HighlightInput, b: Bounds): Promise<RawCandidate[]> {
    const user = buildUserPrompt(chunk, input, b);
    const t0 = Date.now();
    const first = await this.complete({ system: SYSTEM_PROMPT, user, chunk });
    try {
      const parsed = parseClipsResponse(first, chunk);
      log(this.name, `chunk ${chunk.index}: ${parsed.clips.length}/${parsed.rawCount} valid in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      return parsed.clips;
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      log(this.name, `chunk ${chunk.index}: invalid response (${error}) — repair retry`);
      const second = await this.complete({ system: SYSTEM_PROMPT, user, chunk, repair: { previous: first, error } });
      const parsed = parseClipsResponse(second, chunk);
      log(this.name, `chunk ${chunk.index}: repaired, ${parsed.clips.length}/${parsed.rawCount} valid in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
      return parsed.clips;
    }
  }
}

async function mapPool<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return out;
}

/** Rough token estimate for planning (≈3.5 chars/token for English + timestamps). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
