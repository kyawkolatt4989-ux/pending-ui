# Pending UI Installer

Automated installer and management CLI for **Pending UI** (`pending`).

## System Requirements
- **OS:** Ubuntu 20.04 / 22.04 / 24.04 LTS (64-bit)
- **Access:** Root privileges (`sudo` or `root`)

## One-Click Installation
Run the following command on a fresh VPS:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/kyawkolatt4989-ux/pending-ui/main/one-click.sh)
```

During installation, you will be prompted to set a custom Panel Port (automatically allowed in `ufw`).

## Quick Usage
After installation, open the interactive management menu from anywhere using:

```bash
pending
```

## Management Menu Reference
```text
======================================
       PENDING UI INSTALLER
======================================

  1) Install
  2) Repair
  3) Update
  4) Rollback
  5) Backup
  6) Restore
  7) Uninstall
  8) System Updates
  9) Xray Update
 10) Panel Info & Settings (URL/Port/Admin/SSL/Backup/Bot)

  0) Exit
```

### Key Features
- **Repair (Option 2):** SQLite integrity check, CSP auto-patch, `logo.svg` restoration, and service health check.
- **Update (Option 3):** Automatic pre-update backup, release verification, CSP patch, and service restart.
- **Backup & Restore (Options 5 & 6):** Stores compressed backups in `/var/backups/pending-ui/` with interactive restore.

### Panel Info & Settings (Option 10)
Inside `pending` -> `10`:
- **1–7:** View Panel Info (URL/Port/Admin), Change Admin Username/Password, Change Port, Restart Panel, CSP Patch, View Panel/Bot Logs
- **8:** Setup Domain & SSL (HTTPS via Nginx + Certbot)
- **9:** Toggle Auto-Backup (Daily 3:00 AM, keeps last 7 days)
- **10:** Telegram Bot Settings (Bot Token & Admin Chat ID)

## License
MIT License

## Database & Clean Uninstall
- **Database location:** `/var/lib/pending-ui/panel.db` (stores panel settings, encrypted Telegram token, admin chat IDs, and users).
- **Config file:** `/etc/pending-ui-new/pending-ui.env`

To completely remove `pending-ui` and all stored data before a fresh reinstall:

```bash
systemctl stop pending-ui 2>/dev/null || true
systemctl disable pending-ui 2>/dev/null || true
rm -f /etc/systemd/system/pending-ui.service
rm -rf /opt/pending-ui /opt/pending-ui-installer-new /etc/pending-ui-new /var/lib/pending-ui
systemctl daemon-reload

## Database & Clean Uninstall
- **Database location:** `/var/lib/pending-ui/panel.db` (stores panel settings, encrypted Telegram token, admin chat IDs, and users).
- **Config file:** `/etc/pending-ui-new/pending-ui.env`

To completely remove `pending-ui` and all stored data before a fresh reinstall:

```bash
systemctl stop pending-ui 2>/dev/null || true
systemctl disable pending-ui 2>/dev/null || true
rm -f /etc/systemd/system/pending-ui.service
rm -rf /opt/pending-ui /opt/pending-ui-installer-new /etc/pending-ui-new /var/lib/pending-ui
systemctl daemon-reload
```
> **Note:** Running the clean uninstall removes `/var/lib/pending-ui/panel.db`. Back up the database first if you want to keep existing users or Telegram settings.
