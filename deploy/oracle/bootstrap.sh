#!/usr/bin/env bash
# Prepare a fresh Oracle server from the laptop, in one command:
#   bash deploy/oracle/bootstrap.sh ubuntu@<ip> [ssh-key]
# Creates a read-only GitHub deploy key on the server (so the private repo can be cloned
# and pulled later), registers it with `gh`, then runs setup.sh there.
# Safe to re-run: the key is created and registered only once.
set -euo pipefail
cd "$(dirname "$0")/../.."
TARGET=${1:?usage: bootstrap.sh user@host [ssh-key]}
KEY=${2:-}
SSH_OPTS=(-o StrictHostKeyChecking=accept-new ${KEY:+-i "$KEY"})
SSH=(ssh "${SSH_OPTS[@]}" "$TARGET")
SCP=(scp "${SSH_OPTS[@]}")
REPO=$(sed -n 's/^REPO=//p' deploy/oracle/setup.sh)

echo "== 1/3 Deploy key on the server"
PUB=$("${SSH[@]}" 'test -f ~/.ssh/shorts_deploy || ssh-keygen -q -t ed25519 -N "" -C oracle-shorts-deploy -f ~/.ssh/shorts_deploy; cat ~/.ssh/shorts_deploy.pub')
KEY_BODY=$(cut -d' ' -f2 <<<"$PUB")

echo "== 2/3 Registering it on GitHub ($REPO, read-only)"
if gh repo deploy-key list -R "$REPO" | grep -qF "$KEY_BODY" ||
   gh api "repos/$REPO/keys" --jq '.[].key' | grep -qF "$KEY_BODY"; then
  echo "   already registered"
else
  tmp=$(mktemp); trap 'rm -f "$tmp"' EXIT
  echo "$PUB" > "$tmp"
  gh repo deploy-key add "$tmp" -R "$REPO" -t "oracle-server"
fi

echo "== 3/3 Running setup.sh on the server"
"${SCP[@]}" deploy/oracle/setup.sh "$TARGET:"
ssh -t "${SSH_OPTS[@]}" "$TARGET" 'bash setup.sh'

echo
echo "Server ready. Next: bash deploy/oracle/migrate.sh $TARGET${KEY:+ $KEY}"
