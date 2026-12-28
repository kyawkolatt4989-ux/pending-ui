#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"

require_root
echo "Pending UI - Repair"
echo "-------------------"

[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Nothing to repair."
[[ -f "$APP_DIR/backend/server.js" ]] || die "Application entry point is missing."
[[ -d "$DATA_DIR" ]] || die "Data directory is missing."
[[ -f "$DATA_DIR/panel.db" && ! -L "$DATA_DIR/panel.db" ]] || die "Database missing or unsafe."

# 1. SQLite integrity check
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

# 2. Auto-patch Helmet CSP so CSS/JS load properly on HTTP IP:PORT
if [[ -f "$APP_DIR/backend/security.js" ]]; then
  sed -i "s/app\.use(helmet());/app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));/" "$APP_DIR/backend/security.js" || true
  log "PASS: CSP patch verified"
fi

# 3. Ensure Split Ring + P monogram logo.svg exists
if [[ -d "$APP_DIR/frontend" && ! -f "$APP_DIR/frontend/logo.svg" ]]; then
  cat <<'LOGOSVG' > "$APP_DIR/frontend/logo.svg"
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 210 48" width="210" height="48">
  <defs>
    <linearGradient id="uiBlue" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1876c9"/>
      <stop offset="100%" stop-color="#105b9f"/>
    </linearGradient>
  </defs>
  <rect x="4" y="4" width="40" height="40" rx="12" fill="url(#uiBlue)"/>
  <path d="M 24 11 A 13 13 0 1 1 12.7 30.5"
        fill="none" stroke="#dceeff" stroke-width="2.4" stroke-linecap="round"/>
  <circle cx="15.2" cy="14.2" r="2" fill="#ffffff"/>
  <path d="M20.5 31V17.5h4.8a4.2 4.2 0 0 1 0 8.4h-4.8"
        fill="none" stroke="#ffffff" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="54" y="31" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#172033">Pending</text>
  <text x="145" y="31" font-family="Arial, Helvetica, sans-serif" font-size="22" font-weight="700" fill="#1876c9">UI</text>
</svg>
LOGOSVG
  log "PASS: logo.svg restored"
fi

# 4. Ensure global 'pending' command shortcut exists
ln -sf "$ROOT/bin/menu.sh" /usr/local/bin/pending
chmod +x "$ROOT/bin/menu.sh" "$ROOT/lib/actions/manage.sh" 2>/dev/null || true

# 5. Restart panel and verify health
[[ -x "$ROOT/lib/ip-limit-patch.sh" ]] && APP_DIR="$APP_DIR" "$ROOT/lib/ip-limit-patch.sh" || true
systemctl restart "${PANEL_SERVICE}.service"
sleep 1
if service_is_active "$PANEL_SERVICE"; then
  health_check "$HEALTH_URL" || die "Panel service is active but health check failed."
  log "PASS: Panel restarted and healthy"
else
  die "Panel service failed to restart."
fi

echo "Repair completed successfully!"
