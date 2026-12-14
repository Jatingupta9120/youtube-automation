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

const bool = (dflt: 'true' | 'false') =>
  z
    .enum(['true', 'false', '1', '0', ''])
    .default(dflt)
    .transform((v) => v === 'true' || v === '1');

const envSchema = z.object({
  PORT: z.coerce.number().default(4000),
  /** Production: serve the built dashboard (packages/dashboard/dist) from the API server. Empty = don't (dev uses Vite). */
  DASHBOARD_DIR: z.string().default(''),

  // --- Hosted (SaaS) mode ------------------------------------------------------
  /** local = single-user open-source tool (no login, no limits). saas = multi-user hosted service. */
  APP_MODE: z.enum(['local', 'saas']).default('local'),
  /** Public origin of the dashboard, e.g. https://app.example.com (OAuth redirects + links). */
  APP_URL: z.string().default('http://localhost:5173'),
  /** HMAC key for session cookies. Required in saas mode (min 32 chars). */
  SESSION_SECRET: z.string().default(''),
  GOOGLE_OAUTH_CLIENT_ID: z.string().default(''),
  GOOGLE_OAUTH_CLIENT_SECRET: z.string().default(''),
  /** Dev/testing only: allows POST /api/auth/dev-login {email} without Google. Never enable in production. */
  AUTH_DEV_LOGIN: bool('false'),
  /** Comma-separated emails that get the admin role (topic pipeline, all jobs). */
  ADMIN_EMAILS: z.string().default(''),
  /** Transcription for hosted jobs. groq = hosted open-source Whisper (cheap, fast). */
  SAAS_TRANSCRIPTION_PROVIDER: z.string().default('groq'),
  /** Highlight provider per plan: ollama | heuristic | anthropic | anthropic:<model-id>. */
  PLAN_FREE_HIGHLIGHT: z.string().default('anthropic:claude-haiku-5-5'),
  PLAN_PRO_HIGHLIGHT: z.string().default('anthropic:claude-sonnet-5-5'),
  GROQ_API_KEY: z.string().default(''),
  /** Stripe (saas billing). Leave empty to run without payments (everyone stays on Free). */
  STRIPE_SECRET_KEY: z.string().default(''),
  STRIPE_WEBHOOK_SECRET: z.string().default(''),
  /** Price id (price_...) of the recurring Pro subscription. */
  STRIPE_PRO_PRICE_ID: z.string().default(''),
  /** Shown on the pricing cards, e.g. "$12 / month". */
  PRO_PRICE_LABEL: z.string().default(''),
  // Razorpay (customers in India: UPI, cards, netbanking in INR). Any gateway left unset is simply not offered.
  RAZORPAY_KEY_ID: z.string().default(''),
  RAZORPAY_KEY_SECRET: z.string().default(''),
  RAZORPAY_WEBHOOK_SECRET: z.string().default(''),
  /** Price of one Pro pass in paise (₹799 = 79900). Razorpay's minimum is 100. */
  RAZORPAY_PRO_AMOUNT_PAISE: z.coerce.number().int().min(100).default(79900),
  /** Days of Pro one payment buys; paying again extends from the current end date. */
  RAZORPAY_PRO_DAYS: z.coerce.number().int().min(1).max(366).default(30),
  /** Shown on the billing page, e.g. "₹799 for 30 days". */
  RAZORPAY_PRO_PRICE_LABEL: z.string().default(''),
  GROQ_WHISPER_MODEL: z.string().default('whisper-large-v3-turbo'),

  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),
  QUEUE_BLOCK_TIMEOUT_SEC: z.coerce.number().default(60),

  CLOUDINARY_CLOUD_NAME: z.string().default(''),
  CLOUDINARY_API_KEY: z.string().default(''),
  CLOUDINARY_API_SECRET: z.string().default(''),

  SCRIPT_PROVIDER: z.enum(['ollama', 'anthropic']).default('ollama'),
  OLLAMA_HOST: z.string().default('http://localhost:11434'),
  OLLAMA_MODEL: z.string().default('qwen3.5:4b'),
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
  /** Privacy a reel/video gets when the reviewer doesn't pick one (and the dashboard's preselected choice). */
  YOUTUBE_DEFAULT_PRIVACY: z.enum(['private', 'unlisted', 'public']).default('private'),

  // --- Clip (reels) pipeline -------------------------------------------------
  /** Root for sources, transcripts, renders. Shared by server (uploads) and worker. */
  MEDIA_DIR: z.string().default(resolve(__dirname, '../../../../data/media')),
  /** Where rendered reels are persisted: local disk (served at /media) or Cloudinary. */
  STORAGE_DRIVER: z.enum(['local', 'cloudinary']).default('local'),
  MAX_UPLOAD_MB: z.coerce.number().default(4096),
  MAX_SOURCE_DURATION_SEC: z.coerce.number().default(3 * 3600),
  /** Parallel clip-stage slots in the worker (render is CPU-heavy; ~1 per 4 cores / 3GB RAM). */
  CLIP_WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(16).default(2),

  YT_DLP_BIN: z.string().default('yt-dlp'),
  /**
   * How video links are downloaded. smart: audio first (to transcribe and pick
   * moments), then only each reel's section of the video, ~70% less data.
   * full: the whole video up front.
   */
  // --- Legal pages (/privacy, /terms, /refunds) ------------------------------
  /** Who runs the service, as it should appear in the legal pages. */
  LEGAL_BUSINESS_NAME: z.string().default('Shorts Studio'),
  /** Contact address for support, privacy, refund and copyright requests. */
  SUPPORT_EMAIL: z.string().default(''),
  /** Country whose law governs the terms (e.g. India). */
  LEGAL_COUNTRY: z.string().default(''),

  URL_FETCH_MODE: z.enum(['smart', 'full']).default('smart'),
  /** Max upload chunk the server accepts (bytes). Under Cloudflare's 100 MB request cap. */
  UPLOAD_CHUNK_BYTES: z.coerce.number().int().min(1024 * 1024).max(90 * 1024 * 1024).default(16 * 1024 * 1024),
  /** `uv` runs the Python ML sidecars (ml/*.py) in an isolated, pinned env. */
  UV_BIN: z.string().default('uv'),
  ML_PYTHON_VERSION: z.string().default('3.12'),

  TRANSCRIPTION_PROVIDER: z.enum(['faster-whisper', 'openai', 'groq']).default('faster-whisper'),
  /** faster-whisper model. large-v3-turbo: near large-v3 accuracy, 99 languages, ~2.5x realtime on 16 CPU cores. */
  WHISPER_MODEL: z.string().default('large-v3-turbo'),
  WHISPER_COMPUTE_TYPE: z.string().default('int8'),
  OPENAI_API_KEY: z.string().default(''),

  HIGHLIGHT_PROVIDER: z.enum(['ollama', 'anthropic', 'heuristic']).default('ollama'),
  ANTHROPIC_MODEL: z.string().default('claude-opus-5-5'),

  /** Subject tracker for 9:16 reframing. */
  REFRAME_TRACKER: z.enum(['opencv-yunet', 'center']).default('opencv-yunet'),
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
  const env = parsed.data;
  if (env.APP_MODE === 'saas' && env.SESSION_SECRET.length < 32) {
    throw new Error('Invalid environment configuration:\n  - SESSION_SECRET: must be at least 32 characters when APP_MODE=saas');
  }
  cachedEnv = env;
  return cachedEnv;
}
