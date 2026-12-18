#!/usr/bin/env bash
set -euo pipefail

KEY="${HOME}/.ssh/hoster_ed25519"
HOST="root@93.125.82.65"

if [[ ! -f "$KEY" ]]; then
  echo "Нет ключа: $KEY" >&2
  exit 1
fi

exec ssh -i "$KEY" -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o ConnectTimeout=15 "$HOST" "$@"
