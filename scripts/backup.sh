#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p backups
stamp=$(date -u +%Y%m%dT%H%M%SZ)
docker compose exec -T postgres pg_dump -U supplysphere -d supplysphere -Fc > "backups/supplysphere-${stamp}.dump"
echo "Backup written: backups/supplysphere-${stamp}.dump"
