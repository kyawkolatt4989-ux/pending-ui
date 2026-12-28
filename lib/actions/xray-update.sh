#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"

require_root

echo "======================================"
echo "   Pending UI - Xray Install / Update"
echo "======================================"
echo

if command -v xray >/dev/null 2>&1; then
  echo "Current Xray version:"
  xray version | head -n 1 || true
else
  echo "Xray is not installed yet."
fi

echo
echo "Installing / Updating Xray-core from official script..."
bash -c "$(curl -fsSL https://github.com/XTLS/Xray-install/raw/main/install-release.sh)" @ install

systemctl enable --now xray 2>/dev/null || true

echo
if command -v xray >/dev/null 2>&1; then
  echo "Updated Xray version:"
  xray version | head -n 1 || true
fi
echo "Xray installation/update complete!"
