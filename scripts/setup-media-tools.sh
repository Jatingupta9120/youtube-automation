#!/usr/bin/env bash
# Idempotent setup for the clip (reels) pipeline's media tools:
#   - checks ffmpeg / ffprobe / uv are on PATH
#   - installs or upgrades yt-dlp as an isolated uv tool
#   - pre-warms the faster-whisper Python env and downloads the Whisper model
#
# Safe to re-run any time (also the way to upgrade yt-dlp when YouTube breaks it).
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ -f "$REPO_ROOT/.env" ]]; then
  # Only the vars this script needs; avoids sourcing the whole file.
  for var in UV_BIN ML_PYTHON_VERSION WHISPER_MODEL WHISPER_COMPUTE_TYPE YT_DLP_BIN; do
    line="$(grep -E "^${var}=" "$REPO_ROOT/.env" | tail -1 || true)"
    [[ -n "$line" && -z "${!var:-}" ]] && export "$var=${line#*=}"
  done
fi
UV_BIN="${UV_BIN:-uv}"
ML_PYTHON_VERSION="${ML_PYTHON_VERSION:-3.12}"
WHISPER_MODEL="${WHISPER_MODEL:-small}"
WHISPER_COMPUTE_TYPE="${WHISPER_COMPUTE_TYPE:-int8}"

ok()   { printf '  \033[32m✓\033[0m %s\n' "$*"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$*" >&2; exit 1; }

echo "Checking required binaries..."
for bin in ffmpeg ffprobe; do
  command -v "$bin" >/dev/null 2>&1 || fail "$bin not found on PATH — install ffmpeg (e.g. sudo apt install ffmpeg)"
  ok "$bin: $(command -v "$bin")"
done
command -v "$UV_BIN" >/dev/null 2>&1 \
  || fail "uv not found — install with: curl -LsSf https://astral.sh/uv/install.sh | sh"
ok "uv: $(command -v "$UV_BIN") ($("$UV_BIN" --version))"

echo "Installing/upgrading yt-dlp (uv tool)..."
if "$UV_BIN" tool list 2>/dev/null | grep -q '^yt-dlp '; then
  "$UV_BIN" tool upgrade yt-dlp >/dev/null
else
  "$UV_BIN" tool install yt-dlp >/dev/null
fi
YTDLP_PATH="$(command -v yt-dlp || echo "$HOME/.local/bin/yt-dlp")"
[[ -x "$YTDLP_PATH" ]] || fail "yt-dlp install did not produce a binary — check 'uv tool dir --bin' is on PATH"
ok "yt-dlp: $YTDLP_PATH ($("$YTDLP_PATH" --version))"

echo "Pre-warming faster-whisper env + downloading model '$WHISPER_MODEL' (first run can take a few minutes)..."
"$UV_BIN" run --quiet --python "$ML_PYTHON_VERSION" --script "$REPO_ROOT/ml/transcribe.py" \
  --warmup --model "$WHISPER_MODEL" --compute-type "$WHISPER_COMPUTE_TYPE" 2>&1 \
  | grep -E '"stage"' || true
ok "faster-whisper ready (model: $WHISPER_MODEL, compute: $WHISPER_COMPUTE_TYPE)"

echo "Done."
