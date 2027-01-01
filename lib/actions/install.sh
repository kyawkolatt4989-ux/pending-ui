#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"
source "$ROOT/lib/release.sh"

require_root

echo "======================================"
echo "   Pending UI - Fresh Installation"
echo "======================================"
echo

if [[ -e "$APP_DIR" ]]; then
  die "Target path already exists: $APP_DIR (Use Repair/Update or remove first)"
fi

# 1. Release ဖိုင်ကို ရှာမယ် (releases/ ထဲကနေ အရင်ရှာ၊ မရှိရင် RELEASE_DIR မှာ ရှာ)
SEARCH_DIR="$ROOT/releases"
[[ -d "$SEARCH_DIR" ]] || SEARCH_DIR="$RELEASE_DIR"

shopt -s nullglob
archives=("$SEARCH_DIR"/pending-ui-*.tar.gz)
shopt -u nullglob

((${#archives[@]} > 0)) || die "No release archive found in $SEARCH_DIR"

archive="${archives[-1]}"
checksum="${archive}.sha256"
signature="${archive}.asc"

echo "[1/6] Verifying release archive: $(basename "$archive")"
if command -v verify_release >/dev/null 2>&1; then
  verify_release "$archive" "$checksum" "$signature"
else
  log "WARNING: verify_release not found, verifying SHA256 only..."
  (cd "$(dirname "$archive")" && sha256sum -c "$(basename "$checksum")")
fi

# 2. System dependencies & Node.js 22 (required for node:sqlite)
# Auto-install Xray if missing
if ! command -v xray >/dev/null 2>&1; then
  echo "[Xray] Xray-core not found. Installing automatically..."
  bash -c "$(curl -fsSL https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install || echo "WARNING: Xray auto-install failed. Run menu option 9 later."
  systemctl enable --now xray 2>/dev/null || true
else
  echo "[Xray] Xray-core already installed."
fi

echo "[2/6] Checking system packages & Node.js..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg tar

if ! command -v node >/dev/null 2>&1 || [[ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]]; then
  echo "Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi
echo "Using Node.js: $(node -v)"

# 3. Create isolated directories & encryption key
echo "[3/6] Creating isolated directories & encryption key..."
mkdir -p "$APP_DIR" "$DATA_DIR" "$CONFIG_DIR" "$BACKUP_DIR" "$RELEASE_DIR"
chmod 700 "$DATA_DIR" "$CONFIG_DIR" "$BACKUP_DIR"

if [[ ! -f "$KEY_FILE" ]]; then
  openssl rand -hex 32 > "$KEY_FILE"
  chmod 600 "$KEY_FILE"
fi

# 4. Extract release & install Node dependencies
echo "[4/6] Extracting application to $APP_DIR..."
tar -xzf "$archive" -C "$APP_DIR" --strip-components=1 2>/dev/null || tar -xzf "$archive" -C "$APP_DIR"

if [[ -f "$APP_DIR/package-lock.json" ]]; then
  (cd "$APP_DIR" && npm ci --omit=dev)
elif [[ -f "$APP_DIR/package.json" ]]; then
  (cd "$APP_DIR" && npm install --omit=dev)
fi

# 5. Telegram Bot Configuration (Optional during install)
echo "[5/6] Configuring environment..."
ENV_FILE="$CONFIG_DIR/pending-ui.env"
read -r -p "Enter Telegram Bot Token (leave empty to configure later): " TG_TOKEN
read -r -p "Enter Telegram Admin Chat ID (optional): " TG_ADMIN_ID

# Prompt for custom Panel Port and auto-allow via UFW
DEFAULT_PORT="${PANEL_PORT:-3001}"
read -r -p "Enter Panel Port [${DEFAULT_PORT}]: " INPUT_PORT
PANEL_PORT="${INPUT_PORT:-$DEFAULT_PORT}"
if [[ ! "$PANEL_PORT" =~ ^[0-9]+$ ]] || (( PANEL_PORT < 1 || PANEL_PORT > 65535 )); then
  echo "Invalid port. Falling back to ${DEFAULT_PORT}."
  PANEL_PORT="$DEFAULT_PORT"
fi
HEALTH_URL="http://127.0.0.1:${PANEL_PORT}/api/health"
ufw allow "${PANEL_PORT}/tcp" >/dev/null 2>&1 || true

cat <<ENVEOF > "$ENV_FILE"
PORT=${PANEL_PORT}
HOST=${PANEL_HOST}
DATA_DIR=${DATA_DIR}
PENDING_UI_HOME=${APP_DIR}
PENDING_UI_DATA_DIR=${DATA_DIR}
KEY_FILE=${KEY_FILE}
DB_PATH=${DATA_DIR}/panel.db
TELEGRAM_BOT_TOKEN=${TG_TOKEN}
TELEGRAM_ADMIN_ID=${TG_ADMIN_ID}
SESSION_SECRET=$(openssl rand -hex 64)
ENVEOF
chmod 600 "$ENV_FILE"

# 6. Create systemd services (Panel + Telegram Bot)
echo "[6/6] Creating systemd services..."

cat <<SVCEOF > "/etc/systemd/system/${PANEL_SERVICE}.service"
[Unit]
Description=Pending UI Web Panel
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/node ${APP_DIR}/backend/server.js
Restart=always
RestartSec=5
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
SVCEOF

# Telegram bot entry point ရှိမှ bot service ကို ဖန်တီးမယ်
BOT_ENTRY=""
for candidate in "$APP_DIR/backend/telegram-bot.js" "$APP_DIR/backend/telegramBot.js" "$APP_DIR/backend/bot.js"; do
  if [[ -f "$candidate" ]]; then
    BOT_ENTRY="$candidate"
    break
  fi
done

if [[ -n "$BOT_ENTRY" ]]; then
  cat <<BOTEOF > "/etc/systemd/system/${BOT_SERVICE}.service"
[Unit]
Description=Pending UI Telegram Sales Bot
After=network-online.target ${PANEL_SERVICE}.service
Wants=network-online.target

[Service]
Type=simple
User=root
WorkingDirectory=${APP_DIR}
EnvironmentFile=${ENV_FILE}
ExecStart=/usr/bin/node ${BOT_ENTRY}
Restart=always
RestartSec=5
TimeoutStopSec=45
KillSignal=SIGTERM
UMask=0077
NoNewPrivileges=true

[Install]
WantedBy=multi-user.target
BOTEOF
fi

systemctl daemon-reload
systemctl enable --now "${PANEL_SERVICE}.service"

if [[ -n "$BOT_ENTRY" ]]; then
  systemctl enable --now "${BOT_SERVICE}.service"
fi

echo

# 7. Network Access: Domain (Nginx + SSL) or Direct IP
echo
echo "[7/7] Configuring Web Access..."
SERVER_IP="$(curl -fsS --max-time 5 https://api.ipify.org || hostname -I | awk '{print $1}')"
read -r -p "Enter your Domain for Panel (leave empty to use VPS IP: ${SERVER_IP}): " PANEL_DOMAIN

if [[ -n "$PANEL_DOMAIN" ]]; then
  echo "Installing Nginx & Certbot for ${PANEL_DOMAIN}..."
  apt-get install -y nginx certbot python3-certbot-nginx >/dev/null 2>&1 || true

  cat <<NGXEOF > "/etc/nginx/sites-available/pending-ui"
server {
    listen 80;
    server_name ${PANEL_DOMAIN};

    location / {
        proxy_pass http://127.0.0.1:${PANEL_PORT};
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
NGXEOF
  ln -sf /etc/nginx/sites-available/pending-ui /etc/nginx/sites-enabled/pending-ui
  nginx -t && systemctl reload nginx

  read -r -p "Run Certbot SSL for ${PANEL_DOMAIN} now? [y/N]: " RUN_SSL
  if [[ "$RUN_SSL" =~ ^[Yy]$ ]]; then
    certbot --nginx -d "${PANEL_DOMAIN}" || echo "WARNING: Certbot failed. You can run it later manually."
    PANEL_ACCESS_URL="https://${PANEL_DOMAIN}"
  else
    PANEL_ACCESS_URL="http://${PANEL_DOMAIN}"
  fi
else
  # Domain မရှိရင် IP နဲ့ သုံးမယ် (0.0.0.0 ကို ဖွင့်ပြီး port 3001 နဲ့ တိုက်ရိုက် ဝင်လို့ရအောင်)
  sed -i "s/^HOST=.*/HOST=0.0.0.0/" "$ENV_FILE"
  [[ -x "$ROOT/lib/ip-limit-patch.sh" ]] && APP_DIR="$APP_DIR" "$ROOT/lib/ip-limit-patch.sh" || true
systemctl restart "${PANEL_SERVICE}.service"
  PANEL_ACCESS_URL="http://${SERVER_IP}:${PANEL_PORT}"
fi

# Ensure logo.svg exists in frontend so login/sidebar logos never break
if [[ -d "/opt/pending-ui/frontend" && ! -f "/opt/pending-ui/frontend/logo.svg" ]]; then
  cat <<'LOGOSVG' > /opt/pending-ui/frontend/logo.svg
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
fi

# Auto-patch CSP upgrade-insecure-requests so HTTP IP:PORT loads CSS/JS properly
if [[ -f "/opt/pending-ui/backend/security.js" ]]; then
  sed -i "s/app\.use(helmet());/app.use(helmet({ contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } } }));/" /opt/pending-ui/backend/security.js || true
  systemctl restart "${PANEL_SERVICE}.service" || true
fi

# Create global 'pending' command to open the installer/management menu anytime
INSTALLER_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ln -sf "${INSTALLER_ROOT}/bin/menu.sh" /usr/local/bin/pending
chmod +x "${INSTALLER_ROOT}/bin/menu.sh" "${INSTALLER_ROOT}/lib/actions/manage.sh" 2>/dev/null || true

# Prompt to create/reset Admin Username & Password during install
if [[ -f "/opt/pending-ui/backend/bootstrap-admin.js" ]]; then
  echo
  read -r -p "Create/reset Admin Username & Password now? [Y/n]: " SETUP_ADMIN
  if [[ -z "$SETUP_ADMIN" || "$SETUP_ADMIN" =~ ^[Yy]$ ]]; then
    (cd /opt/pending-ui && set -a && source "$ENV_FILE" && set +a && sed -i "s/New admin password (hidden):/New admin password (min 8 chars, hidden):/g" /opt/pending-ui/backend/bootstrap-admin.js 2>/dev/null || true; cp -f /opt/pending-ui-installer-new/custom/backend/bootstrap-admin.js /opt/pending-ui/backend/bootstrap-admin.js 2>/dev/null || true; set -a; [ -f /etc/pending-ui-new/pending-ui.env ] && source /etc/pending-ui-new/pending-ui.env; [ -f /etc/pending-ui/pending-ui.env ] && source /etc/pending-ui/pending-ui.env; set +a; node backend/bootstrap-admin.js) || true
    systemctl restart "${PANEL_SERVICE}.service" || true
  fi
fi

echo "======================================"
echo " Pending UI Installation Complete!"
echo "======================================"
echo "Panel Service : systemctl status ${PANEL_SERVICE}"
echo "Panel URL     : ${PANEL_ACCESS_URL:-$HEALTH_URL}"
echo "Local Health  : ${HEALTH_URL}"
if [[ -n "$BOT_ENTRY" ]]; then
  echo "Bot Service   : systemctl status ${BOT_SERVICE}"
fi
echo "Config File   : ${ENV_FILE}"

patch_pending_ui_telegram_test() {
  local core_file="/opt/pending-ui/backend/core-routes.js"
  [ -f "$core_file" ] || return 0
  local bak tmp_js
  bak="$(mktemp)"
  tmp_js="$(mktemp)"
  cp -a "$core_file" "$bak"
  printf '%s' "Y29uc3QgZnMgPSByZXF1aXJlKCJmcyIpOwpjb25zdCBmaWxlID0gcHJvY2Vzcy5hcmd2WzJdOwpsZXQgc3JjID0gZnMucmVhZEZpbGVTeW5jKGZpbGUsICJ1dGY4Iik7CmNvbnN0IG1hcmtlciA9ICIvYXBpL3RlbGVncmFtL3Rlc3QiOwpjb25zdCBpZHggPSBzcmMuaW5kZXhPZihtYXJrZXIpOwppZiAoaWR4ICE9PSAtMSkgewogIGNvbnN0IHN0YXJ0ID0gc3JjLmxhc3RJbmRleE9mKCJhcHAucG9zdCgiLCBpZHgpOwogIGNvbnN0IGVuZCA9IHNyYy5pbmRleE9mKCJ9KTsiLCBpZHgpOwogIGlmIChzdGFydCAhPT0gLTEgJiYgZW5kICE9PSAtMSkgewogICAgY29uc3QgaGFuZGxlciA9IFsKICAgICAgImFwcC5wb3N0KCcvYXBpL3RlbGVncmFtL3Rlc3QnLCByZXF1aXJlQXV0aCwgYXN5bmMgKF9yZXEsIHJlcykgPT4geyIsCiAgICAgICIgICAgdHJ5IHsiLAogICAgICAiICAgICAgY29uc3QgZW5jVG9rZW4gPSBnZXQoJ3RlbGVncmFtX3Rva2VuJyk7IiwKICAgICAgIiAgICAgIGxldCB0b2tlbiA9ICcnOyIsCiAgICAgICIgICAgICBpZiAoZW5jVG9rZW4pIHsiLAogICAgICAiICAgICAgICB0cnkgeyB0b2tlbiA9IHNlY3JldFN0b3JlLmRlY3J5cHRTZWNyZXQoZW5jVG9rZW4pOyB9IiwKICAgICAgIiAgICAgICAgY2F0Y2ggKF9lKSB7IHJldHVybiByZXMuc3RhdHVzKDQwMCkuanNvbih7IGVycm9yOiAnUmUtc2F2ZSBUZWxlZ3JhbSBib3QgdG9rZW4gaW4gU2V0dGluZ3MuJyB9KTsgfSIsCiAgICAgICIgICAgICB9IiwKICAgICAgIiAgICAgIGNvbnN0IGNoYXRJZCA9IChnZXQoJ3RlbGVncmFtX2NoYXRfaWQnKSB8fCBnZXQoJ3RlbGVncmFtX2FkbWluX2NoYXRfaWQnKSB8fCBnZXQoJ3RlbGVncmFtX2FkbWluX2NoYXRfaWRzJykgfHwgJycpLnNwbGl0KCcsJylbMF0udHJpbSgpOyIsCiAgICAgICIgICAgICBpZiAoIXRva2VuIHx8ICFjaGF0SWQpIHJldHVybiByZXMuc3RhdHVzKDQwMCkuanNvbih7IGVycm9yOiAnVGVsZWdyYW0gYm90IHRva2VuIG9yIGNoYXQgSUQgaXMgbm90IGNvbmZpZ3VyZWQuJyB9KTsiLAogICAgICAiICAgICAgY29uc3QgYXBpQmFzZSA9IChnZXQoJ3RlbGVncmFtX2FwaV9zZXJ2ZXInKSB8fCAnaHR0cHM6Ly9hcGkudGVsZWdyYW0ub3JnJykucmVwbGFjZSgvXFwvKyQvLCAnJyk7IiwKICAgICAgIiAgICAgIGNvbnN0IHRnUmVzID0gYXdhaXQgZmV0Y2goYCR7YXBpQmFzZX0vYm90JHt0b2tlbn0vc2VuZE1lc3NhZ2VgLCB7IiwKICAgICAgIiAgICAgICAgbWV0aG9kOiAnUE9TVCcsIiwKICAgICAgIiAgICAgICAgaGVhZGVyczogeyAnQ29udGVudC1UeXBlJzogJ2FwcGxpY2F0aW9uL2pzb24nIH0sIiwKICAgICAgIiAgICAgICAgYm9keTogSlNPTi5zdHJpbmdpZnkoeyBjaGF0X2lkOiBjaGF0SWQsIHRleHQ6ICdQZW5kaW5nIFVJIFRlbGVncmFtIHRlc3QgbWVzc2FnZSBPSy4nIH0pIiwKICAgICAgIiAgICAgIH0pOyIsCiAgICAgICIgICAgICBjb25zdCBkYXRhID0gYXdhaXQgdGdSZXMuanNvbigpLmNhdGNoKCgpID0+ICh7fSkpOyIsCiAgICAgICIgICAgICBpZiAoIXRnUmVzLm9rIHx8ICFkYXRhLm9rKSByZXR1cm4gcmVzLnN0YXR1cyg1MDIpLmpzb24oeyBlcnJvcjogZGF0YS5kZXNjcmlwdGlvbiB8fCAnVGVsZWdyYW0gQVBJIHJlamVjdGVkIHRlc3QgbWVzc2FnZS4nIH0pOyIsCiAgICAgICIgICAgICByZXR1cm4gcmVzLmpzb24oeyBvazogdHJ1ZSwgbWVzc2FnZTogJ1Rlc3QgbWVzc2FnZSBzZW50LicgfSk7IiwKICAgICAgIiAgICB9IGNhdGNoIChlcnIpIHsiLAogICAgICAiICAgICAgcmV0dXJuIHJlcy5zdGF0dXMoNTAwKS5qc29uKHsgZXJyb3I6IChlcnIgJiYgZXJyLm1lc3NhZ2UpIHx8ICdGYWlsZWQgdG8gc2VuZCB0ZXN0IG1lc3NhZ2UuJyB9KTsiLAogICAgICAiICAgIH0iLAogICAgICAiICB9KTsiCiAgICBdLmpvaW4oIlxuIik7CiAgICBzcmMgPSBzcmMuc2xpY2UoMCwgc3RhcnQpICsgaGFuZGxlciArIHNyYy5zbGljZShlbmQgKyAzKTsKICAgIGZzLndyaXRlRmlsZVN5bmMoZmlsZSwgc3JjLCAidXRmOCIpOwogIH0KfQo=" | base64 -d > "$tmp_js"
  node "$tmp_js" "$core_file"
  rm -f "$tmp_js"
  if ! node --check "$core_file" >/dev/null 2>&1; then
    cp -a "$bak" "$core_file"
    rm -f "$bak"
    echo "[WARN] Telegram route patch rolled back."
    return 0
  fi
  rm -f "$bak"
  echo "[OK] Telegram test route patched."
});"
end_idx = src.find(end_needle, idx)
if end_idx == -1:
    sys.exit(0)
end_idx += len(end_needle)

replacement = """app.post('/api/telegram/test', requireAuth, async (_req, res) => {
    try {
      const encToken = get('telegram_token');
      let token = '';
      if (encToken) {
        try {
          token = secretStore.decryptSecret(encToken);
        } catch (_e) {
          return res.status(400).json({ error: 'Telegram token decryption failed. Re-save bot token in Settings.' });
        }
      }
      const chatId = (
        get('telegram_chat_id') ||
        get('telegram_admin_chat_id') ||
        get('telegram_admin_chat_ids') ||
        ''
      ).split(',')[0].trim();
      if (!token || !chatId) {
        return res.status(400).json({ error: 'Telegram bot token or chat ID is not configured.' });
      }
      const apiBase = (get('telegram_api_server') || 'https://api.telegram.org').replace(/\/+$/, '');
      const tgRes = await fetch(`${apiBase}/bot${token}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: 'Pending UI Telegram test message OK.' })
      });
      const data = await tgRes.json().catch(() => ({}));
      if (!tgRes.ok || !data.ok) {
        return res.status(502).json({ error: data.description || 'Telegram API rejected test message.' });
      }
      return res.json({ ok: true, message: 'Test message sent.' });
    } catch (err) {
      return res.status(500).json({ error: (err && err.message) || 'Failed to send test message.' });
    }
  });"""

path.write_text(src[:block_start] + replacement + src[end_idx:], encoding="utf-8")
PYEOF

  if ! node --check "$core_file" >/dev/null 2>&1; then
    cp -a "$bak" "$core_file"
    rm -f "$bak"
    echo "[WARN] Telegram route patch rolled back."
    return 0
  fi
  rm -f "$bak"
  echo "[OK] Telegram test route patched."
}\);/;
const handler = [
  "app.post('/api/telegram/test', requireAuth, async (_req, res) => {",
  "    try {",
  "      const enc = get('telegram_token');",
  "      const token = enc ? secretStore.decryptSecret(enc) : '';",
  "      const chatId = (get('telegram_chat_id') || get('telegram_admin_chat_id') || get('telegram_admin_chat_ids') || '').split(',')[0].trim();",
  "      if (!token || !chatId) return res.status(400).json({ error: 'Telegram bot token or chat ID is not configured.' });",
  "      const base = (get('telegram_api_server') || 'https://api.telegram.org').replace(/\/+$/, '');",
  "      const tgRes = await fetch(`${base}/bot${token}/sendMessage`, {",
  "        method: 'POST',",
  "        headers: { 'Content-Type': 'application/json' },",
  "        body: JSON.stringify({ chat_id: chatId, text: 'Pending UI Telegram test message OK.' })",
  "      });",
  "      const data = await tgRes.json().catch(() => ({}));",
  "      if (!tgRes.ok || !data.ok) return res.status(502).json({ error: data.description || 'Telegram API rejected test message.' });",
  "      return res.json({ ok: true, message: 'Test message sent.' });",
  "    } catch (e) {",
  "      return res.status(500).json({ error: (e && e.message) || 'Failed to send test message.' });",
  "    }",
  "  });"
].join(String.fromCharCode(10));
if (!routeRe.test(src)) process.exit(0);
src = src.replace(routeRe, handler);
fs.writeFileSync(file, src, "utf8");
NODE_EOF
  if ! node --check "$core_file" >/dev/null 2>&1; then
    cp -a "$bak" "$core_file"
    rm -f "$bak"
    echo "[WARN] Telegram route patch rolled back (syntax check failed)."
    return 0
  fi
  rm -f "$bak"
  echo "[OK] Telegram test route patched."
}

patch_pending_ui_telegram_test || true
