#!/usr/bin/env bash
# Move the live site from this machine to the Oracle server, then serve it from there.
# Run ON the laptop, from the repo:  bash deploy/oracle/migrate.sh ubuntu@<ip> ~/.ssh/oracle.key
#
# Order matters: the laptop's tunnel stops BEFORE the server's starts, so the two
# never serve the site at once (that would split users across two databases).
# Downtime: a few minutes. To roll back: bash deploy/tunnel.sh up (on the laptop).
set -euo pipefail
cd "$(dirname "$0")/../.."
TARGET=${1:?usage: migrate.sh user@host [ssh-key]}
KEY=${2:-}
SSH=(ssh -o StrictHostKeyChecking=accept-new ${KEY:+-i "$KEY"} "$TARGET")
SCP=(scp -o StrictHostKeyChecking=accept-new ${KEY:+-i "$KEY"})
DIR=/opt/shorts
remote() { "${SSH[@]}" "cd $DIR && $*"; }

echo "== 1/6 Checking the server"
remote 'test -d .git && docker info >/dev/null' || { echo "Run deploy/oracle/setup.sh on the server first (then log out and back in)."; exit 1; }
echo "   server is $("${SSH[@]}" uname -m)"

echo "== 2/6 Copying settings and tunnel credentials (never through git)"
remote 'git pull -q && mkdir -p deploy/cloudflared && chmod 700 deploy/cloudflared'
"${SCP[@]}" .env.tunnel "$TARGET:$DIR/.env.tunnel"
"${SCP[@]}" deploy/cloudflared/* "$TARGET:$DIR/deploy/cloudflared/"
# 4 ARM cores: two reels render at once.
remote "chmod 600 .env.tunnel deploy/cloudflared/* && sed -i 's/^CLIP_WORKER_CONCURRENCY=.*/CLIP_WORKER_CONCURRENCY=2/' .env.tunnel"

echo "== 3/6 Building the ARM image on the server (first time ~10-15 min; the site stays up meanwhile)"
remote 'bash deploy/tunnel.sh build'

echo "== 4/6 Stopping the laptop site (downtime starts)"
bash deploy/tunnel.sh down >/dev/null 2>&1 || true
docker compose -p shorts-tunnel -f docker-compose.prod.yml -f docker-compose.tunnel.yml up -d --wait mongo >/dev/null

echo "== 5/6 Copying the database and media"
bash deploy/tunnel.sh dump | remote 'bash deploy/tunnel.sh restore'
bash deploy/tunnel.sh media-export | gzip -1 | remote 'gunzip | bash deploy/tunnel.sh media-import'
bash deploy/tunnel.sh down >/dev/null 2>&1 || true

echo "== 6/6 Starting the site on the server"
remote 'bash deploy/tunnel.sh up'
for i in $(seq 1 30); do
  code=$(curl -s -o /dev/null -m 10 -w '%{http_code}' "https://$(grep -E '^DOMAIN=' .env.tunnel | cut -d= -f2-)/api/config" || true)
  [ "$code" = 200 ] && break; sleep 5
done
echo "Site answers: HTTP $code"
echo "Done. The laptop is no longer serving; keep its data until you've checked the site for a few days."
