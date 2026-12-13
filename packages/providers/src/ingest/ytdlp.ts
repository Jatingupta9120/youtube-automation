import { readdir } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type {
  FetchSectionInput,
  IngestResult,
  IngestUrlInput,
  MediaProbe,
  SourceIngestor,
  SourceSectionFetcher,
} from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';
import { runCommand } from '../util/exec.js';
import { probeMedia } from './probe.js';

/** ≤1080p, prefer H.264 + AAC (cheap to decode/cut, no re-encode on merge). */
const FORMAT_SELECTOR =
  'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b';

/** Audio only; sites without a separate audio stream fall back to the smallest full file. */
const AUDIO_FORMAT_SELECTOR = 'ba[ext=m4a]/ba/b[height<=480]/b';

const METADATA_TIMEOUT_MS = 2 * 60_000;
const DOWNLOAD_TIMEOUT_MS = 3 * 60 * 60_000;
const SECTION_TIMEOUT_MS = 15 * 60_000;

/** Flags every download shares. */
const COMMON_ARGS = ['--no-playlist', '--no-warnings', '--newline', '--no-part', '--restrict-filenames'];

interface YtDlpInfo {
  title?: string;
  duration?: number;
  is_live?: boolean;
  live_status?: string;
  _type?: string;
}

/**
 * Downloads any yt-dlp-supported URL (YouTube, Instagram, X, Vimeo, ...,
 * plus direct .mp4/.webm links via the generic extractor). Always runs the
 * binary without a shell; the URL is passed after `--` so it can never be
 * parsed as an option.
 */
export class YtDlpIngestor implements SourceIngestor, SourceSectionFetcher {
  readonly name = 'yt-dlp';

  async ingestUrl(input: IngestUrlInput): Promise<IngestResult> {
    const url = validateUrl(input.url);
    const bin = loadEnv().YT_DLP_BIN;

    // 1. Metadata only — reject too-long/live sources before spending bandwidth.
    input.onProgress?.(0, 'Reading video metadata');
    const info = await this.fetchInfo(bin, url);
    if (info.is_live || info.live_status === 'is_live' || info.live_status === 'is_upcoming') {
      throw new Error('Live streams and premieres are not supported — wait until the stream has ended.');
    }
    if (info.duration && info.duration > input.maxDurationSec) {
      throw new Error(
        `Video is ${formatDuration(info.duration)} long; the limit is ${formatDuration(input.maxDurationSec)} (MAX_SOURCE_DURATION_SEC).`,
      );
    }

    // 2. Download: the audio track only, or the whole video.
    const finalPath = input.audioOnly
      ? await download(bin, url, ['-f', AUDIO_FORMAT_SELECTOR], join(input.destDir, 'source-audio.%(ext)s'), DOWNLOAD_TIMEOUT_MS, input.onProgress)
      : await download(
          bin,
          url,
          ['-f', FORMAT_SELECTOR, '--merge-output-format', 'mp4'],
          join(input.destDir, 'source.%(ext)s'),
          DOWNLOAD_TIMEOUT_MS,
          input.onProgress,
        );
    input.onProgress?.(100, 'Download complete');

    const probe = await probeMedia(finalPath, { requireVideo: !input.audioOnly });
    if (probe.durationSec > input.maxDurationSec) {
      throw new Error(
        `Video is ${formatDuration(probe.durationSec)} long; the limit is ${formatDuration(input.maxDurationSec)}.`,
      );
    }
    return { ...probe, localPath: finalPath, title: info.title };
  }

  /**
   * Downloads [startSec, endSec] of the video, cut at exactly those times
   * (`--force-keyframes-at-cuts` re-encodes the edges), as source-section.mp4.
   */
  async fetchSection(input: FetchSectionInput): Promise<{ localPath: string } & MediaProbe> {
    const url = validateUrl(input.url);
    const bin = loadEnv().YT_DLP_BIN;
    const range = `*${input.startSec.toFixed(2)}-${input.endSec.toFixed(2)}`;
    const localPath = await download(
      bin,
      url,
      ['-f', FORMAT_SELECTOR, '--merge-output-format', 'mp4', '--download-sections', range, '--force-keyframes-at-cuts'],
      join(input.destDir, 'section.%(ext)s'),
      SECTION_TIMEOUT_MS,
      input.onProgress,
    );
    return { ...(await probeMedia(localPath)), localPath };
  }

  probe(localPath: string): Promise<MediaProbe> {
    return probeMedia(localPath);
  }

  private async fetchInfo(bin: string, url: string): Promise<YtDlpInfo> {
    let stdout: string;
    try {
      ({ stdout } = await runCommand(
        bin,
        ['--dump-single-json', '--skip-download', '--no-playlist', '--no-warnings', '--', url],
        { timeoutMs: METADATA_TIMEOUT_MS },
      ));
    } catch (err) {
      throw new Error(explainYtDlpError(err));
    }
    try {
      const info = JSON.parse(stdout) as YtDlpInfo;
      if (info._type === 'playlist') {
        throw new Error('That link is a playlist — paste a link to a single video.');
      }
      return info;
    } catch (err) {
      if (err instanceof Error && err.message.includes('playlist')) throw err;
      throw new Error('yt-dlp returned unreadable metadata for this URL.');
    }
  }
}

/**
 * Runs one yt-dlp download to `outputTemplate` and returns the final file path.
 * Progress is kept monotonic (yt-dlp reports video and audio as separate 0→100% runs).
 */
async function download(
  bin: string,
  url: string,
  formatArgs: string[],
  outputTemplate: string,
  timeoutMs: number,
  onProgress?: (percent: number, message?: string) => void,
): Promise<string> {
  let finalPath: string | undefined;
  let reported = -1;
  try {
    await runCommand(
      bin,
      [...COMMON_ARGS, ...formatArgs, '-o', outputTemplate, '--print', 'after_move:filepath', '--progress', '--', url],
      {
        timeoutMs,
        captureStdout: false,
        onStdoutLine: (line) => {
          const pct = parseProgress(line);
          if (pct !== undefined) {
            const capped = Math.min(99, Math.floor(pct));
            if (capped > reported) {
              reported = capped;
              onProgress?.(capped, `Downloading ${capped}%`);
            }
          } else if (line.startsWith('/') || /^[A-Za-z]:\\/.test(line)) {
            finalPath = line.trim();
          }
        },
      },
    );
  } catch (err) {
    throw new Error(explainYtDlpError(err));
  }
  return finalPath ?? (await findDownloadedFile(dirname(outputTemplate), basename(outputTemplate).split('.')[0]));
}

function validateUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    throw new Error(`Not a valid URL: ${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http(s) URLs are supported.');
  }
  return parsed.toString();
}

/** `[download]  42.3% of ...` → 42.3 */
function parseProgress(line: string): number | undefined {
  const m = /^\[download\]\s+([\d.]+)%/.exec(line);
  if (!m) return undefined;
  const v = Number(m[1]);
  return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : undefined;
}

async function findDownloadedFile(dir: string, stem: string): Promise<string> {
  const files = await readdir(dir);
  const found = files.find((f) => f.startsWith(`${stem}.`) && /\.(mp4|mkv|webm|mov|m4a|mp3|opus|ogg|aac)$/i.test(f));
  if (!found) throw new Error('yt-dlp finished but no downloaded file was found.');
  return join(dir, found);
}

function explainYtDlpError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/Failed to start/.test(msg)) {
    return `yt-dlp is not installed or YT_DLP_BIN is wrong — run scripts/setup-media-tools.sh. (${msg})`;
  }
  const rules: Array<[RegExp, string]> = [
    [/Private video|private/i, 'This video is private — use a public or unlisted link, or upload the file instead.'],
    [/Sign in to confirm your age|age-restricted|age restricted/i, 'This video is age-restricted and needs a signed-in account — upload the file instead.'],
    [/Sign in to confirm you.?re not a bot/i, 'YouTube is asking for bot verification from this network — try again later or upload the file instead.'],
    [/not available in your country|geo.?restrict|blocked it in your country/i, 'This video is geo-blocked from this server\'s location — upload the file instead.'],
    [/Video unavailable|This video has been removed|does not exist|HTTP Error 404/i, 'The video is unavailable (removed, deleted or wrong link).'],
    [/Unsupported URL/i, 'This site/URL is not supported — paste a direct video link or upload the file.'],
    [/members-only|Join this channel/i, 'This is a members-only video — upload the file instead.'],
    [/timed out/i, 'Download timed out — the source may be too large or the connection too slow.'],
  ];
  for (const [re, friendly] of rules) if (re.test(msg)) return friendly;
  const errorLine = msg.split('\n').find((l) => l.includes('ERROR:'));
  return `Could not fetch the video: ${(errorLine ?? msg).replace(/^.*ERROR:\s*/, '').slice(0, 300)}`;
}

function formatDuration(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.round(sec % 60);
  return h ? `${h}h${String(m).padStart(2, '0')}m` : `${m}m${String(s).padStart(2, '0')}s`;
}
