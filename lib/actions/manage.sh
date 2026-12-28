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


setup_ssl() {
  local port domain email
  port="$(get_port)"
  read -r -p "Enter your Domain (e.g. panel.example.com): " domain
  if [[ -z "$domain" ]]; then
    echo "Domain cannot be empty."
    return
  fi
  read -r -p "Enter Email for Let's Encrypt SSL notices: " email
  if [[ -z "$email" ]]; then
    echo "Email cannot be empty."
    return
  fi

  echo "Installing nginx and certbot (if missing)..."
  apt-get update -y >/dev/null 2>&1 || true
  apt-get install -y nginx certbot python3-certbot-nginx

  ufw allow 80/tcp >/dev/null 2>&1 || true
  ufw allow 443/tcp >/dev/null 2>&1 || true

  cat <<NGINX_EOF > /etc/nginx/sites-available/pending-ui
server {
    listen 80;
    server_name ${domain};

    location / {
        proxy_pass http://127.0.0.1:${port};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGINX_EOF

  ln -sf /etc/nginx/sites-available/pending-ui /etc/nginx/sites-enabled/pending-ui
  nginx -t && systemctl reload nginx

  echo "Requesting SSL certificate for ${domain}..."
  certbot --nginx -d "${domain}" --non-interactive --agree-tos -m "${email}" --redirect

  systemctl reload nginx
  echo "--------------------------------------"
  echo " SSL Setup Complete!"
  echo " Access URL: https://${domain}"
  echo "--------------------------------------"
}


toggle_autobackup() {
  local cron_file="/etc/cron.d/pending-ui-backup"
  local backup_script="/opt/pending-ui-installer-new/lib/actions/backup.sh"
  if [[ -f "$cron_file" ]]; then
    read -r -p "Auto-Backup is currently ENABLED. Disable it? [y/N]: " ans
    if [[ "$ans" =~ ^[Yy]$ ]]; then
      rm -f "$cron_file"
      echo "Auto-Backup DISABLED."
    fi
  else
    cat <<CRON_EOF > "$cron_file"
0 3 * * * root $backup_script >/var/log/pending-ui-backup.log 2>&1 && find /var/backups/pending-ui -name "pending-ui-backup-*.tar.gz" -mtime +7 -delete
CRON_EOF
    chmod 644 "$cron_file"
    echo "Auto-Backup ENABLED! (Runs daily at 3:00 AM, keeps last 7 days)"
  fi
}


setup_telegram_bot() {
  local current_token current_admin new_token new_admin
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "Config file not found: $ENV_FILE"
    return
  fi

  current_token="$(grep -E "^(TELEGRAM_BOT_TOKEN|BOT_TOKEN)=" "$ENV_FILE" | tail -n1 | cut -d'=' -f2- | tr -d '"' || true)"
  current_admin="$(grep -E "^(TELEGRAM_ADMIN_ID|ADMIN_IDS|ADMIN_ID)=" "$ENV_FILE" | tail -n1 | cut -d'=' -f2- | tr -d '"' || true)"

  echo "--------------------------------------"
  echo " Current Bot Token : ${current_token:-<not set>}"
  echo " Current Admin ID  : ${current_admin:-<not set>}"
  echo "--------------------------------------"
  read -r -p "Enter new Bot Token (leave blank to keep): " new_token
  read -r -p "Enter new Admin Chat ID (leave blank to keep): " new_admin

  if [[ -n "$new_token" ]]; then
    if grep -qE "^TELEGRAM_BOT_TOKEN=" "$ENV_FILE"; then
      sed -i "s|^TELEGRAM_BOT_TOKEN=.*|TELEGRAM_BOT_TOKEN=${new_token}|" "$ENV_FILE"
    elif grep -qE "^BOT_TOKEN=" "$ENV_FILE"; then
      sed -i "s|^BOT_TOKEN=.*|BOT_TOKEN=${new_token}|" "$ENV_FILE"
    else
      echo "BOT_TOKEN=${new_token}" >> "$ENV_FILE"
    fi
  fi

  if [[ -n "$new_admin" ]]; then
    if grep -qE "^TELEGRAM_ADMIN_ID=" "$ENV_FILE"; then
      sed -i "s|^TELEGRAM_ADMIN_ID=.*|TELEGRAM_ADMIN_ID=${new_admin}|" "$ENV_FILE"
    elif grep -qE "^ADMIN_IDS=" "$ENV_FILE"; then
      sed -i "s|^ADMIN_IDS=.*|ADMIN_IDS=${new_admin}|" "$ENV_FILE"
    elif grep -qE "^ADMIN_ID=" "$ENV_FILE"; then
      sed -i "s|^ADMIN_ID=.*|ADMIN_ID=${new_admin}|" "$ENV_FILE"
    else
      echo "ADMIN_IDS=${new_admin}" >> "$ENV_FILE"
    fi
  fi

  systemctl restart pending-ui-bot 2>/dev/null || true
  echo "Telegram Bot settings updated and pending-ui-bot restarted."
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
  echo "  8) Setup Domain & SSL (HTTPS)"
  echo "  9) Toggle Auto-Backup (Daily 3 AM)"
  echo " 10) Telegram Bot Settings (Token / Admin ID)"
  echo
  echo "  0) Back to Main Menu"
  echo
  read -r -p "Select option [0-10]: " mchoice
  case "$mchoice" in
    1) show_info ;;
    2) change_admin ;;
    3) change_port ;;
    4) systemctl restart pending-ui pending-ui-bot && echo "Restarted successfully." ;;
    5) repair_csp ;;
    6) journalctl -u pending-ui -n 40 --no-pager ;;
    7) journalctl -u pending-ui-bot -n 40 --no-pager ;;
    8) setup_ssl ;;
    9) toggle_autobackup ;;
    10) setup_telegram_bot ;;
    0) exit 0 ;;
    *) echo "Invalid option." ;;
  esac
  echo
  read -r -p "Press Enter to continue..." _
done
