#!/usr/bin/env bash
# Run the hosted (saas) app on this machine, published through a Cloudflare Tunnel.
#   bash deploy/tunnel.sh up       build + start (re-run after pulling changes)
#   bash deploy/tunnel.sh down     stop
#   bash deploy/tunnel.sh logs     follow server/worker/tunnel logs
#   bash deploy/tunnel.sh ps       status
# Settings: .env.tunnel (app) and deploy/cloudflared/{config.yml,*.json} (tunnel).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.tunnel ] || { echo "Missing .env.tunnel"; exit 1; }
[ -f deploy/cloudflared/config.yml ] || { echo "Missing deploy/cloudflared/config.yml"; exit 1; }
export APP_ENV_FILE=.env.tunnel HOST_UID="$(id -u)" HOST_GID="$(id -g)"
export DOMAIN="$(grep -E '^DOMAIN=' .env.tunnel | cut -d= -f2-)"
dc() { docker compose -p shorts-tunnel -f docker-compose.prod.yml -f docker-compose.tunnel.yml "$@"; }
case "${1:-up}" in
  up)   dc up -d --build && dc ps ;;
  down) dc down ;;
  logs) dc logs -f --tail=100 server worker cloudflared ;;
  ps)   dc ps ;;
  *)    echo "usage: $0 up|down|logs|ps"; exit 1 ;;
esac
