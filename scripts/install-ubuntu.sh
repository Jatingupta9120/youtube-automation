#!/usr/bin/env bash
# One-step install of the app on a fresh Ubuntu (Windows: inside WSL2 Ubuntu, NOT Git Bash).
#   bash <(curl -fsSL https://raw.githubusercontent.com/Jatingupta9120/youtube-automation/feature/saas/scripts/install-ubuntu.sh)
# Installs Docker, Node 22, uv, static ffmpeg 7.0.2, Ollama; clones the app to ~/youtube-automation,
# sets it up (~5 GB of downloads the first time) and starts it on http://localhost:5173.
# Safe to re-run: every step is skipped when already done, so after a failure just run it again.
set -euo pipefail

REPO=https://github.com/Jatingupta9120/youtube-automation.git
BRANCH=feature/saas
DIR=${DIR:-$HOME/youtube-automation}
FFMPEG_VERSION=7.0.2 # must match the Dockerfile: Debian/Ubuntu ffmpeg packages fail face-tracked renders

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
have() { command -v "$1" >/dev/null 2>&1; }

if [ "$(uname -s)" != Linux ] || ! have apt-get; then
  echo "Run this inside Ubuntu, not Git Bash/PowerShell."
  echo "Windows: open PowerShell as Administrator, run 'wsl --install -d Ubuntu', restart, open 'Ubuntu' from Start." >&2
  exit 1
fi
export PATH="$HOME/.local/bin:$PATH"
mkdir -p "$HOME/.local/bin"

step "1/7 Basic tools"
sudo apt-get update -qq
sudo apt-get install -y -qq git curl xz-utils zstd ca-certificates procps >/dev/null

step "2/7 Docker"
# A `docker` command may already exist without a working engine here (e.g. Docker Desktop's
# Windows CLI reached through WSL interop). Install the engine unless docker already answers.
if ! sudo docker info >/dev/null 2>&1; then
  if ! have dockerd; then curl -fsSL https://get.docker.com | sudo sh; fi
  sudo systemctl start docker 2>/dev/null || sudo service docker start
fi
getent group docker >/dev/null || sudo groupadd docker
id -nG "$USER" | grep -qw docker || sudo usermod -aG docker "$USER"
sudo docker info >/dev/null 2>&1 || { echo "Docker isn't running. If Docker Desktop is installed, open it once (or quit it) and re-run." >&2; exit 1; }

step "3/7 Node.js 22"
if ! have node || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs >/dev/null
fi
node --version

step "4/7 uv (Python tools)"
have uv || curl -LsSf https://astral.sh/uv/install.sh | sh
uv --version

step "5/7 ffmpeg $FFMPEG_VERSION (static build)"
if ! "$HOME/.local/bin/ffmpeg" -version 2>/dev/null | head -1 | grep -q "version ${FFMPEG_VERSION}-static"; then
  arch=$(dpkg --print-architecture) # amd64 | arm64
  curl -fsSL "https://johnvansickle.com/ffmpeg/releases/ffmpeg-release-${arch}-static.tar.xz" \
    | tar -xJ --strip-components=1 -C "$HOME/.local/bin" --wildcards '*/ffmpeg' '*/ffprobe'
fi
"$HOME/.local/bin/ffmpeg" -version | head -1

step "6/7 Ollama (local AI for picking moments)"
have ollama || curl -fsSL https://ollama.com/install.sh | sh
pgrep -x ollama >/dev/null || (nohup ollama serve >/dev/null 2>&1 &)

step "7/7 App"
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull -q --ff-only; else git clone -q -b "$BRANCH" "$REPO" "$DIR"; fi
cd "$DIR"
# Docker group membership only applies to new logins: run docker steps through `sg docker`.
sg docker -c "npm run setup"

echo
echo "Installed in $DIR. Starting the app: open http://localhost:5173 in your browser (Ctrl+C stops it)."
echo "Next time: bash ~/youtube-automation/scripts/start-local.sh"
echo "Connect your own YouTube channel: see docs/YOUTUBE.md (bash scripts/youtube-connect.sh local <client_secret.json>)"
exec bash scripts/start-local.sh
