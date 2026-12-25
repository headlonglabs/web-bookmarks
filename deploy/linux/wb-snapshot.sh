#!/bin/bash
# Forced-command target for the home backup pull. Runs as the service user via one exact sudo rule.
# Writes a consistent VACUUM INTO snapshot to a private temp dir, checks it, then streams it to stdout.
set -euo pipefail
umask 077
db=/var/lib/web-bookmarks/web-bookmarks.db
tmp=$(mktemp -d /var/lib/web-bookmarks/.snapshot.XXXXXX)
trap 'rm -rf "$tmp"' EXIT
sqlite3 -bail -cmd ".timeout 5000" "$db" "VACUUM INTO '$tmp/snapshot.db';"
result=$(sqlite3 -bail "$tmp/snapshot.db" "PRAGMA integrity_check;")
if [ "$result" != "ok" ]; then
    echo "snapshot integrity_check failed: $result" >&2
    exit 1
fi
cat "$tmp/snapshot.db"
