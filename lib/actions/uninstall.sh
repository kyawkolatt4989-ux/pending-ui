#!/usr/bin/env bash
set -Eeuo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"
require_root
echo "Pending UI - Safe Uninstall Check"
[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Nothing to uninstall."
die "Uninstall is disabled until backup verification and explicit removal approval. No files or services changed."
