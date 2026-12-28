#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
source "$ROOT/lib/common.sh"
source "$ROOT/lib/release.sh"

require_root
echo "Pending UI - Safe Update"
echo "------------------------"

[[ -d "$APP_DIR" ]] || die "Pending UI is not installed. Update cancelled."
[[ -d "$RELEASE_DIR" && ! -L "$RELEASE_DIR" ]] || die "Release directory missing or unsafe."

shopt -s nullglob
archives=("$RELEASE_DIR"/pending-ui-*.tar.gz)
shopt -u nullglob

((${#archives[@]} > 0)) || die "No release archive found. Update safely blocked."

archive="${archives[-1]}"
checksum="${archive}.sha256"
signature="${archive}.asc"

verify_release "$archive" "$checksum" "$signature"

die "Release verified, but deployment is disabled until the signed release package layout and deployment transaction are finalized. No files or services changed."
