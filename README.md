# Pending UI Installer

One-click installer for **Pending UI** web panel, **Telegram Sales Bot**, and **Xray-core**.

## System Requirements

- **OS:** Ubuntu 20.04 LTS, Ubuntu 22.04 LTS, or Ubuntu 24.04 LTS (64-bit / x86_64) - *Ubuntu 22.04 / 24.04 LTS recommended*
- **User:** root access
- **Resources:** Minimum 1 vCPU, 512 MB RAM, 5 GB free disk space

## One-Click Installation

Run this command as root on your Ubuntu VPS:

```bash
bash <(curl -fsSL https://raw.githubusercontent.com/kyawkolatt4989-ux/pending-ui/main/one-click.sh)
```

## Management Menu

After installation, open the interactive installer and management menu anytime from your terminal:

```bash
pending
```

### Menu Features
- **1) Install** - Fresh installation with CSP patch, logo.svg setup, and admin creation
- **2) Repair / 3) Update / 4) Rollback / 7) Uninstall** - Manage panel lifecycle
- **5) Backup & 6) Restore** - Backup and restore panel data
- **8) System Updates & 9) Xray Update** - Keep the server and Xray-core updated
- **10) Panel Info & Settings** - View panel URL, port, and status; change admin username/password or panel port; restart services; patch CSP; and view logs

## Features

- Verified release archive (SHA256 + GPG signature)
- Auto-generates SESSION_SECRET and configures isolated directories
- Choice of **Domain (Nginx reverse proxy + Certbot SSL)** or **Direct VPS IP**
- Auto-installs **Xray-core** if missing
- Enables **Pending UI** (pending-ui.service) and **Telegram Sales Bot** (pending-ui-bot.service)

## Useful Commands

```bash
pending
systemctl status pending-ui
systemctl status pending-ui-bot
curl -s http://127.0.0.1:3001/api/health
```
