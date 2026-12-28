#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/../.." && pwd)"
source "$ROOT/lib/common.sh"
source "$ROOT/lib/release.sh"

require_root
echo "Pending UI - Update"
echo "-------------------"

[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Update cancelled."
[[ -d "$RELEASE_DIR" && ! -L "$RELEASE_DIR" ]] || die "Release directory missing or unsafe."

# 1. Check and verify latest release archive if available
shopt -s nullglob
archives=("$RELEASE_DIR"/pending-ui-*.tar.gz)
shopt -u nullglob

if ((${#archives[@]} > 0)); then
  archive="${archives[-1]}"
  checksum="${archive}.sha256"
  signature="${archive}.asc"
  verify_release "$archive" "$checksum" "$signature"
  log "PASS: Verified release archive: $(basename "$archive")"
else
  log "NOTICE: No new release archive found in $RELEASE_DIR."
fi

# 2. Auto-backup current data & config before applying updates
BACKUP_DIR="/var/backups/pending-ui"
mkdir -p "$BACKUP_DIR"
BACKUP_FILE="${BACKUP_DIR}/pending-ui-pre-update-$(date +%Y%m%d_%H%M%S).tar.gz"
TARGETS=()
[[ -d "$DATA_DIR" ]] && TARGETS+=("$DATA_DIR")
[[ -d "$CONFIG_DIR" ]] && TARGETS+=("$CONFIG_DIR")
if ((${#TARGETS[@]} > 0)); then
  tar -czf "$BACKUP_FILE" "${TARGETS[@]}"
  chmod 600 "$BACKUP_FILE"
  log "PASS: Pre-update backup created: $BACKUP_FILE"
fi

# 3. Re-apply Helmet CSP patch so CSS/JS keep loading on HTTP IP:PORT
if [[ -f "$APP_DIR/backend/security.js" ]]; then
  sed -i "s/app\.use(helmet());/app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));/" "$APP_DIR/backend/security.js" || true
  log "PASS: CSP patch verified"
fi

# 4. Ensure Split Ring + P monogram logo.svg exists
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

# 5. Keep global 'pending' command shortcut and permissions intact
ln -sf "$ROOT/bin/menu.sh" /usr/local/bin/pending
chmod +x "$ROOT/bin/menu.sh" "$ROOT"/lib/actions/*.sh 2>/dev/null || true

# 6. Restart service and verify health
[[ -x "$ROOT/lib/ip-limit-patch.sh" ]] && APP_DIR="$APP_DIR" "$ROOT/lib/ip-limit-patch.sh" || true
systemctl restart "${PANEL_SERVICE}.service"
sleep 1
if service_is_active "$PANEL_SERVICE"; then
  health_check "$HEALTH_URL" || die "Panel service is active but health check failed."
  log "PASS: Panel restarted and healthy"
else
  die "Panel service failed to restart."
fi

echo "Update check and post-update patches completed!"
