#!/usr/bin/env bash
# Update this site from GitHub and restart it.
# Run from the folder where you cloned the repo:  ./update.sh
# Needs: git, and sudo rights for "systemctl restart brain-web" (change SERVICE if yours is named differently).
set -euo pipefail
SERVICE="${SERVICE:-brain-web}"
cd "$(dirname "$0")"

if [ -n "$(git status --porcelain)" ]; then
  echo "You have local changes in this folder. Commit or undo them first (git status)." >&2
  exit 1
fi

before=$(git rev-parse --short HEAD)
git pull --ff-only
after=$(git rev-parse --short HEAD)

if [ "$before" = "$after" ]; then
  echo "Already up to date ($after)."
  exit 0
fi

echo "Updated $before -> $after"
git --no-pager log --oneline "$before..$after" | head -20

for f in server.js pclink.js store.js oauth.js mcp.js public/*.js; do node --check "$f"; done

echo "Restarting $SERVICE (can take up to 15 s) ..."
sudo systemctl restart "$SERVICE"
sleep 2
systemctl is-active "$SERVICE"
echo "Done. Reload the site once in your browser."
