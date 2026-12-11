#!/usr/bin/env bash
set -euo pipefail
if [ "$#" -ne 1 ]; then echo "Usage: $0 backups/file.dump" >&2; exit 2; fi
cd "$(dirname "$0")/.."
if [ ! -f "$1" ]; then echo "Backup file not found: $1" >&2; exit 2; fi
echo "WARNING: this replaces the current SupplySphere database. Press Ctrl+C to abort."
read -r -p "Type RESTORE to continue: " confirm
[ "$confirm" = "RESTORE" ] || exit 1
docker compose stop api
docker compose exec -T postgres dropdb -U supplysphere --if-exists supplysphere
docker compose exec -T postgres createdb -U supplysphere supplysphere
docker compose exec -T postgres pg_restore -U supplysphere -d supplysphere --clean --if-exists < "$1"
echo "Restore complete. Restart the API: docker compose restart api"
