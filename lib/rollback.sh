#!/usr/bin/env bash
set -Eeuo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

rollback() {
  require_root

  local archive="${1:-}"
  [[ -n "$archive" && -f "$archive" && ! -L "$archive" ]] ||
    die "Usage: rollback.sh /path/to/verified-backup.tar.gz"

  log "Rollback uses the verified Pending UI restore process."
  "$INSTALLER_ROOT/lib/restore.sh" "$archive"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  rollback "${1:-}"
fi
