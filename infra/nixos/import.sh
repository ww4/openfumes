# Take over the data and keys of another OpenFumes server, from a tar archive on standard input:
#
#   tar -C / -c etc/openfumes var/lib/openfumes-relay ... | openfumes-import
#
# It refuses when there is already something here, and starts everything once all of it is in place.
refuse() { echo "NOT IMPORTED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
[ ! -e "$secrets/scorer.env" ] || refuse "this server already has its keys"
[ ! -t 0 ] || refuse "give it the archive on standard input"
umask 077
work=$(mktemp -d "$state/.openfumes-import-XXXXXX")
trap 'rm -rf "$work"' EXIT
tar -C "$work" --no-same-owner -x || refuse "the archive did not arrive whole"

old=$work/etc/openfumes
data=$work/var/lib
for file in "$old/scorer.env" "$old/relay.env" "$old/tunnel-token" "$data/openfumes-scorer/scorer.sqlite"; do
  [ -s "$file" ] || refuse "${file#"$work"/} is missing"
done
# A copy from openfumes-offsite has the relay's events as text.
[ -s "$data/openfumes-relay/data.mdb" ] || [ -s "$data/openfumes-relay/events.jsonl.gz" ] || refuse "the relay has no events"
grep -qE '^SCORER_SECRET_KEY=[0-9a-f]{64}$' "$old/scorer.env" || refuse "scorer.env has no key"
grep -qE '^SCORER_PUBKEY=[0-9a-f]{64}$' "$old/relay.env" || refuse "relay.env has no key"
sqlite3 "$data/openfumes-scorer/scorer.sqlite" 'PRAGMA wal_checkpoint(TRUNCATE)' > /dev/null
[ "$(sqlite3 "$data/openfumes-scorer/scorer.sqlite" 'PRAGMA integrity_check')" = ok ] || refuse "the scorer's database is damaged"

systemctl stop openfumes-tunnel openfumes-scorer openfumes-relay openfumes-beta openfumes-admin
place() { # what it is, the user it belongs to
  [ -e "$data/$1" ] || return 0
  rm -rf "${state:?}/$1"
  mv "$data/$1" "$state/$1"
  chown -R "$2:$2" "$state/$1"
}
# The old server kept the requests under private/, because systemd made up a user for them.
[ ! -d "$data/private/openfumes-beta" ] || mv "$data/private/openfumes-beta" "$data/openfumes-beta.real"
[ ! -d "$data/openfumes-beta.real" ] || { rm -rf "$data/openfumes-beta"; mv "$data/openfumes-beta.real" "$data/openfumes-beta"; }
place openfumes-relay openfumes-relay
if [ -f "$state/openfumes-relay/events.jsonl.gz" ]; then
  mv "$state/openfumes-relay/events.jsonl.gz" "$work/"
  # Not checked against the write policy, which was done when they first came in
  zcat "$work/events.jsonl.gz" | strfry --config="$strfry_config" import 2> "$work/strfry.log" || { tail -n 5 "$work/strfry.log" >&2; refuse "the relay did not take the events"; }
  chown -R openfumes-relay:openfumes-relay "$state/openfumes-relay"
fi
place openfumes-scorer openfumes-scorer
place openfumes-beta openfumes-beta
place openfumes-backup root
place openfumes-admin openfumes-admin
place openfumes-blocked root
place openfumes-access-requests openfumes-scorer
[ ! -d "$state/openfumes-access-requests" ] || chgrp -R openfumes-admin "$state/openfumes-access-requests"
[ ! -d "$state/openfumes-blocked" ] || chmod -R u=rwX,go=rX "$state/openfumes-blocked"
[ ! -f "$state/openfumes-beta/requests.jsonl" ] || chmod 0640 "$state/openfumes-beta/requests.jsonl"

# Only the keys. Where things are is this system's business.
install -m 0600 "$old/relay.env" "$secrets/relay.env"
tr -d '\n' < "$old/tunnel-token" > "$secrets/tunnel-token"
grep -E '^(SCORER_SECRET_KEY|ORS_API_KEY|EIA_API_KEY)=.' "$old/scorer.env" > "$secrets/scorer.env.tmp"
mv "$secrets/scorer.env.tmp" "$secrets/scorer.env"

for file in admin.env osm.env postmark.env answers.env answers-draft.env; do
  [ ! -f "$old/$file" ] || install -m 0600 "$old/$file" "$secrets/$file"
done

systemctl start openfumes-relay openfumes-scorer openfumes-beta openfumes-admin
health=
for _ in $(seq 90); do
  health=$(curl -fsS http://127.0.0.1:8080/v1/health 2> /dev/null) && break
  sleep 1
done
[ -n "$health" ] || refuse "everything is in place, but the API does not answer. See: journalctl -u openfumes-scorer -n 50"
requests=0
[ ! -f "$state/openfumes-beta/requests.jsonl" ] || requests=$(grep -c . "$state/openfumes-beta/requests.jsonl" || true)
systemctl start openfumes-tunnel || refuse "everything works but the tunnel. See: journalctl -u openfumes-tunnel -n 50"
echo "OK imported. Health: $health, beta requests: $requests"
