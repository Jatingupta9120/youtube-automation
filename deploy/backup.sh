#!/usr/bin/env bash
# Nightly MongoDB backup, keeps the last 14. Cron (as the deploy user):
#   15 3 * * * cd /opt/shorts && bash deploy/backup.sh >> deploy/backups/backup.log 2>&1
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p deploy/backups
file="deploy/backups/mongo-$(date -u +%Y%m%dT%H%M%SZ).archive.gz"
docker compose -f docker-compose.prod.yml exec -T mongo mongodump --archive --gzip --db youtube_automation > "$file"
ls -1t deploy/backups/mongo-*.archive.gz | tail -n +15 | xargs -r rm --
echo "$(date -u +%FT%TZ) backup ok: $file ($(du -h "$file" | cut -f1))"
