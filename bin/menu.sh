#!/usr/bin/env bash
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/.." && pwd)"

while true; do
  clear
  echo "======================================"
  echo "       PENDING UI INSTALLER"
  echo "======================================"
  echo
  echo "  1) Install"
  echo "  2) Repair"
  echo "  3) Update"
  echo "  4) Rollback"
  echo "  5) Backup"
  echo "  6) Restore"
  echo "  7) Uninstall"
  echo "  8) System Updates"
  echo "  9) Xray Update"
  echo " 10) Panel Info & Settings (URL/Port/Admin/SSL/Backup/Bot)"
  echo
  echo "  0) Exit"
  echo
  read -r -p "Select option [0-10]: " choice

  case "$choice" in
    1) action="install" ;;
    2) action="repair" ;;
    3) action="update" ;;
    4) action="rollback" ;;
    5) action="backup" ;;
    6) action="restore" ;;
    7) action="uninstall" ;;
    8) action="system-update" ;;
    9) action="xray-update" ;;
    10) action="manage" ;;
    0) echo "Goodbye."; exit 0 ;;
    *) echo "Invalid option."; sleep 1; continue ;;
  esac

  script="$ROOT/lib/actions/$action.sh"

  if [[ -x "$script" ]]; then
    "$script"
  else
    echo
    echo "[$action] is not implemented yet."
  fi

  echo
  read -r -p "Press Enter to return to menu..." _
done
