#!/usr/bin/env bash
# Usage: remote-deploy.sh <host> <ssh-user> [ssh-key-path]
# Copies the repo to the server and runs install.sh (safe to re-run = upgrade).
set -euo pipefail
HOST="${1:?host}"; USER_="${2:?ssh user}"; KEY="${3:-}"
SSH_OPTS=(-o StrictHostKeyChecking=accept-new -o ServerAliveInterval=30 -o ServerAliveCountMax=40)
[ -n "$KEY" ] && SSH_OPTS+=(-i "$KEY")
SRC="$(cd "$(dirname "$0")/../.." && pwd)"

rsync -az --delete \
  --exclude .git --exclude node_modules --exclude web/dist --exclude deploy \
  -e "ssh ${SSH_OPTS[*]}" "$SRC/" "$USER_@$HOST:/tmp/nexacore/"

ssh "${SSH_OPTS[@]}" "$USER_@$HOST" \
  'sudo bash -c "cd /tmp/nexacore && bash install.sh"'
