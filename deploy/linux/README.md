# Web Bookmarks on a Linux VPS

Rebuild runbook for the OVHcloud VPS test. Run it on a fresh Ubuntu 26.04 or 24.04 image. Target: under 1 hour from reinstall to healthy.

Nothing here stores secrets. The Tailscale auth key, tunnel credentials and Access audience tag are supplied at run time.

## Before you start

- The Tailscale policy has `tag:cloud`, and the auth key is tagged and pre-approved. Remove the old `headlonglabs-vps` machine from the Tailscale admin console first, so the new install gets the same name.
- You have a release tarball built on the laptop: `deploy\Build-WebBookmarksRelease.ps1`, then `tar -czf web-bookmarks-<commit>.tar.gz -C <output> .`
- You have a SQLite file to restore: the latest home backup pull, or a migration-tool `snapshot-sqlite` copy.
- When reinstalling in the OVH control panel, select the laptop SSH key (`id_ed25519.pub`).
- The fresh image expires the `ubuntu` password. Log in once interactively (`ssh ubuntu@<public ip>`), enter the password OVH sent for this install, and set a new one. That password is also the OVH console fallback. If the emailed password fails, use Reset password in the OVH control panel.

## Steps

1. Copy the tarball and database file to the server: `scp web-bookmarks-*.tar.gz web-bookmarks.db ubuntu@<ip>:`
2. Unpack a working copy of the scripts: `mkdir rel && tar -xzf web-bookmarks-*.tar.gz -C rel`
3. `sudo rel/deploy/linux/bootstrap.sh base`. Keep this session open and test a second SSH login.
4. `sudo rel/deploy/linux/bootstrap.sh tailscale` (interactive: `ssh -t`). It joins as `headlonglabs-vps`. From the laptop, prove `ssh ubuntu@headlonglabs-vps.tail8ad282.ts.net`.
5. `sudo rel/deploy/linux/bootstrap.sh firewall --tailscale-ssh-verified`. From outside the tailnet, confirm public SSH is refused on IPv4 and IPv6.
6. `sudo rel/deploy/linux/bootstrap.sh app`
7. `sudo rel/deploy/linux/bootstrap.sh release web-bookmarks-<commit>.tar.gz`
8. `sudo rel/deploy/linux/bootstrap.sh restore-db web-bookmarks.db`. This sets WAL, checks integrity, starts the service and waits for `/healthz`.
9. `sudo rel/deploy/linux/bootstrap.sh backup-access backup.pub health.pub` with the 2 public keys from jimbrownhome. Then re-pin the new host key on jimbrownhome by rerunning `deploy\home\Install-WebBookmarksVpsBackup.ps1` (it keeps the keys and backups).
10. Reconnect the existing tunnel from the laptop (PowerShell 7 outside VS Code): `pwsh -File deploy\home\Restore-WebBookmarksTunnel.ps1`. It fetches the tunnel token, installs cloudflared and deletes the credentials copies. Tunnel ID and DNS stay the same.
11. `sudo tailscale serve --bg --https=8792 http://127.0.0.1:8792`
12. `sudo rel/deploy/linux/bootstrap.sh verify`, then run the smoke test if Node 22.13+ is installed: `node /opt/web-bookmarks/current/deploy/Test-WebBookmarksRelease.mjs --release /opt/web-bookmarks/current`

Rebuild test on 12/24/2026: 20 minutes from "reinstall finished" to verified (smoke test 24/24, Access, Tailscale Serve, home backup pull). The data restored was the last home backup, so anything changed after that pull was lost; that is the expected loss window.

## Operations

- Read-only during data moves: put `ReadOnly=true` in `/etc/web-bookmarks/app.env`, then run `systemctl restart web-bookmarks`.
- Logs: `journalctl -u web-bookmarks -f`
- Backups never copy the live file. The home pull runs `wb-snapshot.sh`, which streams a checked `VACUUM INTO` copy.

## Home backups and health (jimbrownhome)

`deploy/home` holds the Windows side. Everything lives in `C:\ProgramData\HeadlongLabs\WebBookmarksVps`, which only SYSTEM and Administrators can read.

- `\HeadlongLabs\WebBookmarksVps-Backup` runs hourly as SYSTEM. It pulls once after 04:00 Pacific, retries every hour until it gets a copy, checks it with `check-sqlite.mjs` (Node 22.13+), keeps 7 days and alerts if the newest good copy is older than 26 hours. Details are in `logs\backup.log` and `backup-state.json`.
- `\HeadlongLabs\WebBookmarksVps-Health` runs every 5 minutes. It appends each result to `logs\health.csv`, which is the uptime record, and alerts after 3 failures in a row and again on recovery.
- Install or repair with `Install-WebBookmarksVpsBackup.ps1 -Source <deploy\home> -HostKeyLine "headlonglabs-vps.tail8ad282.ts.net ssh-ed25519 <key>"`. Take the host key from `/etc/ssh/ssh_host_ed25519_key.pub` over an authenticated session. Then load the printed public keys on the server with `bootstrap.sh backup-access`.
- Alerts need `Set-WebBookmarksVpsAlertCredential.ps1`, run once from your own PowerShell 7 on the laptop. Until then, alerts are written to `logs\alerts.log` only.
- To restore, copy a backup, run `bootstrap.sh restore-db <file> --replace` on the server (it turns WAL back on), or `enable-wal` on Windows.
