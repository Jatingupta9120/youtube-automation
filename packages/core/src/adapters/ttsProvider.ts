export interface TTSInput {
  text: string;
  voice?: string;
}

export interface TTSResult {
  audioBuffer: Buffer;
  format: 'mp3' | 'wav';
  durationSec: number;
}

export interface TTSProvider {
  readonly name: string;
  synthesize(input: TTSInput): Promise<TTSResult>;
}
