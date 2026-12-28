#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
source "$ROOT/lib/common.sh"

require_root
echo "Pending UI - Restore"
echo "--------------------"

BACKUP_DIR="/var/backups/pending-ui"
if [[ ! -d "$BACKUP_DIR" ]]; then
  die "Backup directory not found: $BACKUP_DIR"
fi

shopt -s nullglob
backups=("$BACKUP_DIR"/pending-ui-backup-*.tar.gz)
shopt -u nullglob

if ((${#backups[@]} == 0)); then
  die "No backup files found in $BACKUP_DIR"
fi

echo "Available backups:"
for i in "${!backups[@]}"; do
  printf "  %d) %s (%s)\n" "$((i + 1))" "$(basename "${backups[$i]}")" "$(du -h "${backups[$i]}" | cut -f1)"
done
echo

read -r -p "Select backup number to restore [1-${#backups[@]}] (or 0 to cancel): " idx
if [[ "$idx" == "0" ]]; then
  echo "Restore cancelled."
  exit 0
fi

if [[ ! "$idx" =~ ^[0-9]+$ ]] || (( idx < 1 || idx > ${#backups[@]} )); then
  die "Invalid selection."
fi

selected="${backups[$((idx - 1))]}"
echo "Restoring from: $selected"

systemctl stop "${PANEL_SERVICE}.service" 2>/dev/null || true
systemctl stop "${BOT_SERVICE}.service" 2>/dev/null || true

tar -xzf "$selected" -C /

systemctl restart "${PANEL_SERVICE}.service" 2>/dev/null || true
systemctl restart "${BOT_SERVICE}.service" 2>/dev/null || true

echo "Restore completed and services restarted!"
