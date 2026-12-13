# YouTube Automation Pipeline

Topic → AI script → TTS voiceover → visuals (FFmpeg Ken Burns by default) → **manual review** → YouTube upload.

Full architecture decisions are in the plan this was built from: `~/.claude/plans/breezy-finding-duckling.md`.

## Design in one paragraph

Every video is one `VideoJob` document in MongoDB that moves through a state machine (`queued` → `script_generating` → `script_done` → `tts_generating` → ... → `ready_for_review` → `approved` → `uploading` → `uploaded`, or `failed`/`rejected`). The Express-replacement **NestJS server** only ever creates jobs and handles the review-gate endpoints; a separate **NestJS worker** process consumes a single Redis list (`queue:pipeline`) and does all the actual generation work, pushing the next stage onto the queue itself when one finishes. The pipeline **stalls** after visuals are generated — nothing uploads to YouTube until a human calls the approve endpoint from the dashboard.

Every generation stage (script, TTS, visuals) is a small adapter interface with a **free/local default** implementation and a **paid API** alternative, swapped purely via `.env` — see `packages/core/src/adapters/` and `packages/providers/src/`.

## Prerequisites (local machine)

- Node.js 20+
- [Ollama](https://ollama.com) running locally with a model pulled: `ollama pull llama3.1`
- [Piper](https://github.com/rhasspy/piper) binary + a downloaded `.onnx` voice model, for local TTS
- `ffmpeg` on PATH (visual assembly + captions)
- Free accounts: [MongoDB Atlas](https://www.mongodb.com/cloud/atlas/register) (M0 cluster), [Upstash](https://upstash.com) (Redis), [Cloudinary](https://cloudinary.com), [Pexels API](https://www.pexels.com/api/) key

## Setup

```bash
npm install
npm run build      # worker/server import the packages' compiled dist/ — re-run after pulling changes
cp .env.example .env
# fill in MONGODB_URI, REDIS_URL, CLOUDINARY_*, PEXELS_API_KEY at minimum
```

## Running (M0–M6: everything except the real YouTube upload)

```bash
npm run dev:server     # NestJS API on :4000
npm run dev:worker     # consumes the pipeline queue
npm run dev:dashboard  # React dashboard on :5173
```

Open http://localhost:5173, create a job with a topic, and watch it move through the pipeline. It will stop at **ready for review** — open the job, fill in the YouTube title, and click Approve.

## Enabling the real YouTube upload (M7)

1. In [Google Cloud Console](https://console.cloud.google.com), enable the **YouTube Data API v3** and create an OAuth 2.0 Client ID of type **Desktop app**.
2. Put the client ID/secret in `.env` (`YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`).
3. Run the one-time auth flow:
   ```bash
   npm run youtube:auth
   ```
   Follow the printed URL, approve access, and paste the resulting `YOUTUBE_REFRESH_TOKEN` into `.env`.
4. Approving a job in the dashboard now triggers a real (default: private) upload.

## Swapping in paid providers (M8)

Change one env var — no code changes anywhere else:

```bash
SCRIPT_PROVIDER=anthropic   # needs ANTHROPIC_API_KEY
TTS_PROVIDER=elevenlabs     # needs ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID
VISUAL_PROVIDER=ai-video-gen  # stubbed — see packages/providers/src/visual/ai-video-gen.ts
```

## Reels clipper (long video → N vertical Shorts)

Paste a URL (YouTube or any site yt-dlp supports, or a direct .mp4 link) **or upload a file** on the dashboard home page. The worker turns it into N (default 10) 9:16 reels with face-tracked reframing, punch-in zooms and word-synced captions, and holds each one for review before uploading it as a YouTube Short.

```
ingest ─► transcribe ─► select ─► render ×N (parallel, per-clip retries) ─► review ─► upload (per clip)
yt-dlp     faster-whisper  LLM picks     face tracking + zoom + ASS captions      human     YouTube Data API
/ upload   (word timings)  best moments  ffmpeg 1080×1920, -14 LUFS              gate      title gets #Shorts
```

- Own Redis list `queue:clips` with a backpressured dispatcher (`CLIP_WORKER_CONCURRENCY` slots), so long clip jobs never starve the topic pipeline.
- One clip failing never fails the job: each clip has its own status, retries and Re-render button.
- Crash-safe: jobs heartbeat through `progress.updatedAt`, and a reconciliation sweep re-queues anything a dead worker abandoned.
- Every stage is a swappable adapter (`packages/core/src/adapters/clipProviders.ts`), chosen in `.env`:

| Stage | Free / local (default) | Paid option |
|---|---|---|
| Transcription | `TRANSCRIPTION_PROVIDER=faster-whisper` | `openai` (whisper-1) |
| Moment picking | `HIGHLIGHT_PROVIDER=ollama` (or `heuristic`, no LLM) | `anthropic` (`ANTHROPIC_MODEL`) |
| Reframing | `REFRAME_TRACKER=opencv-yunet` | — |

Default open-source models, benchmarked on a 16-core / 8GB-RAM / no-GPU machine:

| Step | Model | Why this one |
|---|---|---|
| Transcription | Whisper **large-v3-turbo** (faster-whisper, int8) | Near large-v3 accuracy, 99 languages incl. Hindi, ~2.5× realtime on CPU; only ~15% slower than `small`, which dropped whole phrases in testing. large-v3 doesn't fit in 8GB alongside the rest. |
| Moment picking | **Qwen3.5 4B** (Ollama, thinking off) | Clearly better titles and hooks than Llama 3.2 3B. Gemma 4 E4B (5.5GB+) doesn't fit in 8GB RAM next to Whisper and the renderer. |
| Face detection | OpenCV **YuNet** | 230KB, fast on CPU, robust to profile faces. |
| Storage | `STORAGE_DRIVER=local` (served at `/media`) | `cloudinary` |

One-time setup (installs yt-dlp and warms up the Python ML env and the Whisper model through `uv`):

```bash
./scripts/setup-media-tools.sh
```

Then run the same three processes as above (`dev:server`, `dev:worker`, `dev:dashboard`) and open http://localhost:5173.

Only clip videos you own or have the rights to reuse.

## Repo layout

```
packages/core       shared types, adapter interfaces, Mongo model, Redis queue client
packages/providers   concrete adapters: ollama/anthropic, piper/elevenlabs, ffmpeg-kenburns/ai-video-gen
packages/server      NestJS API — POST /api/jobs, GET /api/jobs, approve/reject
packages/worker      NestJS standalone app — the actual pipeline consumer
packages/dashboard   React (Vite) — job list, job detail, review gate UI
scripts/             one-time YouTube OAuth setup
```

## Known gaps to close before this is production-grade

- Caption timing in `ffmpeg-kenburns.ts` splits the script evenly across the total duration rather than aligning to actual spoken word timing — fine for validation, will look slightly off.
- `ai-video-gen.ts` is an unfilled stub — pick a vendor (Runway/Kling/Luma/Pika) once you're ready to spend trial credits.
- No auth on the dashboard/API — fine for a single-user local trial, not for anything exposed beyond localhost.
