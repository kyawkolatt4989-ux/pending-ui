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
    [ -s /opt/pending-ui/frontend/theme.js ] || printf "document.documentElement.dataset.theme=\"dark\";localStorage.setItem(\"theme\",\"dark\");\n" > /opt/pending-ui/frontend/theme.js
    grep -q "theme.js" /opt/pending-ui/frontend/index.html || sed -i "s|</head>|<script src=\"/theme.js\"></script></head>|" /opt/pending-ui/frontend/index.html
  fi
  ENV="/etc/pending-ui-new/pending-ui.env"; [ -f "$ENV" ] || ENV="/opt/pending-ui/.env"
  if [ -f /opt/pending-ui/backend/bootstrap-admin.js ] && [ -f "$ENV" ]; then
    read -r -p "New admin username [admin]: " U < /dev/tty; U=${U:-admin}
    IFS= read -r -s -p "New admin password (8-128 chars, hidden): " P < /dev/tty; echo ""
    [ "${#P}" -ge 8 ] && [ "${#P}" -le 128 ] || { echo "ERROR: Password must be at least 8 characters (8-128 characters)."; exit 1; }
    IFS= read -r -s -p "Confirm admin password (hidden): " C < /dev/tty; echo ""
    [ "$P" = "$C" ] || { echo "ERROR: Passwords do not match."; exit 1; }
    (cd /opt/pending-ui && set -a && source "$ENV" && set +a && PENDING_ADMIN_USER="$U" PENDING_ADMIN_PASS="$P" node backend/bootstrap-admin.js)
    unset P C
  fi
  systemctl restart pending-ui 2>/dev/null || true
  sleep 2
  PORT="$(grep -E "^PORT=" "$ENV" 2>/dev/null | tail -n1 | cut -d= -f2 | tr -d "\"' " || true)"
  PORT="${PORT:-4989}"
  curl -fsS "http://127.0.0.1:${PORT}/api/health" && echo "" || echo "WARN: Health check on port ${PORT} failed"
fi
