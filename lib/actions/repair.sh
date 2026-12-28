#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"

require_root
echo "Pending UI - Safe Repair Check"
echo "------------------------------"

[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Nothing to repair."
[[ -f "$APP_DIR/backend/server.js" ]] || die "Application entry point is missing."
[[ -f "$APP_DIR/package-lock.json" ]] || die "Package lock is missing."
[[ -d "$DATA_DIR" ]] || die "Data directory is missing."
[[ -f "$DATA_DIR/panel.db" && ! -L "$DATA_DIR/panel.db" ]] || die "Database missing or unsafe."
[[ -f "$KEY_FILE" && ! -L "$KEY_FILE" ]] || die "Encryption key missing or unsafe."
[[ -d "$CONFIG_DIR" ]] || die "Configuration directory is missing."

node - "$DATA_DIR/panel.db" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
try {
  const result = db.prepare('PRAGMA integrity_check').get();
  if (result.integrity_check !== 'ok') process.exitCode = 1;
  else console.log('PASS: SQLite integrity_check');
} finally {
  db.close();
}
NODE

if service_is_active "$PANEL_SERVICE"; then
  health_check "$HEALTH_URL" || die "Panel service is active but health check failed."
  log "PASS: Panel health check"
else
  log "NOTICE: Panel service is not active."
fi

die "Read-only repair check completed. Automatic repair is disabled; no files or services were changed."
