#!/usr/bin/env bash
set -Eeuo pipefail

source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

create_backup() (
  require_root

  [[ -d "$APP_DIR" ]] || die "Installed app not found: $APP_DIR"
  [[ -d "$DATA_DIR" ]] || die "Data directory not found: $DATA_DIR"
  [[ -f "$DATA_DIR/panel.db" && ! -L "$DATA_DIR/panel.db" ]] || die "Database missing or unsafe (symlink/non-regular file)."
  [[ -f "$KEY_FILE" && ! -L "$KEY_FILE" ]] || die "Encryption key missing or unsafe (symlink/non-regular file): $KEY_FILE"
  [[ -d "$CONFIG_DIR" ]] || die "Config directory not found: $CONFIG_DIR"

  # Reject symlinks in persistent source/data/config paths.
  for dir in "$APP_DIR" "$DATA_DIR" "$CONFIG_DIR"; do
    [[ ! -L "$dir" ]] || die "Symlink directory rejected: $dir"
  done

  for dir in "$DATA_DIR" "$CONFIG_DIR"; do
    link="$(find "$dir" -type l -print -quit)"
    [[ -z "$link" ]] || die "Symlink found in persistent data: $link"
  done

  # App dependencies are recreated from package-lock.json after restore.
  link="$(find "$APP_DIR" -path "$APP_DIR/node_modules" -prune -o -type l -print -quit)"
  [[ -z "$link" ]] || die "Symlink found in application source: $link"

  backup_root='' work='' archive='' partial=''
  backup_root="$BACKUP_DIR/installer"

  install -d -m 700 "$backup_root"
  [[ ! -L "$backup_root" ]] || die "Backup directory must not be a symlink."

  work="$(mktemp -d "$backup_root/.backup-work.XXXXXX")"
  chmod 700 "$work"

  archive="$(mktemp "$backup_root/.pending-ui-$(date '+%Y%m%d-%H%M%S').XXXXXX.tar.gz")"
  partial="$archive.partial"

  cleanup() {
    local status="${1:-0}"
    trap - EXIT
    rm -rf -- "$work" || status=1
    [[ ! -e "$partial" ]] || rm -f -- "$partial" || status=1
    if [[ "$status" -ne 0 && -e "$archive" ]]; then
      rm -f -- "$archive" || true
    fi
    return "$status"
  }

  backup_exit_cleanup() {
    local status=$?
    cleanup "$status"
    exit "$status"
  }
  trap backup_exit_cleanup EXIT

  install -d -m 700 \
    "$work/app" "$work/data" "$work/config" "$work/systemd"

  log "Copying application source (excluding node_modules)..."
  tar -C "$APP_DIR" --exclude='./node_modules' -cf - . |
    tar -C "$work/app" -xf -

  log "Copying non-database data files..."
  tar -C "$DATA_DIR" \
    --exclude='./panel.db' \
    --exclude='./panel.db-wal' \
    --exclude='./panel.db-shm' \
    -cf - . | tar -C "$work/data" -xf -

  log "Creating consistent SQLite snapshot..."
  node - "$DATA_DIR/panel.db" "$work/data/panel.db" <<'NODE'
const { DatabaseSync, backup } = require('node:sqlite');
const [source, destination] = process.argv.slice(2);

(async () => {
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    await backup(db, destination);
  } finally {
    db.close();
  }

  const check = new DatabaseSync(destination, { readOnly: true });
  try {
    const result = check.prepare('PRAGMA integrity_check').get();
    if (result.integrity_check !== 'ok') {
      throw new Error('SQLite integrity check failed');
    }
  } finally {
    check.close();
  }
})().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
NODE

  log "Copying isolated configuration and encryption key..."
  cp -a "$CONFIG_DIR/." "$work/config/"
  install -m 600 "$KEY_FILE" "$work/config/encryption.key"

  for service in "$PANEL_SERVICE" "$BOT_SERVICE"; do
    unit="/etc/systemd/system/$service.service"
    if [[ -f "$unit" && ! -L "$unit" ]]; then
      cp -a "$unit" "$work/systemd/"
    fi
  done

  cat > "$work/backup-info.txt" <<INFO
Application: $APP_NAME
Created: $(date -Is)
App directory: $APP_DIR
Data directory: $DATA_DIR
Config directory: $CONFIG_DIR
Panel service: $PANEL_SERVICE
Bot service: $BOT_SERVICE
Database: data/panel.db
INFO

  chmod 600 "$work/data/panel.db" "$work/config/encryption.key"

  log "Creating archive..."
  tar -czf "$partial" -C "$work" .
  chmod 600 "$partial"

  gzip -t "$partial"
  tar -tzf "$partial" >/dev/null

  mv -- "$partial" "$archive"

  log "Backup created and archive integrity passed."
  printf 'Backup: %s\n' "$archive"
  printf 'Size: %s\n' "$(du -h "$archive" | awk '{print $1}')"
  cleanup 0
)

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  create_backup
fi
