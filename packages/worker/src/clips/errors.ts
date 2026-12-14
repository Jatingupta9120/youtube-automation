/**
 * Thrown (or detected) when retrying cannot help — the input itself is bad.
 * Job-level stages fail the job immediately; per-clip stages mark the clip
 * failed immediately instead of burning retries/backoff on it.
 */
export class NonRetryableError extends Error {
  readonly retryable = false;

  constructor(message: string) {
    super(message);
    this.name = 'NonRetryableError';
  }
}

/**
 * Provider errors come from separate packages / child processes (yt-dlp,
 * ffmpeg, Python sidecars, HTTP APIs), so besides the class we also match
 * well-known messages that no amount of retrying will fix.
 */
const NON_RETRYABLE_PATTERNS: RegExp[] = [
  /too long|exceeds? (the )?(max|maximum|limit)|longer than/i,
  /unsupported url|is not a valid url|invalid url|no suitable (extractor|formats?)/i,
  /private video|video unavailable|this video (is|has been) (unavailable|removed)|been removed/i,
  /members[- ]only|join this channel|requires payment|premieres? in/i,
  /sign in to confirm (your age|you.re not a bot)|age[- ]restricted|inappropriate for some users/i,
  /copyright|blocked it in your country|not available in your country|geo[- ]?restrict/i,
  /no video stream|no audio stream|no speech|no words|invalid data found when processing input|moov atom not found/i,
  /no highlight/i,
  /\b(401|403)\b.*(unauthori[sz]ed|forbidden|invalid api key|authentication)/i,
  /invalid[_ ]api[_ ]key|incorrect api key|authentication_error/i,
  /quota ?exceeded|uploadLimitExceeded|exceeded the number of videos/i,
  /are required\. run `npm run youtube:auth`/i,
  /invalid_grant/i,
];

/**
 * Transient failures whose wording also matches a pattern above. YouTube's media
 * servers answer some requests with "HTTP Error 403: Forbidden" (expired/throttled
 * stream URLs); a fresh yt-dlp run usually succeeds, so these must be retried.
 */
const TRANSIENT_PATTERNS: RegExp[] = [/unable to download (video )?data: HTTP Error 403/i];

export function isNonRetryable(err: unknown): boolean {
  if (err instanceof NonRetryableError) return true;
  if (err && typeof err === 'object') {
    const e = err as { retryable?: unknown; name?: unknown };
    if (e.retryable === false || e.name === 'NonRetryableError') return true;
  }
  const message = errorMessage(err);
  if (TRANSIENT_PATTERNS.some((re) => re.test(message))) return false;
  return NON_RETRYABLE_PATTERNS.some((re) => re.test(message));
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return typeof err === 'string' ? err : JSON.stringify(err);
}

/** Keep stored error messages bounded (ffmpeg/yt-dlp stderr tails can be large). */
export function truncateMessage(message: string, max = 2000): string {
  return message.length > max ? `${message.slice(0, max)}…` : message;
}
