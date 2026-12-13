import { join } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import type {
  Transcript,
  TranscriptSegment,
  TranscriptWord,
  TranscriptionInput,
  TranscriptionProvider,
} from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';
import { runFfmpeg, runFfprobe } from '../util/exec.js';
import { probeMedia } from '../ingest/probe.js';

export interface WhisperApiConfig {
  /** Provider name reported on the transcript. */
  name: string;
  url: string;
  model: string;
  /** Returns the API key or throws a helpful error if it isn't configured. */
  apiKey: () => string;
}

const OPENAI_CONFIG: WhisperApiConfig = {
  name: 'openai',
  url: 'https://api.openai.com/v1/audio/transcriptions',
  model: 'whisper-1',
  apiKey: () => {
    const key = loadEnv().OPENAI_API_KEY;
    if (!key) throw new Error('OPENAI_API_KEY is required for the openai transcription provider');
    return key;
  },
};

/** Groq hosts open-source Whisper (large-v3 / large-v3-turbo) behind an OpenAI-compatible API. */
export const GROQ_CONFIG: WhisperApiConfig = {
  name: 'groq',
  url: 'https://api.groq.com/openai/v1/audio/transcriptions',
  get model() {
    return loadEnv().GROQ_WHISPER_MODEL;
  },
  apiKey: () => {
    const key = loadEnv().GROQ_API_KEY;
    if (!key) throw new Error('GROQ_API_KEY is required for the groq transcription provider');
    return key;
  },
};
/** OpenAI's upload limit is 25MB; leave headroom for multipart overhead. */
const MAX_BYTES = 24 * 1024 * 1024;
/** 20-minute chunks at 32kbps mono mp3 ≈ 4.8MB each — far under the limit. */
const CHUNK_SEC = 20 * 60;

interface VerboseJson {
  language?: string;
  duration?: number;
  words?: Array<{ word: string; start: number; end: number }>;
  segments?: Array<{ text: string; start: number; end: number }>;
}

/**
 * Paid alternative: OpenAI `whisper-1` (the only OpenAI transcription model
 * that returns word-level timestamps). Audio is re-encoded as low-bitrate
 * mono mp3 and split into 20-minute chunks so any length fits the 25MB cap.
 */
export class OpenAiWhisperProvider implements TranscriptionProvider {
  readonly name: string;

  constructor(private readonly config: WhisperApiConfig = OPENAI_CONFIG) {
    this.name = config.name;
  }

  async transcribe(input: TranscriptionInput): Promise<Transcript> {
    const apiKey = this.config.apiKey();

    input.onProgress?.(0, 'Preparing audio');
    const totalSec = await mediaDuration(input.mediaPath);
    const chunkCount = Math.max(1, Math.ceil(totalSec / CHUNK_SEC));

    const segments: TranscriptSegment[] = [];
    let language: string | undefined;

    for (let i = 0; i < chunkCount; i++) {
      const offset = i * CHUNK_SEC;
      const chunkPath = join(input.workDir, `openai-chunk-${i}.mp3`);
      await runFfmpeg(
        [
          '-ss', String(offset),
          '-t', String(CHUNK_SEC),
          '-i', input.mediaPath,
          '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k',
          chunkPath,
        ],
        { timeoutMs: 10 * 60_000 },
      );
      const size = (await stat(chunkPath)).size;
      if (size > MAX_BYTES) throw new Error(`Audio chunk ${i} is ${size} bytes, over the 25MB API limit`);
      if (size < 1024) continue; // trailing sliver of silence/no audio

      const data = await callApi(this.config, apiKey, chunkPath, input.language);
      language ??= data.language;
      segments.push(...toSegments(data, offset));
      input.onProgress?.(((i + 1) / chunkCount) * 100, `Transcribed chunk ${i + 1}/${chunkCount}`);
    }

    return { language: toIso(language ?? input.language), durationSec: totalSec, segments };
  }
}

async function mediaDuration(path: string): Promise<number> {
  try {
    return (await probeMedia(path)).durationSec;
  } catch {
    // Audio-only inputs have no video stream; fall back to a format-level duration read.
    const { stdout } = await runFfprobe(['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path]);
    const d = Number(stdout.trim());
    if (!Number.isFinite(d) || d <= 0) throw new Error(`Could not read duration of ${path}`);
    return d;
  }
}

async function callApi(config: WhisperApiConfig, apiKey: string, filePath: string, language?: string): Promise<VerboseJson> {
  const form = new FormData();
  form.append('file', new Blob([await readFile(filePath)], { type: 'audio/mpeg' }), 'audio.mp3');
  form.append('model', config.model);
  form.append('response_format', 'verbose_json');
  form.append('timestamp_granularities[]', 'word');
  form.append('timestamp_granularities[]', 'segment');
  if (language) form.append('language', language);

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(config.url, { method: 'POST', headers: { Authorization: `Bearer ${apiKey}` }, body: form });
    if (res.ok) return (await res.json()) as VerboseJson;
    const body = await res.text();
    lastErr = new Error(`${config.name} transcription failed: ${res.status} ${body.slice(0, 500)}`);
    if (res.status !== 429 && res.status < 500) break; // client errors won't fix themselves
    await new Promise((r) => setTimeout(r, 2000 * 2 ** attempt));
  }
  throw lastErr;
}

/** Attach the flat word list to segments by time, offsetting into source time. */
function toSegments(data: VerboseJson, offset: number): TranscriptSegment[] {
  const words: TranscriptWord[] = (data.words ?? [])
    .map((w) => ({ text: w.word.trim(), start: w.start + offset, end: w.end + offset }))
    .filter((w) => w.text);
  const rawSegs = data.segments ?? [];

  if (rawSegs.length === 0) {
    return words.length
      ? [{ text: words.map((w) => w.text).join(' '), start: words[0].start, end: words[words.length - 1].end, words }]
      : [];
  }

  const out: TranscriptSegment[] = [];
  let wi = 0;
  rawSegs.forEach((s, si) => {
    const segEnd = s.end + offset;
    const isLast = si === rawSegs.length - 1;
    const segWords: TranscriptWord[] = [];
    // A word belongs to this segment if its midpoint falls before the segment end.
    while (wi < words.length && (isLast || (words[wi].start + words[wi].end) / 2 <= segEnd)) {
      segWords.push(words[wi++]);
    }
    if (segWords.length) {
      out.push({
        text: s.text.trim(),
        start: segWords[0].start,
        end: segWords[segWords.length - 1].end,
        words: segWords,
      });
    }
  });
  return out;
}

/** whisper-1 verbose_json returns full language names ("english"); map the common ones to ISO-639-1. */
function toIso(lang?: string): string {
  if (!lang) return 'unknown';
  if (lang.length <= 3) return lang;
  const map: Record<string, string> = {
    english: 'en', hindi: 'hi', spanish: 'es', french: 'fr', german: 'de', portuguese: 'pt',
    italian: 'it', japanese: 'ja', korean: 'ko', chinese: 'zh', russian: 'ru', arabic: 'ar',
    bengali: 'bn', tamil: 'ta', telugu: 'te', marathi: 'mr', urdu: 'ur', punjabi: 'pa',
    gujarati: 'gu', kannada: 'kn', malayalam: 'ml', indonesian: 'id', turkish: 'tr', dutch: 'nl',
  };
  return map[lang.toLowerCase()] ?? lang;
}
