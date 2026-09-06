import { config as loadDotenv } from 'dotenv';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';

// npm workspace scripts run with cwd set to the package directory (e.g.
// packages/server), not the repo root, so a plain `dotenv.config()` would
// look in the wrong place. Resolve the repo-root .env explicitly, relative
// to this file's own location, regardless of which package/cwd invoked it.
const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRootEnvPath = resolve(__dirname, '../../../../.env');
loadDotenv({ path: repoRootEnvPath });

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  QUEUE_BLOCK_TIMEOUT_SEC: z.coerce.number().default(60),

  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),

  SCRIPT_PROVIDER: z.enum(['ollama', 'anthropic']).default('ollama'),
  OLLAMA_HOST: z.string().default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().default('llama3.1'),
  ANTHROPIC_API_KEY: z.string().default(''),

  TTS_PROVIDER: z.enum(['piper', 'elevenlabs']).default('piper'),
  PIPER_BINARY_PATH: z.string().default('/usr/local/bin/piper'),
  PIPER_VOICE_MODEL_PATH: z.string().default(''),
  ELEVENLABS_API_KEY: z.string().default(''),
  ELEVENLABS_VOICE_ID: z.string().default(''),

  VISUAL_PROVIDER: z.enum(['ffmpeg-kenburns', 'ai-video-gen']).default('ffmpeg-kenburns'),
  PEXELS_API_KEY: z.string().default(''),
  AI_VIDEO_GEN_API_KEY: z.string().default(''),

  YOUTUBE_CLIENT_ID: z.string().default(''),
  YOUTUBE_CLIENT_SECRET: z.string().default(''),
  YOUTUBE_REDIRECT_URI: z.string().default('http://localhost:4000/oauth2callback'),
  YOUTUBE_REFRESH_TOKEN: z.string().default(''),
});

export type Env = z.infer<typeof envSchema>;

let cachedEnv: Env | undefined;

/**
 * Validates process.env once and caches the result. Throws with a readable
 * message on first access if required vars are missing — fail fast at boot,
 * not mid-pipeline.
 */
export function loadEnv(): Env {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}
