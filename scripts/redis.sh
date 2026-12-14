#!/bin/bash
set -euo pipefail
if [ -z "${ZURY_REDIS_PASS:-}" ] || [ ${#ZURY_REDIS_PASS} -lt 24 ]; then echo "ZURY_REDIS_PASS is not set (24+ characters)" >&2; exit 1; fi
printf 'requirepass %s\n' "$ZURY_REDIS_PASS" | exec redis-server - --port 6379 --bind 0.0.0.0 --protected-mode no --maxmemory "${ZURY_REDIS_MAXMEMORY:-400mb}" --maxmemory-policy noeviction --save '' --appendonly no
