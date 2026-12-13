#!/usr/bin/env bash
# One-command setup: checks tools, creates .env, installs deps, builds,
# starts MongoDB + Redis (Docker) and prepares the AI models.
# Safe to re-run.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
warn() { printf '  \033[33m!\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

echo "1/5 Checking required tools..."
command -v node >/dev/null || fail "Node.js not found — install Node 20+ from https://nodejs.org"
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
(( NODE_MAJOR >= 20 )) || fail "Node $NODE_MAJOR found, need 20+"
ok "node $(node --version)"
command -v docker >/dev/null || fail "Docker not found — install Docker Desktop (or docker engine) from https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || fail "Docker is installed but not running — start Docker and re-run"
ok "docker"
command -v ffmpeg >/dev/null || fail "ffmpeg not found — install it (Ubuntu: sudo apt install ffmpeg, macOS: brew install ffmpeg)"
ok "ffmpeg"
command -v uv >/dev/null || fail "uv not found — install with: curl -LsSf https://astral.sh/uv/install.sh | sh  (then open a new terminal)"
ok "uv"
if command -v ollama >/dev/null; then ok "ollama"; else warn "ollama not found — install from https://ollama.com for AI moment picking (or set HIGHLIGHT_PROVIDER=heuristic in .env)"; fi

echo "2/5 Creating .env..."
if [[ -f .env ]]; then ok ".env already exists — leaving it alone"; else cp .env.example .env; ok "created .env from .env.example (defaults work for local use)"; fi

echo "3/5 Installing dependencies and building..."
npm install --no-audit --no-fund
npm run build
ok "built"

echo "4/5 Starting MongoDB + Redis..."
docker compose up -d
ok "database and queue running"

echo "5/5 Preparing media tools and AI models (first run downloads ~5 GB)..."
bash scripts/setup-media-tools.sh

echo
echo "All set. Start the app with:  npm start"
echo "Then open http://localhost:5173"
