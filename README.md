# Pending UI Installer

One-click installer for **Pending UI** web panel, **Telegram Sales Bot**, and **Xray-core**.

## One-Click Installation

Run this command as `root` on your Ubuntu VPS:

```bash
bash <(curl -fsSL [https://raw.githubusercontent.com/kyawkolatt4989-ux/pending-ui/main/one-click.sh](https://raw.githubusercontent.com/kyawkolatt4989-ux/pending-ui/main/one-click.sh))
```

## Features

- Verified release archive (SHA256 + GPG signature)
- Auto-generates `SESSION_SECRET` and configures isolated directories
- Choice of **Domain (Nginx reverse proxy + Certbot SSL)** or **Direct VPS IP**
- Auto-installs **Xray-core** if missing
- Enables **Pending UI** (`pending-ui.service`) and **Telegram Sales Bot** (`pending-ui-bot.service`)

## Useful Commands

```bash
systemctl status pending-ui
systemctl status pending-ui-bot
curl -s [http://127.0.0.1:3001/api/health](http://127.0.0.1:3001/api/health)
```

## System Requirements

- **OS:** Ubuntu 20.04 LTS, Ubuntu 22.04 LTS, or Ubuntu 24.04 LTS (64-bit / `x86_64`) — *Ubuntu 22.04 / 24.04 LTS recommended*
- **User:** `root` access
- **Resources:** Minimum 1 vCPU, 512 MB RAM, 5 GB free disk space
