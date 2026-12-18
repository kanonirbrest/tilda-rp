#!/usr/bin/env bash
# Аргументы уходят в psql на проде. Пример: psql.sh -At -c 'SELECT 1'
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
remote_args=""
for arg in "$@"; do
  remote_args+=" $(printf '%q' "$arg")"
done

exec "$HERE/ssh.sh" "cd /opt/dei-tickets && docker compose -f docker-compose.prod.yml --env-file .env.production exec -T postgres psql -U dei -d dei_tickets -v ON_ERROR_STOP=1${remote_args}"
