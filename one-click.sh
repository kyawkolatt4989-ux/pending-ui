#!/usr/bin/env bash
set -Eeuo pipefail
[[ "${EUID}" -eq 0 ]] || { echo "Run as root"; exit 1; }
DIR="/opt/pending-ui-installer-new"
apt-get update -y >/dev/null 2>&1 && apt-get install -y curl git tar ca-certificates >/dev/null 2>&1
rm -rf "$DIR" && git clone --depth 1 -b main https://github.com/kyawkolatt4989-ux/pending-ui.git "$DIR"
chmod +x "$DIR/bin/menu.sh" "$DIR/lib/actions/"*.sh 2>/dev/null || true
"$DIR/bin/menu.sh" || true
if [ -d /opt/pending-ui ]; then
  [ -d "$DIR/custom/backend" ] && cp -a "$DIR/custom/backend/." /opt/pending-ui/backend/ || true
  [ -d "$DIR/custom/frontend" ] && cp -a "$DIR/custom/frontend/." /opt/pending-ui/frontend/ || true
  systemctl restart pending-ui 2>/dev/null || true
fi
