#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
source "$ROOT/lib/common.sh"

require_root
echo "Pending UI - Backup"
echo "-------------------"

BACKUP_DIR="/var/backups/pending-ui"
mkdir -p "$BACKUP_DIR"

TIMESTAMP="$(date +%Y%m%d_%H%M%S)"
BACKUP_FILE="${BACKUP_DIR}/pending-ui-backup-${TIMESTAMP}.tar.gz"

TARGETS=()
[[ -d "$DATA_DIR" ]] && TARGETS+=("$DATA_DIR")
[[ -d "$CONFIG_DIR" ]] && TARGETS+=("$CONFIG_DIR")

if ((${#TARGETS[@]} == 0)); then
  die "No data or config directories found to back up."
fi

tar -czf "$BACKUP_FILE" "${TARGETS[@]}"
chmod 600 "$BACKUP_FILE"

echo "Backup created successfully!"
echo "File: $BACKUP_FILE"
echo "Size: $(du -h "$BACKUP_FILE" | cut -f1)"
