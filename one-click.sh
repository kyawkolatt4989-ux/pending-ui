#!/usr/bin/env bash
set -Eeuo pipefail
[[ "${EUID}" -eq 0 ]] || { echo "Run as root"; exit 1; }
DIR="/opt/pending-ui-installer-new"
rm -rf "$DIR" && git clone --depth 1 -b main https://github.com/kyawkolatt4989-ux/pending-ui.git "$DIR"
chmod +x "$DIR/bin/menu.sh" "$DIR/lib/actions/"*.sh 2>/dev/null || true
"$DIR/bin/menu.sh" || true
if [ -d /opt/pending-ui ]; then
  [ -d "$DIR/custom/backend" ] && cp -a "$DIR/custom/backend/." /opt/pending-ui/backend/ 2>/dev/null || true
  [ -d "$DIR/custom/frontend" ] && cp -a "$DIR/custom/frontend/." /opt/pending-ui/frontend/ 2>/dev/null || true
  if [ -f /opt/pending-ui/frontend/index.html ] && [ -f /opt/pending-ui/frontend/theme.js ]; then
    grep -q "theme.js" /opt/pending-ui/frontend/index.html || sed -i "s|</head>|<script src=\"/theme.js\"></script></head>|" /opt/pending-ui/frontend/index.html
  fi
  ENV="/etc/pending-ui-new/pending-ui.env"; [ -f "$ENV" ] || ENV="/opt/pending-ui/.env"
  if [ -f /opt/pending-ui/backend/bootstrap-admin.js ] && [ -f "$ENV" ]; then
    (cd /opt/pending-ui && set -a && source "$ENV" && set +a && node backend/bootstrap-admin.js) || true
  fi
  systemctl restart pending-ui 2>/dev/null || true
fi
