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
  if [ -f /opt/pending-ui/frontend/index.html ]; then
    sed -i 's/data-theme="light"/data-theme="light"/g' /opt/pending-ui/frontend/index.html
  fi
  ENV="/etc/pending-ui-new/pending-ui.env"; [ -f "$ENV" ] || ENV="/opt/pending-ui/.env"
  systemctl restart pending-ui 2>/dev/null || true
  sleep 2
  PORT="$(grep -E "^PORT=" "$ENV" 2>/dev/null | tail -n1 | cut -d= -f2 | tr -d "\"' " || true)"
  PORT="${PORT:-4989}"
  curl -fsS "http://127.0.0.1:${PORT}/api/health" && echo "" || echo "WARN: Health check on port ${PORT} failed"
fi

if [ -f /opt/pending-ui-repo/custom/systemd/pending-ui-iplimit.service ]; then
  cp /opt/pending-ui-repo/custom/systemd/pending-ui-iplimit.service /etc/systemd/system/pending-ui-iplimit.service
  systemctl daemon-reload
  systemctl enable --now pending-ui-iplimit
fi

printf "%s\n" "/var/log/xray/access.log {" "    daily" "    rotate 3" "    size 50M" "    compress" "    delaycompress" "    missingok" "    notifempty" "    copytruncate" "}" > /etc/logrotate.d/xray-access
