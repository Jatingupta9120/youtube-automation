import type { CaptionStyle } from '@youtube-automation/core';
import { FONTS } from './assets.js';
import type { RelWord } from './zoom.js';

/**
 * Builds an ASS subtitle script (1080x1920 play-res) with reels-style
 * captions and an optional hook title card. Pure — returns a string.
 *
 * Layout: captions sit at ~72% of the height (bottom of block at y≈1400),
 * above the Shorts/Reels UI overlay (channel name, description, buttons)
 * with 110px side margins so text never runs under the right-hand buttons.
 */

const PLAY_W = 1080;
const PLAY_H = 1920;
const CAPTION_BOTTOM_Y = 1400;
const SIDE_MARGIN = 110;

/** ASS colours are &HAABBGGRR. */
const WHITE = '&H00FFFFFF';
const BLACK = '&H00000000';
const SHADOW = '&H70000000';
const HOOK_BOX = '&H1A0B0B0B'; // ~90% opaque near-black box
/** Inline \c overrides take &HBBGGRR& (no alpha byte). */
const HL_INLINE = '&H00E5FF&';
const WHITE_INLINE = '&HFFFFFF&';

interface StyleSpec {
  maxWords: number;
  maxChars: number;
  uppercase: boolean;
}

const STYLE_SPECS: Record<CaptionStyle, StyleSpec> = {
  'karaoke-highlight': { maxWords: 3, maxChars: 14, uppercase: true },
  'bold-pop': { maxWords: 3, maxChars: 14, uppercase: true },
  minimal: { maxWords: 7, maxChars: 32, uppercase: false },
};

const DEVANAGARI = /[ऀ-ॿ꣠-ꣿ]/;

export function hasDevanagari(text: string): boolean {
  return DEVANAGARI.test(text);
}

/** Neutralise ASS control characters in user/transcript text. */
export function escapeAss(text: string): string {
  return text
    .replace(/\\/g, '⧵') // ⧵ looks like a backslash, isn't one
    .replace(/\{/g, '(')
    .replace(/\}/g, ')')
    .replace(/[\r\n]+/g, ' ');
}

export function assTime(sec: number): string {
  const cs = Math.max(0, Math.round(sec * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  const c = cs % 100;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

function displayWord(raw: string, spec: StyleSpec): string {
  let t = raw.trim();
  if (spec.uppercase) {
    // Reels style drops soft punctuation, keeps ?/! for tone.
    t = t.replace(/[.,;:…]+$/u, '').replace(/^["'“‘(]+|["'”’)]+$/gu, '');
    t = t.toLocaleUpperCase();
  }
  return escapeAss(t);
}

export interface Chunk {
  words: RelWord[];
  start: number;
  end: number;
}

/** Group words into 1–N word caption chunks, breaking on punctuation, pauses and width. */
export function chunkWords(words: RelWord[], style: CaptionStyle, durationSec: number): Chunk[] {
  const spec = STYLE_SPECS[style];
  const clean = words
    .filter((w) => w.text.trim().length > 0 && w.end > 0 && w.start < durationSec)
    .map((w) => ({ text: w.text.trim(), start: Math.max(0, w.start), end: Math.min(durationSec, Math.max(w.end, w.start + 0.05)) }));

  const groups: RelWord[][] = [];
  let cur: RelWord[] = [];
  const len = (ws: RelWord[]) => ws.reduce((a, w) => a + w.text.length, 0) + Math.max(0, ws.length - 1);
  for (const w of clean) {
    const prev = cur[cur.length - 1];
    if (
      cur.length > 0 &&
      (cur.length >= spec.maxWords || len([...cur, w]) > spec.maxChars || w.start - prev.end > 0.45)
    ) {
      groups.push(cur);
      cur = [];
    }
    cur.push(w);
    if (/[.?!,;:…]["')\]]*$/u.test(w.text)) {
      groups.push(cur);
      cur = [];
    }
  }
  if (cur.length) groups.push(cur);

  const chunks: Chunk[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const start = g[0].start;
    const lastEnd = g[g.length - 1].end;
    const nextStart = i + 1 < groups.length ? groups[i + 1][0].start : Infinity;
    // Stay on screen until the next chunk if the gap is short (no flicker), else linger briefly.
    let end = nextStart - lastEnd < 0.35 ? nextStart : lastEnd + 0.3;
    end = Math.min(end, durationSec, nextStart);
    if (end - start >= 0.05) chunks.push({ words: g, start, end });
  }
  return chunks;
}

function header(): string {
  const style = (
    name: string,
    font: string,
    size: number,
    primary: string,
    outlineColour: string,
    back: string,
    borderStyle: number,
    outline: number,
    shadow: number,
    alignment: number,
    marginV: number,
    spacing = 0,
  ) => {
    // Montserrat weights are separate families (no synthetic bold); Noto Devanagari ships as Bold of its family.
    const bold = font === FONTS.devanagari ? -1 : 0;
    return `Style: ${name},${font},${size},${primary},${primary},${outlineColour},${back},${bold},0,0,0,100,100,${spacing},0,${borderStyle},${outline},${shadow},${alignment},${SIDE_MARGIN},${SIDE_MARGIN},${marginV},1`;
  };

  const capMarginV = PLAY_H - CAPTION_BOTTOM_Y;
  return [
    '[Script Info]',
    'ScriptType: v4.00+',
    `PlayResX: ${PLAY_W}`,
    `PlayResY: ${PLAY_H}`,
    'WrapStyle: 0',
    'ScaledBorderAndShadow: yes',
    'YCbCr Matrix: TV.709',
    '',
    '[V4+ Styles]',
    'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
    style('Caption', FONTS.heavy, 96, WHITE, BLACK, SHADOW, 1, 8, 5, 2, capMarginV, 1),
    style('CaptionDeva', FONTS.devanagari, 116, WHITE, BLACK, SHADOW, 1, 8, 5, 2, capMarginV, 0),
    style('Minimal', FONTS.regular, 68, WHITE, BLACK, SHADOW, 1, 4, 2, 2, capMarginV - 40),
    style('MinimalDeva', FONTS.devanagari, 82, WHITE, BLACK, SHADOW, 1, 4, 2, 2, capMarginV - 40),
    style('Hook', FONTS.bold, 70, WHITE, HOOK_BOX, HOOK_BOX, 3, 22, 0, 8, 210),
    style('HookDeva', FONTS.devanagari, 76, WHITE, HOOK_BOX, HOOK_BOX, 3, 22, 0, 8, 210),
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
  ].join('\n');
}

const dialogue = (layer: number, start: number, end: number, style: string, text: string) =>
  `Dialogue: ${layer},${assTime(start)},${assTime(end)},${style},,0,0,0,,${text}`;

/**
 * Script-aware style (Montserrat has no Devanagari glyphs, and Devanagari
 * needs a larger size to read at the same visual weight). Other scripts fall
 * back to fontconfig's glyph fallback via libass.
 */
function styleFor(base: 'Caption' | 'Minimal' | 'Hook', text: string): string {
  return hasDevanagari(text) ? `${base}Deva` : base;
}

export function buildAss(opts: {
  words: RelWord[];
  durationSec: number;
  style: CaptionStyle;
  emphasisTimes: number[];
  hook?: string;
  showHook: boolean;
}): string {
  const lines: string[] = [header()];
  const spec = STYLE_SPECS[opts.style];
  const chunks = chunkWords(opts.words, opts.style, opts.durationSec);
  // Each emphasis time highlights exactly ONE word: the one containing it, else the nearest start within 0.3s.
  const emphasised = new Set<RelWord>();
  for (const e of opts.emphasisTimes) {
    let best: RelWord | undefined;
    let bestD = 0.3;
    for (const w of opts.words) {
      const d = e >= w.start && e <= w.end ? 0 : Math.abs(w.start - e);
      if (d < bestD || (d === 0 && bestD !== 0)) {
        best = w;
        bestD = d;
      }
    }
    if (best) emphasised.add(best);
  }
  const isEmphasis = (w: RelWord) => [...emphasised].some((e) => e.start === w.start && e.text === w.text);

  for (const chunk of chunks) {
    const texts = chunk.words.map((w) => displayWord(w.text, spec));
    const joined = texts.join(' ');

    if (opts.style === 'minimal') {
      lines.push(dialogue(0, chunk.start, chunk.end, styleFor('Minimal', joined), `{\\fad(60,60)}${joined}`));
      continue;
    }

    if (opts.style === 'bold-pop') {
      const body = chunk.words
        .map((w, k) => (isEmphasis(w) ? `{\\c${HL_INLINE}}${texts[k]}{\\c${WHITE_INLINE}}` : texts[k]))
        .join(' ');
      lines.push(
        dialogue(0, chunk.start, chunk.end, styleFor('Caption', joined), `{\\fscx78\\fscy78\\t(0,110,\\fscx100\\fscy100)}${body}`),
      );
      continue;
    }

    // karaoke-highlight: one event per active word; the active word turns
    // yellow and swells slightly, the chunk pops in on its first word.
    for (let j = 0; j < chunk.words.length; j++) {
      const evStart = j === 0 ? chunk.start : chunk.words[j].start;
      const evEnd = j + 1 < chunk.words.length ? chunk.words[j + 1].start : chunk.end;
      if (evEnd - evStart < 0.02) continue;
      const pop = j === 0 ? '\\fscx86\\fscy86\\t(0,90,\\fscx100\\fscy100)' : '';
      const body = texts
        .map((t, k) =>
          k === j ? `{\\c${HL_INLINE}\\fscx110\\fscy110}${t}{\\c${WHITE_INLINE}\\fscx100\\fscy100}` : t,
        )
        .join(' ');
      lines.push(dialogue(0, evStart, evEnd, styleFor('Caption', joined), `{${pop}}${body}`));
    }
  }

  if (opts.showHook && opts.hook?.trim()) {
    const hook = escapeAss(opts.hook.trim());
    const end = Math.min(2.6, Math.max(0.5, opts.durationSec - 0.1));
    lines.push(dialogue(1, 0, end, styleFor('Hook', hook), `{\\fad(150,300)}${hook}`));
  }
  return lines.join('\n') + '\n';
}
