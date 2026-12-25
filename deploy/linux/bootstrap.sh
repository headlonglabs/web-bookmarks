#!/bin/bash
# Web Bookmarks VPS bootstrap. Idempotent steps, run as root from an unpacked release:
#   sudo deploy/linux/bootstrap.sh <step> [args]
# Order on a fresh server: base -> tailscale -> (prove SSH over Tailscale) -> firewall
#   -> app -> release -> restore-db -> backup-access -> cloudflared -> verify
# Secrets (Tailscale auth key, tunnel credentials) are read at run time and never stored in the repo.
set -euo pipefail

here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
svc=webbookmarks
ops=wbops
lib=/usr/local/lib/web-bookmarks
data=/var/lib/web-bookmarks
db=$data/web-bookmarks.db
releases=/opt/web-bookmarks/releases
admin=${ADMIN_USER:-ubuntu}

die() { echo "error: $*" >&2; exit 1; }
[ "$(id -u)" -eq 0 ] || die "run as root (sudo)"

step_base() {
    export DEBIAN_FRONTEND=noninteractive
    apt-get update
    apt-get -y full-upgrade
    # .NET comes from the built-in Ubuntu feed only; mixing feeds breaks dotnet.
    apt-get install -y unattended-upgrades sqlite3 curl ufw aspnetcore-runtime-10.0
    timedatectl set-timezone UTC

    if ! swapon --show=NAME --noheadings | grep -qx /swapfile; then
        [ -f /swapfile ] || fallocate -l 2G /swapfile
        chmod 600 /swapfile
        mkswap /swapfile
        swapon /swapfile
    fi
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    echo 'vm.swappiness=10' > /etc/sysctl.d/99-web-bookmarks.conf
    sysctl -q --system

    mkdir -p /etc/systemd/journald.conf.d
    printf '[Journal]\nSystemMaxUse=200M\n' > /etc/systemd/journald.conf.d/web-bookmarks.conf
    systemctl restart systemd-journald

    # Reboot window 10:00 UTC (02:00 PST / 03:00 PDT), away from the home backup pull.
    cat > /etc/apt/apt.conf.d/52web-bookmarks <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "10:00";
EOF

    id "$admin" >/dev/null 2>&1 || die "admin user $admin does not exist"
    [ -s "/home/$admin/.ssh/authorized_keys" ] || die "/home/$admin/.ssh/authorized_keys is empty; refusing to disable password SSH"
    if [ "$(passwd -S "$admin" | awk '{print $2}')" != "P" ]; then
        echo "Set a console password for $admin (used only at the OVH console):"
        passwd "$admin"
    fi
    cat > /etc/ssh/sshd_config.d/10-web-bookmarks.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
X11Forwarding no
EOF
    sshd -t
    # Socket-activated sshd (Ubuntu 24.04+ default) reads the config per connection; reload only a running service.
    if systemctl is-active --quiet ssh; then systemctl reload ssh; fi
    echo "base: done. Keep this session open and test a new SSH login before continuing."
}

step_tailscale() {
    command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
    if tailscale status >/dev/null 2>&1; then
        echo "tailscale: already up"; tailscale ip -4; return
    fi
    local keyfile
    keyfile=$(mktemp)
    trap "rm -f '$keyfile'" EXIT
    read -rsp "Tagged Tailscale auth key (tag:cloud): " key; echo
    printf '%s' "$key" > "$keyfile"; unset key
    tailscale up --auth-key="file:$keyfile" --advertise-tags=tag:cloud --hostname=headlonglabs-vps
    rm -f "$keyfile"
    tailscale ip -4
    echo "tailscale: prove 'ssh $admin@<tailscale ip>' in a second terminal, then run the firewall step."
}

step_firewall() {
    [ "${1:-}" = "--tailscale-ssh-verified" ] || die "run only after SSH over Tailscale works: firewall --tailscale-ssh-verified"
    tailscale status >/dev/null || die "tailscale is not up"
    sed -i 's/^IPV6=.*/IPV6=yes/' /etc/default/ufw
    # Start from no rules so no earlier public SSH allow survives.
    ufw --force reset
    ufw default deny incoming
    ufw default allow outgoing
    ufw allow in on tailscale0
    ufw --force enable
    ufw status verbose
    echo "firewall: from outside the tailnet, confirm public SSH is refused before closing the bootstrap session."
}

step_app() {
    id "$svc" >/dev/null 2>&1 || useradd --system --no-create-home --home-dir "$data" --shell /usr/sbin/nologin "$svc"
    install -d -o root -g root -m 755 /opt/web-bookmarks "$releases" "$lib" /etc/web-bookmarks
    install -d -o "$svc" -g "$svc" -m 700 "$data"
    install -o root -g root -m 755 "$here/wb-snapshot.sh" "$lib/wb-snapshot.sh"
    install -o root -g root -m 755 "$here/wb-health.sh" "$lib/wb-health.sh"
    install -o root -g root -m 644 "$here/web-bookmarks.service" /etc/systemd/system/web-bookmarks.service
    [ -f /etc/web-bookmarks/app.env ] || install -o root -g "$svc" -m 640 /dev/null /etc/web-bookmarks/app.env
    systemctl daemon-reload
    systemctl enable web-bookmarks.service
    echo "app: installed. Next: release <release.tar.gz>, then restore-db <file.db>."
}

step_release() {
    local tarball=${1:?release tarball}
    local name
    name=$(basename "$tarball" .tar.gz)
    [ -e "$releases/$name" ] && die "$releases/$name already exists"
    install -d -o root -g root -m 755 "$releases/$name"
    tar -xzf "$tarball" -C "$releases/$name" --no-same-owner
    chown -R root:root "$releases/$name"
    chmod -R go-w "$releases/$name"
    ln -sfn "$releases/$name" /opt/web-bookmarks/current
    if [ -f "$db" ]; then
        systemctl restart web-bookmarks.service
        wait_healthy
    fi
    echo "release: /opt/web-bookmarks/current -> $releases/$name"
}

step_restore_db() {
    local source=${1:?SQLite file (VACUUM INTO snapshot or migration-tool output)}
    [ -f "$source" ] || die "$source not found"
    systemctl is-active --quiet web-bookmarks.service && die "stop web-bookmarks first: systemctl stop web-bookmarks"
    if [ -e "$db" ] || [ -e "$db-wal" ] || [ -e "$db-shm" ]; then
        [ "${2:-}" = "--replace" ] || die "$db exists; pass --replace to move it aside"
        local aside
        aside="$data/replaced-$(date -u +%Y%m%dT%H%M%SZ)"
        install -d -o "$svc" -g "$svc" -m 700 "$aside"
        for f in "$db" "$db-wal" "$db-shm"; do [ -e "$f" ] && mv "$f" "$aside/"; done
    fi
    install -o "$svc" -g "$svc" -m 600 "$source" "$db"
    # A VACUUM INTO copy may not carry WAL mode; set and verify it on the installed file.
    local mode check
    mode=$(sudo -u "$svc" sqlite3 -bail "$db" "PRAGMA journal_mode=WAL;")
    [ "$mode" = "wal" ] || die "journal_mode is $mode"
    check=$(sudo -u "$svc" sqlite3 -bail "$db" "PRAGMA integrity_check;")
    [ "$check" = "ok" ] || die "integrity_check: $check"
    echo "restore-db: rows=$(sudo -u "$svc" sqlite3 "$db" 'SELECT COUNT(*) FROM webbookmarkitems;') idHighWater=$(sudo -u "$svc" sqlite3 "$db" "SELECT COALESCE((SELECT seq FROM sqlite_sequence WHERE name='webbookmarkitems'),0);")"
    systemctl start web-bookmarks.service
    wait_healthy
}

step_backup_access() {
    local backup_pub=${1:?backup public key file} health_pub=${2:?health public key file}
    if ! id "$ops" >/dev/null 2>&1; then
        useradd --create-home --shell /bin/sh "$ops"
        passwd -l "$ops"
    fi
    local home
    home=$(getent passwd "$ops" | cut -d: -f6)
    # Root owns the key file so the account cannot widen its own access.
    install -d -o root -g root -m 755 "$home/.ssh"
    {
        printf 'restrict,command="sudo -n -u %s %s/wb-snapshot.sh" %s\n' "$svc" "$lib" "$(cat "$backup_pub")"
        printf 'restrict,command="%s/wb-health.sh" %s\n' "$lib" "$(cat "$health_pub")"
    } > "$home/.ssh/authorized_keys.new"
    chown root:root "$home/.ssh/authorized_keys.new"
    chmod 644 "$home/.ssh/authorized_keys.new"
    mv "$home/.ssh/authorized_keys.new" "$home/.ssh/authorized_keys"
    # "" allows the exact script with no arguments.
    printf '%s ALL=(%s) NOPASSWD: %s/wb-snapshot.sh ""\n' "$ops" "$svc" "$lib" > /etc/sudoers.d/wbops.new
    chmod 440 /etc/sudoers.d/wbops.new
    visudo -cf /etc/sudoers.d/wbops.new
    mv /etc/sudoers.d/wbops.new /etc/sudoers.d/wbops
    echo "backup-access: $ops ready (snapshot + health keys)."
}

step_cloudflared() {
    local tunnel_id=${1:?tunnel id} credentials=${2:?credentials json} hostname=${3:?hostname} team=${4:?Access team name} aud=${5:?Access application audience tag}
    if ! command -v cloudflared >/dev/null; then
        install -d -m 755 /usr/share/keyrings
        curl -fsSL https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg
        echo "deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main" > /etc/apt/sources.list.d/cloudflared.list
        apt-get update
        apt-get install -y cloudflared
    fi
    install -d -o root -g root -m 700 /etc/cloudflared
    install -o root -g root -m 600 "$credentials" "/etc/cloudflared/$tunnel_id.json"
    sed -e "s|@TUNNEL_ID@|$tunnel_id|g" -e "s|@HOSTNAME@|$hostname|g" -e "s|@TEAM@|$team|g" -e "s|@AUD@|$aud|g" \
        "$here/cloudflared-config.yml" > /etc/cloudflared/config.yml
    chmod 600 /etc/cloudflared/config.yml
    cloudflared --config /etc/cloudflared/config.yml tunnel ingress validate
    [ -f /etc/systemd/system/cloudflared.service ] || cloudflared service install
    systemctl restart cloudflared
    echo "cloudflared: running. Confirm the owner-only Access app exists before creating DNS for $hostname."
}

step_verify() {
    echo "== listeners (expect only loopback and tailscale)"; ss -tulpn
    echo "== ufw"; ufw status verbose
    echo "== services"; systemctl --no-pager --lines=0 status web-bookmarks cloudflared tailscaled || true
    echo "== health"; curl -fsS --max-time 10 http://127.0.0.1:8792/healthz; echo
}

wait_healthy() {
    for _ in $(seq 1 60); do
        curl -fsS --max-time 2 http://127.0.0.1:8792/healthz >/dev/null 2>&1 && { echo "healthy"; return 0; }
        sleep 1
    done
    journalctl -u web-bookmarks --no-pager -n 50
    die "web-bookmarks did not become healthy"
}

case "${1:-}" in
    base) step_base ;;
    tailscale) step_tailscale ;;
    firewall) shift; step_firewall "$@" ;;
    app) step_app ;;
    release) shift; step_release "$@" ;;
    restore-db) shift; step_restore_db "$@" ;;
    backup-access) shift; step_backup_access "$@" ;;
    cloudflared) shift; step_cloudflared "$@" ;;
    verify) step_verify ;;
    *) die "usage: bootstrap.sh base|tailscale|firewall --tailscale-ssh-verified|app|release <tar.gz>|restore-db <file> [--replace]|backup-access <backup.pub> <health.pub>|cloudflared <tunnel-id> <creds.json> <hostname> <team> <aud>|verify" ;;
esac
