#!/usr/bin/env bash
set -Eeuo pipefail

INSTALLER_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

source "$INSTALLER_ROOT/config/defaults.conf"
source "$INSTALLER_ROOT/config/repository.conf"

log() {
  printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S')" "$*"
}

die() {
  printf '[ERROR] %s\n' "$*" >&2
  exit 1
}

require_root() {
  [[ "$EUID" -eq 0 ]] || die "Please run as root."
}

service_exists() {
  systemctl cat "$1.service" >/dev/null 2>&1
}

service_is_active() {
  systemctl is-active --quiet "$1.service"
}

health_check() {
  local url="${1:-$HEALTH_URL}"
  curl -fsS --max-time 10 "$url" >/dev/null
}

confirm() {
  local prompt="${1:-Continue?}"
  local answer
  read -r -p "$prompt [y/N]: " answer
  [[ "$answer" == "y" || "$answer" == "Y" ]]
}

version_dir() {
  local version="${1:-}"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][A-Za-z0-9.-]+)?$ ]] ||
    die "Invalid version format: $version"
  printf '%s/%s' "$RELEASE_DIR" "$version"
}
