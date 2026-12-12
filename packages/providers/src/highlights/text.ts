import type { TranscriptWord } from '@youtube-automation/core';

/** Words/phrases that tend to open or carry a strong short-form moment. */
export const HOOK_PHRASES = [
  'secret', 'never', 'always', 'nobody', 'everyone', 'how to', 'why', 'mistake', 'mistakes', 'truth',
  'actually', 'crazy', 'insane', 'shocking', 'surprising', 'biggest', 'worst', 'best', 'most', 'only',
  'stop', 'don\'t', 'must', 'need to', 'here\'s', 'the reason', 'the problem', 'the key', 'imagine',
  'what if', 'did you know', 'you won\'t', 'changed my life', 'nobody tells', 'the moment', 'i realized',
  'lesson', 'trick', 'hack', 'tip', 'rule', 'money', 'million', 'billion', 'fail', 'failed', 'success',
  'love', 'hate', 'fear', 'afraid', 'dangerous', 'wrong', 'right now', 'game changer', 'honestly',
];

const HOOK_RE = new RegExp(
  `\\b(${HOOK_PHRASES.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')).join('|')})\\b`,
  'gi',
);

/** Sentence openers that usually mean "continues a previous thought". */
const DANGLING_OPENERS =
  /^(and|but|so|or|because|which|then|also|plus|anyway|like|um|uh|yeah|okay|ok|that's why|that is why|this is why|it's because|it is because|that's because|that is because|which is why|that was|after that)\b/i;

const STOPWORDS = new Set(
  `a an the and or but so if then than that this these those to of in on at for from by with about as into
  like through over after before under again further once here there when where why how all any both each few
  more most other some such no nor not only own same too very can will just don should now i me my we our you
  your he him his she her it its they them their what which who whom is are was were be been being have has had
  do does did doing would could gonna wanna yeah okay ok um uh really thing things know think going get got
  actually lot kind sort right well mean say said one two also because people way something yes`.split(/\s+/),
);

export function countHookHits(text: string): number {
  return (text.match(HOOK_RE) ?? []).length;
}

export function isDanglingOpener(text: string): boolean {
  return DANGLING_OPENERS.test(text.trim());
}

const NUMBER_RE = /^\$?\d[\d,.]*(%|k|m|x)?$/i;

export function normalizeToken(text: string): string {
  return text.toLowerCase().replace(/^[^\p{L}\p{N}$]+|[^\p{L}\p{N}%]+$/gu, '');
}

/** Is this word a natural punch-in point (number, hook word, exclamation)? */
export function isEmphasisWord(w: TranscriptWord): boolean {
  const t = normalizeToken(w.text);
  if (!t) return false;
  if (NUMBER_RE.test(t)) return true;
  if (/!$/.test(w.text)) return true;
  HOOK_RE.lastIndex = 0;
  return t.length > 2 && HOOK_RE.test(t);
}

/** Up to 5 hashtag keywords (lowercase, no '#') from frequent content words. */
export function extractHashtags(text: string, max = 5): string[] {
  const counts = new Map<string, number>();
  for (const raw of text.split(/\s+/)) {
    const t = normalizeToken(raw).replace(/[^\p{L}\p{N}]/gu, '');
    if (t.length < 4 || STOPWORDS.has(t) || /^\d+$/.test(t)) continue;
    counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const tags = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || b[0].length - a[0].length || a[0].localeCompare(b[0]))
    .slice(0, max)
    .map(([t]) => t);
  if (!tags.includes('shorts')) tags.push('shorts');
  return tags.slice(0, Math.max(3, Math.min(max, tags.length)));
}

/** Normalise LLM hashtags: strip '#', spaces and punctuation, lowercase, dedupe, 3–5 items. */
export function cleanHashtags(tags: unknown, fallbackText: string): string[] {
  const out: string[] = [];
  if (Array.isArray(tags)) {
    for (const t of tags) {
      if (typeof t !== 'string') continue;
      const clean = t.replace(/#/g, '').replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
      if (clean.length >= 2 && clean.length <= 30 && !out.includes(clean)) out.push(clean);
      if (out.length >= 5) break;
    }
  }
  if (out.length < 3) {
    for (const t of extractHashtags(fallbackText)) {
      if (!out.includes(t)) out.push(t);
      if (out.length >= 3) break;
    }
  }
  return out.slice(0, 5);
}

/** Truncate at a word boundary, adding an ellipsis only when cut mid-thought. */
export function truncateWords(text: string, maxChars: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxChars) return clean;
  const cut = clean.slice(0, maxChars - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const base = (lastSpace > maxChars * 0.5 ? cut.slice(0, lastSpace) : cut).replace(/[\s,;:—–-]+$/, '');
  return `${base}…`;
}

/** Strip hashtags / surrounding quotes from an LLM-written title. */
export function cleanTitle(text: string, maxChars: number): string {
  const t = text
    .replace(/(\s*#[\p{L}\p{N}_]+)+\s*$/u, '') // trailing hashtag run
    .replace(/#(?=\p{L})/gu, '') // inline "#word" → "word" (keeps "#1")
    .replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return truncateWords(t, maxChars);
}

/**
 * Pick punch-in zoom times: prefer the given candidates, else emphasis
 * words; keep them ≥ minGap apart and at most one per ~3s of clip.
 */
export function pickEmphasisTimes(
  words: TranscriptWord[],
  start: number,
  end: number,
  preferred: number[] = [],
  minGap = 2.5,
): number[] {
  const inRange = words.filter((w) => w.start >= start && w.end <= end + 0.01);
  if (inRange.length === 0) return [];
  const maxCount = Math.max(1, Math.floor((end - start) / 3));

  const snap = (t: number): number => {
    let best = inRange[0];
    for (const w of inRange) if (Math.abs(w.start - t) < Math.abs(best.start - t)) best = w;
    return best.start;
  };

  const candidates: number[] = [];
  for (const t of preferred) {
    if (Number.isFinite(t) && t >= start - 0.5 && t <= end + 0.5) candidates.push(snap(t));
  }
  if (candidates.length === 0) {
    for (const w of inRange) if (isEmphasisWord(w)) candidates.push(w.start);
  }

  const picked: number[] = [];
  for (const t of [...new Set(candidates)].sort((a, b) => a - b)) {
    // Skip the first 0.5s: the cut itself is already a visual change.
    if (t < start + 0.5) continue;
    if (picked.length && t - picked[picked.length - 1] < minGap) continue;
    picked.push(Math.round(t * 100) / 100);
    if (picked.length >= maxCount) break;
  }
  return picked;
}
