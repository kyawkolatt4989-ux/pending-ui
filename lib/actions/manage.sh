#!/usr/bin/env bash
set -Eeuo pipefail

ENV_FILE="/etc/pending-ui-new/pending-ui.env"
APP_DIR="/opt/pending-ui"

get_ip() {
  curl -4 -s --max-time 3 https://api.ipify.org || hostname -I | awk '{print $1}'
}

get_port() {
  if [[ -f "$ENV_FILE" ]]; then
    grep -E "^PORT=" "$ENV_FILE" | tail -n1 | cut -d'=' -f2 | tr -d '"' || echo "3001"
  else
    echo "3001"
  fi
}

show_info() {
  local ip port status bot_status
  ip="$(get_ip)"
  port="$(get_port)"
  status="$(systemctl is-active pending-ui 2>/dev/null || echo "inactive")"
  bot_status="$(systemctl is-active pending-ui-bot 2>/dev/null || echo "inactive")"
  echo "--------------------------------------"
  echo " Panel Status : $status"
  echo " Bot Status   : $bot_status"
  echo " Panel URL    : http://${ip}:${port}"
  echo " Panel Port   : ${port}"
  echo " Config File  : ${ENV_FILE}"
  echo "--------------------------------------"
}

change_port() {
  read -r -p "Enter new Panel Port (e.g. 3001, 8080): " new_port
  if [[ ! "$new_port" =~ ^[0-9]+$ ]] || (( new_port < 1 || new_port > 65535 )); then
    echo "Invalid port number."
    return
  fi
  if [[ -f "$ENV_FILE" ]]; then
    if grep -q "^PORT=" "$ENV_FILE"; then
      sed -i "s/^PORT=.*/PORT=${new_port}/" "$ENV_FILE"
    else
      echo "PORT=${new_port}" >> "$ENV_FILE"
    fi
  fi
  ufw allow "${new_port}/tcp" 2>/dev/null || true
  systemctl restart pending-ui
  echo "Port changed to ${new_port}. New URL: http://$(get_ip):${new_port}"
}

change_admin() {
  if [[ -f "${APP_DIR}/backend/bootstrap-admin.js" ]]; then
    echo "Launching Admin Username/Password setup..."
    (cd "$APP_DIR" && set -a && source "$ENV_FILE" && set +a && node backend/bootstrap-admin.js)
    systemctl restart pending-ui
  else
    echo "bootstrap-admin.js not found in ${APP_DIR}/backend/."
  fi
}

repair_csp() {
  if [[ -f "${APP_DIR}/backend/security.js" ]]; then
    sed -i "s/app\.use(helmet());/app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));/" "${APP_DIR}/backend/security.js"
    systemctl restart pending-ui
    echo "CSP patch applied and pending-ui restarted."
  else
    echo "security.js not found."
  fi
}

while true; do
  clear
  echo "======================================"
  echo "       PANEL MANAGEMENT & INFO"
  echo "======================================"
  echo
  echo "  1) View Panel Info (URL, Port, Status)"
  echo "  2) Change Admin Username / Password"
  echo "  3) Change Panel Port"
  echo "  4) Restart Panel & Bot"
  echo "  5) Repair CSS/JS (Patch CSP)"
  echo "  6) View Panel Logs"
  echo "  7) View Bot Logs"
  echo
  echo "  0) Back to Main Menu"
  echo
  read -r -p "Select option [0-7]: " mchoice
  case "$mchoice" in
    1) show_info ;;
    2) change_admin ;;
    3) change_port ;;
    4) systemctl restart pending-ui pending-ui-bot && echo "Restarted successfully." ;;
    5) repair_csp ;;
    6) journalctl -u pending-ui -n 40 --no-pager ;;
    7) journalctl -u pending-ui-bot -n 40 --no-pager ;;
    0) exit 0 ;;
    *) echo "Invalid option." ;;
  esac
  echo
  read -r -p "Press Enter to continue..." _
done
