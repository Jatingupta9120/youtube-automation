#!/usr/bin/env bash
# Connect (or switch) the YouTube channel that reels are uploaded to.
#   bash scripts/youtube-connect.sh site  [client_secret.json]   # reels.kiwileaf.online  (.env.tunnel)
#   bash scripts/youtube-connect.sh local [client_secret.json]   # local mode, :5173       (.env)
# Pass a Google "Desktop app" OAuth client JSON to also change the Google Cloud project/client;
# without it the client already in the settings file is reused.
# Opens Google's consent page: sign in with the account that owns the target channel and click Allow.
# Then saves the token, checks it with Google, and (for site) restarts server + worker.
# Safe to re-run: it only replaces the YOUTUBE_* lines and backs the file up first.
set -euo pipefail
cd "$(dirname "$0")/.."

TARGET=${1:-}
case "$TARGET" in
  site)  ENV_FILE=.env.tunnel ;;
  local) ENV_FILE=.env ;;
  *) echo "usage: bash scripts/youtube-connect.sh site|local [client_secret.json]" >&2; exit 1 ;;
esac
CLIENT_JSON=${2:-}
if [ ! -f "$ENV_FILE" ]; then
  # Local mode's settings start from the example (what `npm run setup` does); the site's must exist.
  if [ "$TARGET" = local ] && [ -f .env.example ]; then cp .env.example .env && echo "Created .env from .env.example"
  else echo "Missing $ENV_FILE" >&2; exit 1; fi
fi
AUTH_PORT=${AUTH_PORT:-4010} # not 4000: the local API server may be using it (Desktop clients accept any localhost port)

# Replace KEY=... in $ENV_FILE, or append it.
set_var() {
  python3 -I - "$ENV_FILE" "$1" "$2" <<'EOF'
import re, sys
path, key, val = sys.argv[1:4]
s = open(path).read()
line = f"{key}={val}"
if re.search(rf"^{key}=", s, re.M):
    s = re.sub(rf"^{key}=.*$", lambda _: line, s, flags=re.M)
else:
    s = s.rstrip("\n") + "\n" + line + "\n"
open(path, "w").write(s)
EOF
}
get_var() { sed -n "s/^$1=//p" "$ENV_FILE" | tail -1; }

mkdir -p deploy/backups
cp -p "$ENV_FILE" "deploy/backups/$(basename "$ENV_FILE").bak-$(date +%Y%m%d%H%M%S)"

if [ -n "$CLIENT_JSON" ]; then
  [ -f "$CLIENT_JSON" ] || { echo "Not found: $CLIENT_JSON" >&2; exit 1; }
  read -r ID SECRET < <(python3 -I -c '
import json, sys
d = json.load(open(sys.argv[1]))
c = d.get("installed")
if not c: sys.exit("This is not a Desktop app client (create one of type \"Desktop app\").")
print(c["client_id"], c["client_secret"])' "$CLIENT_JSON")
  set_var YOUTUBE_CLIENT_ID "$ID"
  set_var YOUTUBE_CLIENT_SECRET "$SECRET"
  echo "Client set: ${ID%%-*}-…  (Google Cloud project $(python3 -I -c 'import json,sys; print(json.load(open(sys.argv[1]))["installed"].get("project_id",""))' "$CLIENT_JSON"))"
fi
[ -n "$(get_var YOUTUBE_CLIENT_ID)" ] || { echo "No YOUTUBE_CLIENT_ID in $ENV_FILE: pass a client_secret.json" >&2; exit 1; }

# Run the consent flow with this file's client (exported vars win over the repo's .env).
LOG=$(mktemp); trap 'rm -f "$LOG"' EXIT; chmod 600 "$LOG"
export YOUTUBE_CLIENT_ID="$(get_var YOUTUBE_CLIENT_ID)" YOUTUBE_CLIENT_SECRET="$(get_var YOUTUBE_CLIENT_SECRET)"
export YOUTUBE_REDIRECT_URI="http://localhost:$AUTH_PORT/oauth2callback"
npm run -s youtube:auth >"$LOG" 2>&1 &
PID=$!
for _ in $(seq 1 60); do URL=$(grep -o 'https://accounts.google.com[^ ]*' "$LOG" || true); [ -n "$URL" ] && break; sleep 1; done
[ -n "${URL:-}" ] || { cat "$LOG" >&2; exit 1; }
echo
echo "Opening Google. Sign in with the account that owns the channel for '$TARGET', pick the channel, click Allow."
echo "If no browser opens, copy this whole link into one:"
echo "$URL"
command -v powershell.exe >/dev/null && powershell.exe -NoProfile -c "Start-Process '$URL'" >/dev/null 2>&1 || xdg-open "$URL" >/dev/null 2>&1 || true
wait "$PID" || { grep -v -i secret "$LOG" | tail -5 >&2; exit 1; }

TOKEN=$(sed -n 's/^YOUTUBE_REFRESH_TOKEN=//p' "$LOG" | tail -1)
[ -n "$TOKEN" ] || { echo "No token returned." >&2; grep -v -i secret "$LOG" | tail -5 >&2; exit 1; }
set_var YOUTUBE_REFRESH_TOKEN "$TOKEN"

# Check the saved access with Google (no secret is printed).
CHECK=$(curl -s https://oauth2.googleapis.com/token \
  --data-urlencode "client_id=$YOUTUBE_CLIENT_ID" --data-urlencode "client_secret=$YOUTUBE_CLIENT_SECRET" \
  --data-urlencode "refresh_token=$TOKEN" -d grant_type=refresh_token)
grep -q access_token <<<"$CHECK" || { echo "Google rejected the new token: $CHECK" >&2; exit 1; }
echo "Saved to $ENV_FILE and verified with Google (youtube.upload)."

if [ "$TARGET" = site ]; then
  export APP_ENV_FILE=.env.tunnel HOST_UID="$(id -u)" HOST_GID="$(id -g)" DOMAIN="$(get_var DOMAIN)"
  docker compose -p shorts-tunnel -f docker-compose.prod.yml -f docker-compose.tunnel.yml \
    up -d --no-build --force-recreate --wait server worker
  echo "Site restarted: uploads now go to the new channel."
else
  echo "Restart local mode to use it: stop 'npm start' (Ctrl+C) and run 'npm start' again."
fi
