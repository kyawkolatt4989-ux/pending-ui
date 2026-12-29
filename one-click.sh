#!/usr/bin/env bash
set -Eeuo pipefail

# Requires root
if [[ "${EUID}" -ne 0 ]]; then
  echo "Please run as root (sudo -i)"
  exit 1
fi

REPO_OWNER="kyawkolatt4989-ux"
REPO_NAME="pending-ui"
BRANCH="main"
INSTALL_DIR="/opt/pending-ui-installer-new"

echo "Downloading Pending UI Installer..."
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null 2>&1
apt-get install -y curl git tar ca-certificates gnupg >/dev/null 2>&1

if [[ -d "$INSTALL_DIR/.git" ]]; then
  echo "Updating existing installer..."
  git -C "$INSTALL_DIR" pull --ff-only
elif [[ ! -d "$INSTALL_DIR" ]]; then
  git clone --depth 1 -b "$BRANCH" "https://github.com/${REPO_OWNER}/${REPO_NAME}.git" "$INSTALL_DIR"
fi

chmod +x "$INSTALL_DIR/bin/menu.sh" "$INSTALL_DIR/lib/actions/"*.sh 2>/dev/null || true

# ==========================================================
# 1. Password check: min 8 chars + instant error on < 8
# ==========================================================
patch_password_prompt() {
  local BOOTSTRAP="/opt/pending-ui/backend/bootstrap-admin.js"
  local INSTALL_SH="${INSTALL_DIR}/lib/actions/install.sh"

  apply_js_patch() {
    python3 - <<'PY'
import os
path = "/opt/pending-ui/backend/bootstrap-admin.js"
if not os.path.isfile(path):
    raise SystemExit(0)
with open(path, "r", encoding="utf-8") as f:
    text = f.read()

old = """  const password = await askHidden('New admin password (hidden): ');
  const confirmPassword = await askHidden('Confirm password (hidden): ');

  if (password.length < 8 || password.length > 128) {
    throw new Error('Password must be 8-128 characters.');
  }"""

new = """  const password = await askHidden('New admin password (min 8 chars, hidden): ');
  if (password.length < 8 || password.length > 128) {
    throw new Error('ERROR: Password must be at least 8 characters (8-128 characters).');
  }
  const confirmPassword = await askHidden('Confirm password (hidden): ');"""

if old in text:
    text = text.replace(old, new)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
PY
  }

  apply_js_patch

  if [[ -f "$INSTALL_SH" ]]; then
    python3 - <<'PY'
path = "/opt/pending-ui-installer-new/lib/actions/install.sh"
with open(path, "r", encoding="utf-8") as f:
    text = f.read()

target = 'node backend/bootstrap-admin.js'
patch = '''python3 -c '
import os
p="/opt/pending-ui/backend/bootstrap-admin.js"
if os.path.isfile(p):
    t=open(p,encoding="utf-8").read()
    o="  const password = await askHidden(\x27New admin password (hidden): \x27);\\n  const confirmPassword = await askHidden(\x27Confirm password (hidden): \x27);\\n\\n  if (password.length < 8 || password.length > 128) {\\n    throw new Error(\x27Password must be 8-128 characters.\x27);\\n  }"
    n="  const password = await askHidden(\x27New admin password (min 8 chars, hidden): \x27);\\n  if (password.length < 8 || password.length > 128) {\\n    throw new Error(\x27ERROR: Password must be at least 8 characters (8-128 characters).\x27);\\n  }\\n  const confirmPassword = await askHidden(\x27Confirm password (hidden): \x27);"
    if o in t:
        open(p,"w",encoding="utf-8").write(t.replace(o,n))
' 2>/dev/null || true; node backend/bootstrap-admin.js'''

if target in text and 'min 8 chars' not in text:
    text = text.replace(target, patch)
    with open(path, "w", encoding="utf-8") as f:
        f.write(text)
PY
  fi
}

# ==========================================================
# 2. Restore custom Protocol files from local backup if found
# ==========================================================
restore_custom_protocols() {
  local BACKUP_TAR=""
  BACKUP_TAR=$(ls -t /root/pending-ui-full-backup-*.tar.gz /root/pending-ui-final-backup-*.tar.gz 2>/dev/null | head -n 1 || true)
  if [[ -n "$BACKUP_TAR" && -d "/opt/pending-ui/backend" ]]; then
    echo "[Protocols] Restoring custom backend files from $BACKUP_TAR..."
    mkdir -p /root/pui-proto-tmp
    tar -xzf "$BACKUP_TAR" -C /root/pui-proto-tmp
    cp -a /root/pui-proto-tmp/pending-ui/backend/* /opt/pending-ui/backend/
    rm -rf /root/pui-proto-tmp
  fi
}

# ==========================================================
# 3. Pending UI - CSP-Compliant Dark Mode Setup
# ==========================================================
apply_pending_ui_darkmode() {
  local APP_DIR="/opt/pending-ui/frontend"
  local HTML_PATH="${APP_DIR}/index.html"
  local CSS_PATH="${APP_DIR}/style.css"
  local THEME_JS="${APP_DIR}/theme.js"

  if [[ ! -f "$HTML_PATH" || ! -f "$CSS_PATH" ]]; then
    return 0
  fi

  echo "[DarkMode] Applying CSP-compliant Dark Mode..."
  cat <<'JSEOF' > "$THEME_JS"
(function () {
  function applyTheme(mode) {
    var dark = mode === 'dark';
    document.documentElement.classList.toggle('dark-mode', dark);
    document.body.classList.toggle('dark-mode', dark);
    try {
      localStorage.setItem('pending_ui_theme', dark ? 'dark' : 'light');
    } catch (e) {}
    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.textContent = dark ? '☀️ Light' : '🌙 Dark';
    }
  }

  function init() {
    var saved = 'light';
    try {
      saved = localStorage.getItem('pending_ui_theme') || 'light';
    } catch (e) {}
    applyTheme(saved);

    var btn = document.getElementById('themeToggleBtn');
    if (btn) {
      btn.addEventListener('click', function () {
        var isDark = document.body.classList.contains('dark-mode');
        applyTheme(isDark ? 'light' : 'dark');
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
JSEOF

  python3 - <<'PY'
import re

css_path = "/opt/pending-ui/frontend/style.css"
with open(css_path, "r", encoding="utf-8") as f:
    css = f.read()

for marker in ["/* Independent sidebar scroll */", "/* PENDING_UI_DARK_MODE */"]:
    if marker in css:
        css = css.split(marker)[0].rstrip() + "\n"

dark_css = """
/* PENDING_UI_DARK_MODE */
#themeToggleBtn {
  border: 1px solid #cbd5e1;
  background: #f8fafc;
  color: #0f172a;
  font-size: 12px;
  font-weight: 600;
  padding: 7px 12px;
  border-radius: 20px;
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

html.dark-mode,
body.dark-mode,
body.dark-mode .app,
body.dark-mode .main,
body.dark-mode .content,
body.dark-mode .login-wrap {
  background: #0b1120 !important;
  color: #f1f5f9 !important;
}

body.dark-mode .sidebar {
  background: #0f172a !important;
  border-right: 1px solid #1e293b !important;
  color: #f1f5f9 !important;
}
body.dark-mode .topbar {
  background: #0f172a !important;
  border-bottom: 1px solid #1e293b !important;
  color: #f8fafc !important;
  position: relative;
  z-index: 20;
}
body.dark-mode .sidebar-bottom { border-top-color: #1e293b !important; }
body.dark-mode .nav { color: #cbd5e1 !important; background: transparent !important; }
body.dark-mode .nav:hover { background: #1e293b !important; color: #f8fafc !important; }
body.dark-mode .nav.active { background: #1e293b !important; color: #38bdf8 !important; box-shadow: none !important; }
body.dark-mode .logout { background: #1e293b !important; color: #f87171 !important; border: 1px solid #334155 !important; }
body.dark-mode .status { background: #064e3b !important; color: #6ee7b7 !important; }
body.dark-mode #themeToggleBtn { background: #1e293b !important; color: #f8fafc !important; border-color: #334155 !important; }

body.dark-mode .content div[class*="card"],
body.dark-mode .content div[class*="stat"],
body.dark-mode .content div[class*="box"],
body.dark-mode .content div[class*="panel"],
body.dark-mode .content div[class*="wrap"],
body.dark-mode .content section > div,
body.dark-mode .content .welcome,
body.dark-mode .login-card,
body.dark-mode .card,
body.dark-mode .panel,
body.dark-mode .stat-card,
body.dark-mode .modal,
body.dark-mode .modal-card,
body.dark-mode .modal-content,
body.dark-mode .table-wrap,
body.dark-mode table,
body.dark-mode .toolbar,
body.dark-mode .filters {
  background-color: #111827 !important;
  background: #111827 !important;
  color: #f1f5f9 !important;
  border-color: #1e293b !important;
}

body.dark-mode .content .grid > div,
body.dark-mode .content .stats > div,
body.dark-mode .content .cards > div {
  background: #111827 !important;
  border: 1px solid #1e293b !important;
  color: #f1f5f9 !important;
}

body.dark-mode thead,
body.dark-mode th {
  background: #1e293b !important;
  color: #f8fafc !important;
  border-color: #334155 !important;
}
body.dark-mode td {
  background: #111827 !important;
  color: #e2e8f0 !important;
  border-color: #1e293b !important;
}
body.dark-mode tr:hover td {
  background: #1a2436 !important;
}

body.dark-mode h1,
body.dark-mode h2,
body.dark-mode h3,
body.dark-mode h4,
body.dark-mode b,
body.dark-mode strong,
body.dark-mode label,
body.dark-mode p,
body.dark-mode li,
body.dark-mode span:not(.status) {
  color: #e2e8f0 !important;
}
body.dark-mode .muted,
body.dark-mode .menu-label,
body.dark-mode .admin-label,
body.dark-mode .topbar small,
body.dark-mode small {
  color: #94a3b8 !important;
}

body.dark-mode input,
body.dark-mode select,
body.dark-mode textarea {
  background: #0f172a !important;
  color: #f8fafc !important;
  border: 1px solid #334155 !important;
}

body.dark-mode button:not(.primary):not(.nav):not(.logout):not(#themeToggleBtn) {
  background: #1e293b !important;
  color: #f1f5f9 !important;
  border: 1px solid #334155 !important;
}
body.dark-mode button.primary {
  background: #1876c9 !important;
  color: #ffffff !important;
}

@media (max-width: 768px) {
  .content { padding: 16px !important; }
  .welcome { padding-top: 8px !important; }
}
"""

with open(css_path, "w", encoding="utf-8") as f:
    f.write(css + dark_css)

html_path = "/opt/pending-ui/frontend/index.html"
with open(html_path, "r", encoding="utf-8") as f:
    html = f.read()

html = re.sub(r'<button[^>]*id="themeToggleBtn"[^>]*>.*?</button>\s*', '', html, flags=re.S)
html = re.sub(r'<style[^>]*id="pendingThemeStyle"[^>]*>.*?</style>\s*', '', html, flags=re.S)
html = re.sub(r'<script[^>]*id="pendingThemeScript"[^>]*>.*?</script>\s*', '', html, flags=re.S)
html = re.sub(r'<script[^>]*src="/theme\.js[^"]*"[^>]*></script>\s*', '', html, flags=re.S)

target = '<span class="status"><i></i> Panel Online</span>'
btn_html = '<button id="themeToggleBtn" type="button">🌙 Dark</button>'
if target in html:
    html = html.replace(target, target + "\n      " + btn_html, 1)

if "</body>" in html:
    html = html.replace("</body>", '<script src="/theme.js?v=darkfix2"></script>\n</body>', 1)

html = re.sub(r'style\.css\?v=[^"]*', 'style.css?v=darkfix2', html)

with open(html_path, "w", encoding="utf-8") as f:
    f.write(html)
PY

  systemctl restart pending-ui 2>/dev/null || true
}

patch_password_prompt
"$INSTALL_DIR/bin/menu.sh"
restore_custom_protocols
apply_pending_ui_darkmode
