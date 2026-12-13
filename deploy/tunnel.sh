#!/usr/bin/env bash
# Run the hosted (saas) app on this machine, published through a Cloudflare Tunnel.
#   bash deploy/tunnel.sh up              build + start (re-run after pulling changes)
#   bash deploy/tunnel.sh build           build the image only
#   bash deploy/tunnel.sh down            stop
#   bash deploy/tunnel.sh logs            follow server/worker/tunnel logs
#   bash deploy/tunnel.sh ps              status
#   bash deploy/tunnel.sh backup          MongoDB dump → deploy/backups/ (keeps 14)
#   bash deploy/tunnel.sh dump            MongoDB dump to stdout (for piping to another machine)
#   bash deploy/tunnel.sh restore         MongoDB restore from stdin (replaces existing data)
#   bash deploy/tunnel.sh media-export    tar of all media to stdout
#   bash deploy/tunnel.sh media-import    tar of media from stdin
# Settings: .env.tunnel (app) and deploy/cloudflared/{config.yml,*.json} (tunnel).
set -euo pipefail
cd "$(dirname "$0")/.."
[ -f .env.tunnel ] || { echo "Missing .env.tunnel" >&2; exit 1; }
export APP_ENV_FILE=.env.tunnel HOST_UID="$(id -u)" HOST_GID="$(id -g)"
export DOMAIN="$(grep -E '^DOMAIN=' .env.tunnel | cut -d= -f2-)"
DB=youtube_automation
dc() { docker compose -p shorts-tunnel -f docker-compose.prod.yml -f docker-compose.tunnel.yml "$@"; }
need_tunnel() { [ -f deploy/cloudflared/config.yml ] || { echo "Missing deploy/cloudflared/config.yml" >&2; exit 1; }; }
mongo_up() { dc up -d --wait mongo >&2; }

case "${1:-up}" in
  # server and worker share one image: build it once (parallel builds race on the tag), then start without rebuilding.
  up)    need_tunnel; dc build server && dc up -d --no-build && dc ps ;;
  build) dc build server ;;
  down)  dc down ;;
  logs)  dc logs -f --tail=100 server worker cloudflared ;;
  ps)    dc ps ;;
  backup)
    mkdir -p deploy/backups
    file="deploy/backups/mongo-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
    mongo_up
    dc exec -T mongo mongodump --archive --gzip --db "$DB" > "$file"
    ls -1t deploy/backups/mongo-*.archive.gz | tail -n +15 | xargs -r rm --
    echo "$(date -u +%FT%TZ) backup ok: $file ($(du -h "$file" | cut -f1))" ;;
  dump)    mongo_up; dc exec -T mongo mongodump --archive --gzip --db "$DB" ;;
  restore) mongo_up; dc exec -T mongo mongorestore --archive --gzip --drop --nsInclude "$DB.*" ;;
  media-export) dc run --rm --no-deps -T --entrypoint tar worker -C /data/media -cf - . ;;
  media-import) dc run --rm --no-deps -T --entrypoint tar worker -C /data/media -xf - ;;
  *) sed -n '2,13p' "$0" >&2; exit 1 ;;
esac
