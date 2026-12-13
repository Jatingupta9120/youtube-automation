import type { SourceIngestor, SourceSectionFetcher } from '@youtube-automation/core';
import { YtDlpIngestor } from './ytdlp.js';

export { YtDlpIngestor } from './ytdlp.js';
export { probeMedia } from './probe.js';

/** yt-dlp for URLs (YouTube + ~1800 sites + direct media links), ffprobe for uploads. */
export function resolveSourceIngestor(): SourceIngestor {
  return new YtDlpIngestor();
}

/** Section downloads use the same yt-dlp setup as full downloads. */
export function resolveSectionFetcher(): SourceSectionFetcher {
  return new YtDlpIngestor();
}
