#!/usr/bin/env bash
set -Eeuo pipefail
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/common.sh"

restore_backup() {
  require_root
  local archive="${1:-}"
  [[ -n "$archive" && -f "$archive" && ! -L "$archive" ]] || die "Usage: restore.sh /path/to/backup.tar.gz"
  "$INSTALLER_ROOT/lib/verify-backup.sh" "$archive"

  local service
  for service in "$PANEL_SERVICE" "$BOT_SERVICE"; do
    systemctl is-active --quiet "$service.service" && die "Stop new service first: $service.service"
  done

  local targets=("$APP_DIR" "$DATA_DIR" "$CONFIG_DIR")
  local sources=(app data config)
  local work="" committed=0 transaction_started=0
  local -a stages=() backups=() had_old=() installed=()

  rollback_partial() {
    local j target backup failed=0 can_restore
    for ((j=${#targets[@]}-1; j>=0; j--)); do
      target="${targets[$j]}"
      backup="${backups[$j]:-}"
      can_restore=1

      if [[ "${installed[$j]:-0}" == 1 && ( -e "$target" || -L "$target" ) ]]; then
        if rm -rf -- "$target"; then
          log "Rollback: removed incomplete target: $target"
        else
          log "CRITICAL: Could not remove incomplete target: $target"
          failed=1
          can_restore=0
        fi
      fi

      if [[ "${had_old[$j]:-0}" == 1 && ( -e "$backup" || -L "$backup" ) ]]; then
        if [[ "$can_restore" == 1 ]]; then
          if mv -- "$backup" "$target"; then
            log "Rollback: restored previous target: $target"
          else
            log "CRITICAL: Could not restore previous target: $target"
            log "Previous copy remains at: $backup"
            failed=1
          fi
        else
          log "CRITICAL: Previous copy preserved at: $backup"
          failed=1
        fi
      fi
    done
    return "$failed"
  }

  cleanup() {
    local status=$?
    local p b
    trap - EXIT INT TERM
    set +e

    if [[ "$transaction_started" == 1 && "$committed" == 0 ]]; then
      log "Restore failed; attempting rollback..."
      if ! rollback_partial; then
        log "CRITICAL: Rollback was incomplete. Inspect the preserved paths before retrying."
        status=1
      fi
    fi

    for p in "${stages[@]:-}"; do
      if [[ -n "$p" && ( -e "$p" || -L "$p" ) ]]; then
        rm -rf -- "$p" || { log "WARNING: Could not clean stage: $p"; status=1; }
      fi
    done

    if [[ -n "$work" && ( -e "$work" || -L "$work" ) ]]; then
      rm -rf -- "$work" || { log "WARNING: Could not clean temporary directory: $work"; status=1; }
    fi

    if [[ "$committed" == 1 ]]; then
      for b in "${backups[@]:-}"; do
        if [[ -n "$b" && ( -e "$b" || -L "$b" ) ]]; then
          rm -rf -- "$b" || { log "WARNING: Previous copy remains at: $b"; status=1; }
        fi
      done
    fi

    exit "$status"
  }
  trap cleanup EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM

  restore_tmp="${PENDING_UI_RESTORE_TMPDIR:-/opt}"
  [[ -d "$restore_tmp" && ! -L "$restore_tmp" ]] || die "Restore temp directory missing or unsafe: $restore_tmp"
  work="$(mktemp -d "$restore_tmp/.pending-ui-restore.XXXXXX")"
  chmod 700 "$work"
  log "Extracting verified backup..."
  tar -xzf "$archive" -C "$work" ./app ./data ./config

  [[ -f "$work/app/backend/server.js" && ! -L "$work/app/backend/server.js" ]] || die "App source missing or unsafe."
  [[ -f "$work/data/panel.db" && ! -L "$work/data/panel.db" ]] || die "Database missing or unsafe."
  [[ -f "$work/config/encryption.key" && ! -L "$work/config/encryption.key" ]] || die "Encryption key missing or unsafe."

  node - "$work/data/panel.db" <<'NODE'
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[2], { readOnly: true });
const result = db.prepare('PRAGMA integrity_check').get();
db.close();
if (!result || result.integrity_check !== 'ok') process.exit(1);
console.log('PASS: Restore database integrity');
NODE

  chmod 600 "$work/data/panel.db" "$work/config/encryption.key"
  chmod 700 "$work/data" "$work/config"

  printf '\nRestore targets:\n'
  printf ' App:    %s\n Data:   %s\n Config: %s\n' "$APP_DIR" "$DATA_DIR" "$CONFIG_DIR"
  printf '\nNo systemd, Xray, Nginx, firewall, or old-panel changes.\n'
  read -r -p 'Type RESTORE to continue: ' answer
  [[ "$answer" == RESTORE ]] || die "Restore cancelled."

  local i target parent stage backup
  for i in 0 1 2; do
    target="${targets[$i]}"
    parent="$(dirname "$target")"
    [[ -d "$parent" && ! -L "$parent" ]] || die "Target parent missing or unsafe: $parent"
    [[ ! -L "$target" ]] || die "Target is a symlink: $target"
    stage="$(mktemp -d "$parent/.pending-ui-stage.XXXXXX")"
    backup="$parent/.pending-ui-old.$$.${i}"
    [[ ! -e "$backup" ]] || die "Backup path already exists: $backup"
    cp -a "$work/${sources[$i]}/." "$stage/"
    stages[$i]="$stage"
    backups[$i]="$backup"
    had_old[$i]=0
    installed[$i]=0
  done

  transaction_started=1
  log "Applying restore transaction..."
  for i in 0 1 2; do
    target="${targets[$i]}"
    stage="${stages[$i]}"
    backup="${backups[$i]}"
    if [[ -e "$target" ]]; then
      [[ -d "$target" && ! -L "$target" ]] || die "Existing target is not a safe directory: $target"
      had_old[$i]=1
      mv -- "$target" "$backup"
    fi
    installed[$i]=1
    mv -- "$stage" "$target"
  done

  committed=1
  log "Restore committed successfully."
  log "Previous target copies are being cleaned up."
  log "Services were not started. No Xray/Nginx/firewall changes were made."
  trap - EXIT INT TERM
  cleanup
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  restore_backup "$@"
fi
