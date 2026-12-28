#!/usr/bin/env bash
set -Eeuo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

VERIFY_TEMP=""

verify_backup() {
  local archive="${1:-}"
  [[ -n "$archive" ]] || die "Usage: verify-backup.sh /path/to/backup.tar.gz"
  [[ -f "$archive" && ! -L "$archive" ]] || die "Backup file missing or unsafe."

  VERIFY_TEMP="$(mktemp -d)"
  chmod 700 "$VERIFY_TEMP"

  cleanup() {
    if [[ -n "${VERIFY_TEMP:-}" ]]; then
      rm -rf -- "$VERIFY_TEMP"
      VERIFY_TEMP=""
    fi
  }
  trap cleanup EXIT

  log "Checking archive paths and file types..."

  python3 - "$archive" "$VERIFY_TEMP/panel.db" <<'PY'
import sys
import tarfile
import os
import shutil

archive, db_output = sys.argv[1:3]

required = {
    "app/backend/server.js",
    "data/panel.db",
    "config/encryption.key",
    "backup-info.txt",
}

seen = set()

try:
    with tarfile.open(archive, "r:gz") as tf:
        for member in tf.getmembers():
            name = member.name

            if not name or name.startswith("/"):
                raise ValueError(f"Unsafe archive path: {name!r}")

            normalized = name
            while normalized.startswith("./"):
                normalized = normalized[2:]

            if normalized in ("", "."):
                if not member.isdir():
                    raise ValueError(f"Unsafe archive path: {name!r}")
                continue

            parts = normalized.split("/")
            if any(part in ("", ".", "..") for part in parts):
                raise ValueError(f"Unsafe archive path: {name!r}")

            if normalized in seen:
                raise ValueError(f"Duplicate archive entry: {normalized}")
            seen.add(normalized)

            if not (member.isfile() or member.isdir()):
                raise ValueError(f"Unsupported archive entry type: {normalized}")

            if member.isfile() and normalized == "data/panel.db":
                source = tf.extractfile(member)
                if source is None:
                    raise ValueError("Cannot read database snapshot")
                with source, open(db_output, "xb") as destination:
                    shutil.copyfileobj(source, destination)

        missing = required - seen
        if missing:
            raise ValueError("Required archive entries missing: " + ", ".join(sorted(missing)))

except Exception as exc:
    print(f"ARCHIVE REJECTED: {exc}", file=sys.stderr)
    sys.exit(1)

print("PASS: Archive paths, entry types and required files")
PY

  log "Checking SQLite database integrity..."
  node - "$VERIFY_TEMP/panel.db" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
try {
  const result = db.prepare('PRAGMA integrity_check').get();
  if (result.integrity_check !== 'ok') {
    throw new Error('SQLite integrity check failed');
  }
  console.log('PASS: SQLite integrity_check');
} finally {
  db.close();
}
NODE

  log "Backup verification passed."
  sha256sum -- "$archive"
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  verify_backup "${1:-}"
fi
