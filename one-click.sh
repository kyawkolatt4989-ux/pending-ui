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
exec "$INSTALL_DIR/bin/menu.sh"
