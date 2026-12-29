#!/usr/bin/env bash
set -Eeuo pipefail
[[ "${EUID}" -eq 0 ]] || { echo "Please run as root (sudo -i)"; exit 1; }
REPO_OWNER="kyawkolatt4989-ux"; REPO_NAME="pending-ui"; BRANCH="main"; INSTALL_DIR="/opt/pending-ui-installer-new"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y >/dev/null 2>&1 && apt-get install -y curl git tar ca-certificates gnupg >/dev/null 2>&1
if [ -d "$INSTALL_DIR/.git" ]; then git -C "$INSTALL_DIR" fetch origin "$BRANCH" && git -C "$INSTALL_DIR" reset --hard "origin/$BRANCH"
else git clone --depth 1 -b "$BRANCH" "https://github.com/${REPO_OWNER}/${REPO_NAME}.git" "$INSTALL_DIR"; fi
chmod +x "$INSTALL_DIR/bin/menu.sh" "$INSTALL_DIR/lib/actions/"*.sh 2>/dev/null || true
"$INSTALL_DIR/bin/menu.sh"
[ -d /opt/pending-ui/backend ] && [ -d "$INSTALL_DIR/custom/backend" ] && cp -a "$INSTALL_DIR/custom/backend/." /opt/pending-ui/backend/ || true
[ -d /opt/pending-ui/frontend ] && [ -d "$INSTALL_DIR/custom/frontend" ] && cp -a "$INSTALL_DIR/custom/frontend/." /opt/pending-ui/frontend/ || true
systemctl restart pending-ui 2>/dev/null || true
