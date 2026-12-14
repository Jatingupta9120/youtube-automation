#!/usr/bin/env bash
# Start local mode on Ubuntu/WSL: Docker, Ollama, MongoDB + Redis, then the app.
#   bash ~/youtube-automation/scripts/start-local.sh
# Opens http://localhost:5173 in the Windows browser once the dashboard answers. Ctrl+C stops the app.
# Safe to run any time: services already running are left as they are.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"

# Docker: Docker Desktop (WSL integration) or the engine installed in Ubuntu.
if ! docker info >/dev/null 2>&1 && ! sudo docker info >/dev/null 2>&1; then
  sudo systemctl start docker 2>/dev/null || sudo service docker start >/dev/null
  for _ in $(seq 1 20); do sudo docker info >/dev/null 2>&1 && break; sleep 1; done
fi

# Ollama picks the best moments (optional: HIGHLIGHT_PROVIDER=heuristic in .env skips it).
if command -v ollama >/dev/null && ! pgrep -x ollama >/dev/null; then
  nohup ollama serve >/dev/null 2>&1 &
fi

# Docker group membership needs a new login; sg applies it now.
run() { if docker info >/dev/null 2>&1; then bash -c "$1"; else sg docker -c "$1"; fi; }
run "docker compose up -d --wait"

# Open the dashboard in the Windows browser when it's up.
(
  for _ in $(seq 1 120); do
    curl -fs -o /dev/null http://localhost:5173 && break
    sleep 2
  done
  if command -v explorer.exe >/dev/null; then explorer.exe http://localhost:5173 >/dev/null 2>&1 || true
  else echo "Open http://localhost:5173"; fi
) &

echo "Starting the app (Ctrl+C to stop)..."
exec npm start
