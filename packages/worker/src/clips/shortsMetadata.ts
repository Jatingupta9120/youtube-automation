import type { VideoMetadata } from '../youtube/client.js';
import type { LeanClip } from './clipJobStore.js';

const MAX_TITLE_CHARS = 100;
const MAX_DESCRIPTION_CHARS = 4900; // API limit is 5000 bytes; leave headroom
const MAX_TAGS_CHARS = 450; // API limit is 500 chars across all tags
const MAX_HASHTAGS = 15; // YouTube ignores ALL hashtags on a video with more than 60
const SHORTS_SUFFIX = ' #Shorts';

/** YouTube rejects '<' and '>' in titles/descriptions. */
const stripAngles = (s: string) => s.replace(/[<>]/g, '');
const oneLine = (s: string) => stripAngles(s).replace(/\s+/g, ' ').trim();
/** Truncate by code points so emoji / surrogate pairs are never split. */
const truncateChars = (s: string, max: number) => {
  const chars = Array.from(s);
  return chars.length <= max ? s : chars.slice(0, max).join('').trimEnd();
};

export function buildShortsTitle(raw: string): string {
  let title = oneLine(raw) || 'Short';
  if (/#shorts\b/i.test(title)) return truncateChars(title, MAX_TITLE_CHARS);
  title = truncateChars(title, MAX_TITLE_CHARS - Array.from(SHORTS_SUFFIX).length);
  return `${title}${SHORTS_SUFFIX}`;
}

const normaliseTag = (t: string) => oneLine(t).replace(/^#+/, '').replace(/[,"]/g, '');

export function buildShortsMetadata(clip: LeanClip, defaultPrivacy: VideoMetadata['privacyStatus']): VideoMetadata {
  const review = clip.review ?? {};

  const hashtags = [...new Set(['Shorts', ...clip.hashtags.map(normaliseTag).map((h) => h.replace(/\s+/g, ''))])]
    .filter(Boolean)
    .slice(0, MAX_HASHTAGS)
    .map((h) => `#${h}`);

  const body = stripAngles(review.description?.trim() || clip.hook || '').trim();
  const description = truncateChars([body, hashtags.join(' ')].filter(Boolean).join('\n\n'), MAX_DESCRIPTION_CHARS);

  const tags: string[] = [];
  let tagChars = 0;
  for (const t of (review.tags?.length ? review.tags : clip.hashtags).map(normaliseTag).filter(Boolean)) {
    if (tagChars + t.length + 1 > MAX_TAGS_CHARS) break;
    tags.push(t);
    tagChars += t.length + 1;
  }

  return {
    title: buildShortsTitle(review.title || clip.title),
    description,
    tags,
    privacyStatus: review.privacyStatus ?? defaultPrivacy,
  };
}
