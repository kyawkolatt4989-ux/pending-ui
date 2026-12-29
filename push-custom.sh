#!/usr/bin/env bash
set -Eeuo pipefail
MSG="${1:-Sync custom protocol, theme, and bootstrap-admin}"
R="/opt/pending-ui-repo"
mkdir -p "$R/custom/backend" "$R/custom/frontend"
[ -d /opt/pending-ui/backend ] && find /opt/pending-ui/backend -maxdepth 1 -type f -name "*.js" -exec cp -f {} "$R/custom/backend/" \;
[ -d /opt/pending-ui/frontend ] && cp -a /opt/pending-ui/frontend/. "$R/custom/frontend/" 2>/dev/null || true
cd "$R" && git add -A && (git diff --cached --quiet || git commit -m "$MSG") && git pull --rebase origin main && git push origin main
echo "PUSH_CUSTOM_OK"
