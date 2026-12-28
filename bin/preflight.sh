#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
source "$ROOT_DIR/config/defaults.conf"

PASS=0
FAIL=0

ok() {
  printf '  [OK]   %s\n' "$1"
  PASS=$((PASS + 1))
}

bad() {
  printf '  [FAIL] %s\n' "$1"
  FAIL=$((FAIL + 1))
}

printf '\n=== %s Installer Preflight ===\n\n' "$APP_NAME"

if [[ "${EUID}" -eq 0 ]]; then
  ok "Running as root"
else
  bad "Run installer as root"
fi

if [[ -r /etc/os-release ]]; then
  . /etc/os-release
  if [[ "${ID:-}" == "ubuntu" && " $SUPPORTED_UBUNTU " == *" ${VERSION_ID:-} "* ]]; then
    ok "Supported OS: Ubuntu ${VERSION_ID}"
  else
    bad "Unsupported OS: ${PRETTY_NAME:-unknown}"
  fi
else
  bad "Cannot identify operating system"
fi

case "$(uname -m)" in
  x86_64|aarch64) ok "Supported architecture: $(uname -m)" ;;
  *) bad "Unsupported architecture: $(uname -m)" ;;
esac

for cmd in node npm git curl tar sha256sum systemctl; do
  if command -v "$cmd" >/dev/null 2>&1; then
    ok "Command available: $cmd"
  else
    bad "Missing command: $cmd"
  fi
done

if command -v node >/dev/null 2>&1; then
  NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
  if [[ "$NODE_MAJOR" =~ ^[0-9]+$ ]] && (( NODE_MAJOR >= MIN_NODE_MAJOR )); then
    ok "Node.js version: $(node --version)"
  else
    bad "Node.js ${MIN_NODE_MAJOR}+ required"
  fi

  if node -e "require('node:sqlite')" >/dev/null 2>&1; then
    ok "Node.js built-in SQLite available"
  else
    bad "Node.js built-in SQLite unavailable"
  fi
fi

AVAILABLE_KB="$(df -Pk "$ROOT_DIR" | awk 'NR==2 {print $4}')"
if [[ "$AVAILABLE_KB" =~ ^[0-9]+$ ]] && (( AVAILABLE_KB >= 2097152 )); then
  ok "Free disk space: $(df -h "$ROOT_DIR" | awk 'NR==2 {print $4}')"
else
  bad "At least 2 GB free disk space required"
fi

if command -v systemctl >/dev/null 2>&1 && systemctl is-system-running >/dev/null 2>&1; then
  ok "systemd is running"
else
  printf '  [WARN] systemd is not fully running (continuing checks)\n'
fi

printf '\nResults: %s passed, %s failed\n' "$PASS" "$FAIL"

if (( FAIL > 0 )); then
  exit 1
fi

printf 'Preflight checks passed.\n'
