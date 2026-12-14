#!/usr/bin/env bash
# One-time setup of an Oracle Cloud Always Free ARM server (Ampere A1, Ubuntu 24.04).
# Run ON the server:  bash setup.sh
# Safe to re-run: every step checks before it changes anything.
set -euo pipefail
REPO=Jatingupta9120/youtube-automation
BRANCH=feature/saas
DIR=/opt/shorts

echo "== Architecture: $(uname -m) (aarch64 = ARM; the image builds natively for it)"

echo "== Docker"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER"
sudo systemctl enable --now docker

echo "== Swap (4 GB, so a big build or render never runs out of memory)"
if ! swapon --show | grep -q /swapfile; then
  sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab >/dev/null
fi

echo "== Code in $DIR"
sudo mkdir -p "$DIR" && sudo chown "$USER" "$DIR"
# Read-only deploy key (bootstrap.sh creates it and registers it on GitHub): lets later `git pull`s work.
DEPLOY_KEY=~/.ssh/shorts_deploy
if [ -f "$DEPLOY_KEY" ]; then
  GIT_SSH="ssh -i $DEPLOY_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
  [ -d "$DIR/.git" ] || GIT_SSH_COMMAND="$GIT_SSH" git clone -b "$BRANCH" "git@github.com:$REPO.git" "$DIR"
  git -C "$DIR" config core.sshCommand "$GIT_SSH"
  git -C "$DIR" remote set-url origin "git@github.com:$REPO.git"
elif [ ! -d "$DIR/.git" ]; then
  read -rsp "GitHub token with read access to $REPO (Enter if the repo is public): " TOKEN; echo
  URL="https://github.com/$REPO.git"
  [ -n "$TOKEN" ] && URL="https://x-access-token:$TOKEN@github.com/$REPO.git"
  git clone -b "$BRANCH" "$URL" "$DIR"
  git -C "$DIR" remote set-url origin "https://github.com/$REPO.git" # don't keep the token
fi

echo "== Nightly database backup (03:15 UTC, keeps 14)"
CRON="15 3 * * * cd $DIR && bash deploy/tunnel.sh backup >> deploy/backups/backup.log 2>&1"
( crontab -l 2>/dev/null | grep -vF 'deploy/tunnel.sh backup'; echo "$CRON" ) | crontab -

echo
echo "Done. No ports need opening: the site is published through the Cloudflare Tunnel."
echo "Next, on your laptop: bash deploy/oracle/migrate.sh ubuntu@<server-ip> <path-to-ssh-key>"
