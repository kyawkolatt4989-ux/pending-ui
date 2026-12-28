#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"
require_root
echo "Pending UI - System Update Check"
echo "Ubuntu: $(. /etc/os-release && echo "$VERSION_ID")"
echo "This action performs no package installation or OS upgrade."
apt-get -s upgrade
echo "Simulation only. No packages or services changed."
