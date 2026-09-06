export interface ScriptGenerationInput {
  topic: string;
  targetLengthSec?: number;
  style?: string;
}

export interface ScriptGenerationResult {
  text: string;
  wordCount: number;
  estimatedDurationSec: number;
}

export interface ScriptProvider {
  readonly name: string;
  generateScript(input: ScriptGenerationInput): Promise<ScriptGenerationResult>;
}
