import { Inject, Injectable } from '@nestjs/common';
import type {
  HighlightProvider,
  MediaStorage,
  ReelRenderer,
  SourceIngestor,
  SourceSectionFetcher,
  TranscriptionProvider,
} from '@youtube-automation/core';
import {
  resolveHighlightProvider,
  resolveReelRenderer,
  resolveSectionFetcher,
  resolveSourceIngestor,
  resolveTranscriptionProvider,
} from '@youtube-automation/providers';
import { MediaStorageResolver } from '../storage/mediaStorage.js';

/**
 * Seam between orchestration and concrete providers. Stage processors only
 * ever see this interface, so tests swap in fakes and the pipeline logic is
 * exercised without ffmpeg / whisper / LLMs.
 */
export interface ClipProviderRegistry {
  ingestor(): SourceIngestor;
  sectionFetcher(): SourceSectionFetcher;
  transcription(name: string): TranscriptionProvider;
  highlight(name: string): HighlightProvider;
  renderer(name: string): ReelRenderer;
  storage(name: string): MediaStorage;
}

export const CLIP_PROVIDERS = Symbol('CLIP_PROVIDERS');

@Injectable()
export class DefaultClipProviders implements ClipProviderRegistry {
  constructor(@Inject(MediaStorageResolver) private readonly storageResolver: MediaStorageResolver) {}

  ingestor(): SourceIngestor {
    return resolveSourceIngestor();
  }
  sectionFetcher(): SourceSectionFetcher {
    return resolveSectionFetcher();
  }
  transcription(name: string): TranscriptionProvider {
    return resolveTranscriptionProvider(name);
  }
  highlight(name: string): HighlightProvider {
    return resolveHighlightProvider(name);
  }
  renderer(name: string): ReelRenderer {
    return resolveReelRenderer(name);
  }
  storage(name: string): MediaStorage {
    return this.storageResolver.get(name);
  }
}
