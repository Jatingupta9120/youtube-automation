# YouTube Automation

Turn one long video into **10 vertical Shorts/Reels**, automatically: it finds the best moments, crops to 9:16 following the speaker's face, adds punch-in zooms and word-by-word captions, and lets you review each one before it's uploaded to YouTube.

It also has a second mode, **topic → finished video** (AI script → voiceover → visuals).

Everything runs **on your own computer with free, open-source AI models**. No paid API keys are needed.

> Only clip videos you own or have the rights to reuse.

## Quick start

**You need:** Linux, macOS or Windows (WSL2) · 16 GB RAM recommended (8 GB minimum) · ~10 GB free disk.

Install these first:

| Tool | Install |
|---|---|
| Node.js 20+ | https://nodejs.org |
| Docker | https://docs.docker.com/get-docker/ (keep it running) |
| ffmpeg | Ubuntu: `sudo apt install ffmpeg` · macOS: `brew install ffmpeg` |
| uv (Python runner) | `curl -LsSf https://astral.sh/uv/install.sh \| sh` |
| Ollama (local AI) | https://ollama.com |

Then:

```bash
git clone https://github.com/Jatingupta9120/youtube-automation.git
cd youtube-automation
npm run setup     # one time: installs everything, starts the database, downloads AI models (~5 GB)
npm start         # starts the app
```

Open **http://localhost:5173**, paste a YouTube link (or upload a video file), choose how many reels, and wait. Each reel stops at **review** so you can approve or re-render it.

**How long does it take?** On a normal laptop CPU, a 1-hour video into 10 reels takes roughly 30–90 minutes. Shorter videos are much faster.

### Optional settings (`.env`)

The defaults work without changes. Edit `.env` only if you want to:

- **Upload to YouTube automatically:** see [Enabling the real YouTube upload](#enabling-the-real-youtube-upload-m7). Without it you can still download the finished reels and post them yourself.
- **Go faster with paid APIs:** `TRANSCRIPTION_PROVIDER=openai` + `OPENAI_API_KEY`, and/or `HIGHLIGHT_PROVIDER=anthropic` + `ANTHROPIC_API_KEY`.
- **Run on a weaker machine:** `WHISPER_MODEL=small` and `HIGHLIGHT_PROVIDER=heuristic` (no LLM).

Stop the database with `npm run db:down`.

### Troubleshooting

- **YouTube links fail with "Sign in to confirm you're not a bot":** re-run `bash scripts/setup-media-tools.sh` to update yt-dlp, or upload the file instead.
- **"ollama not found" or highlight errors:** make sure Ollama is running (`ollama serve`), or set `HIGHLIGHT_PROVIDER=heuristic`.
- **Port already in use:** something else uses 4000, 5173, 27018 or 6380. Stop it, or change `PORT` / the ports in `docker-compose.yml` and `.env`.

---

## Hosted mode (run it as a website for other people)

Everything above is **local mode** (`APP_MODE=local`, the default): one user, no login, no limits, free local models. Set `APP_MODE=saas` to run the same app as a public service:

- **Google sign-in.** Every job, reel and media file belongs to the user who created it; nobody else can see it.
- **Plans with monthly quotas.** Free: 60 min of video/month, videos up to 30 min, 5 reels, 1 job at a time. Pro: 600 min, 180 min, 20 reels, 3 at a time. Minutes are charged once the video is downloaded and its real length is known; a retried job is never charged twice.
- **Cheap hosted AI per plan.** Transcription through Groq (open-source Whisper large-v3-turbo); moment picking with Claude Haiku 5.5 (Free) / Sonnet 5.5 (Pro). Point `PLAN_*_HIGHLIGHT` at `ollama` to stay fully open-source.
- **Admins** (`ADMIN_EMAILS`) see every job and the topic → video pipeline, which is hidden from normal users.

Required in `.env`: `APP_MODE=saas`, `APP_URL`, `SESSION_SECRET`, `GOOGLE_OAUTH_CLIENT_ID/SECRET` (OAuth client of type *Web application*, redirect URI `$APP_URL/api/auth/google/callback`), `GROQ_API_KEY`, `ANTHROPIC_API_KEY`.

- **Stripe subscriptions** for Pro: Checkout, self-service portal, and a signed, idempotent webhook that mirrors the subscription onto the user's plan.
- **Production deploy**: `Dockerfile`, `docker-compose.prod.yml` and Caddy for automatic HTTPS. Step-by-step guide in [deploy/README.md](deploy/README.md).

Not built yet: per-user "Connect YouTube" (users download reels for now; only admins can publish), 720p + watermark for Free, cloud storage with auto-delete, serverless GPU rendering.

## Design in one paragraph

Every video is one `VideoJob` document in MongoDB that moves through a state machine (`queued` → `script_generating` → `script_done` → `tts_generating` → ... → `ready_for_review` → `approved` → `uploading` → `uploaded`, or `failed`/`rejected`). The Express-replacement **NestJS server** only ever creates jobs and handles the review-gate endpoints; a separate **NestJS worker** process consumes a single Redis list (`queue:pipeline`) and does all the actual generation work, pushing the next stage onto the queue itself when one finishes. The pipeline **stalls** after visuals are generated — nothing uploads to YouTube until a human calls the approve endpoint from the dashboard.

Every generation stage (script, TTS, visuals) is a small adapter interface with a **free/local default** implementation and a **paid API** alternative, swapped purely via `.env` — see `packages/core/src/adapters/` and `packages/providers/src/`.

## Topic → video mode: extra requirements

The reels clipper needs nothing beyond the quick start. The topic → video mode additionally needs:

- [Piper](https://github.com/rhasspy/piper) binary + a downloaded `.onnx` voice model (`PIPER_BINARY_PATH`, `PIPER_VOICE_MODEL_PATH`), for local TTS
- A free [Pexels API](https://www.pexels.com/api/) key (`PEXELS_API_KEY`) for stock footage
- A free [Cloudinary](https://cloudinary.com) account (`CLOUDINARY_*`) for asset storage

`npm start` runs the server (:4000), worker and dashboard (:5173) together; `npm run dev:server` / `dev:worker` / `dev:dashboard` run them separately. Re-run `npm run build` after pulling changes. Create a job with a topic; it stops at **ready for review** until you fill in the YouTube title and click Approve.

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

(`npm run setup` already runs this.) Then `npm start` and open http://localhost:5173.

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
- Local mode has no auth — keep it on localhost. Use `APP_MODE=saas` for anything exposed to other people.
- Hosted mode: the worker downloads user-supplied URLs with yt-dlp. The server blocks obvious private hosts, but run the worker on a network that can't reach internal services (DNS rebinding isn't covered).

## License

MIT, see [LICENSE](LICENSE). Bundled fonts are SIL OFL 1.1 and the YuNet model is MIT (see `assets/README.md`).
