export interface VisualInput {
  script: string;
  audioUrl: string;
  audioDurationSec: number;
  captionsEnabled: boolean;
}

export interface VisualResult {
  videoBuffer: Buffer;
  format: 'mp4';
  durationSec: number;
  thumbnailBuffer?: Buffer;
}

export interface VisualProvider {
  readonly name: string;
  generateVisuals(input: VisualInput): Promise<VisualResult>;
}
