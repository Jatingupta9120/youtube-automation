import type { VisualInput, VisualResult, VisualProvider } from '@youtube-automation/core';
import { loadEnv } from '@youtube-automation/core';

/**
 * Paid alternative — stub. AI video-gen vendors (Runway, Kling, Luma, Pika)
 * have materially different APIs, so this is intentionally a thin shell that
 * implements the shared VisualProvider interface without committing to one
 * vendor. Fill in `callVendorApi` once you've picked which trial credits to
 * spend (see M8 in the architecture plan) — nothing else in the pipeline
 * needs to change when you do.
 */
export class AiVideoGenVisualProvider implements VisualProvider {
  readonly name = 'ai-video-gen';

  async generateVisuals(input: VisualInput): Promise<VisualResult> {
    const env = loadEnv();
    if (!env.AI_VIDEO_GEN_API_KEY) {
      throw new Error('AI_VIDEO_GEN_API_KEY is required when VISUAL_PROVIDER=ai-video-gen');
    }
    return this.callVendorApi(input, env.AI_VIDEO_GEN_API_KEY);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  private async callVendorApi(input: VisualInput, apiKey: string): Promise<VisualResult> {
    throw new Error(
      'AiVideoGenVisualProvider.callVendorApi is not implemented yet — pick a vendor ' +
        '(Runway/Kling/Luma/Pika) and fill in its request/poll/download flow here.',
    );
  }
}
