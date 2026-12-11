#!/usr/bin/env bash
# Copy the relay's events and the scorer's database to /var/lib/openfumes-backup/<date>, and keep two weeks of them,
# or fewer when together they would take more than 2 GB. The newest is always kept.
# Safe while both run. docs/runbook.md says how to restore.
set -euo pipefail

root=${BACKUP_ROOT:-/var/lib/openfumes-backup}
db=${SCORER_DB:-/var/lib/openfumes-scorer/scorer.sqlite}
config=${STRFRY_CONFIG:-/etc/openfumes/strfry.conf}
keep=14
max_kb=$((2 * 1024 * 1024))

[ -f "$db" ] || { echo "no scorer database at $db" >&2; exit 1; }
new=$root/.new
rm -rf "$new"
mkdir -p "$new"

sqlite3 "$db" ".timeout 10000" ".backup $new/scorer.sqlite"
[ "$(sqlite3 "$new/scorer.sqlite" 'PRAGMA integrity_check')" = ok ]
"${STRFRY:-/opt/openfumes/bin/strfry}" --config="$config" export 2>/dev/null | gzip > "$new/events.jsonl.gz"
[ ! -f "${BLOCKED_LIST:-/var/lib/openfumes-blocked/blocked.txt}" ] || cp "${BLOCKED_LIST:-/var/lib/openfumes-blocked/blocked.txt}" "$new/"
events=$(zcat "$new/events.jsonl.gz" | wc -l)

done=$root/$(date +%F)
rm -rf "$done"
mv "$new" "$done"
find "$root" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | sort -r | tail -n "+$((keep + 1))" | xargs -r rm -rf
while [ "$(du -sk "$root" | cut -f1)" -gt "$max_kb" ]; do
  oldest=$(find "$root" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' ! -path "$done" | sort | head -1)
  [ -n "$oldest" ] || break
  rm -rf "$oldest"
done
echo "$done: $events events"
