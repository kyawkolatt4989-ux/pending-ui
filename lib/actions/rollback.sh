#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"
require_root
echo "Pending UI - Safe Rollback"
echo "--------------------------"
[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Rollback cancelled."
die "Rollback execution is disabled until a verified production backup is explicitly selected. No files or services changed."
