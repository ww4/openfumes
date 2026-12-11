# Shut someone out, or one thing they sent. What they sent stops counting and leaves the relay. docs/runbook.md
#   openfumes-block                      who and what is blocked
#   openfumes-block osm:node/123         the names drivers gave a station, with the event and the key of each
#   openfumes-block <npub or hex> [why]  block a key or an event
#   openfumes-block --undo <npub or hex>
refuse() { echo "NOTHING CHANGED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
umask 022
list=$state/openfumes-blocked/blocked.txt
touch "$list"

undo=
if [ "${1:-}" = --undo ]; then undo=1; shift; fi
case ${1:-} in
  '')
    [ -z "$undo" ] || refuse "say what to unblock"
    if [ -s "$list" ]; then cat "$list"; else echo "Nobody is blocked"; fi
    exit 0 ;;
  osm:*)
    [[ $1 =~ ^osm:(node|way|relation)/[0-9]+$ ]] || refuse "that is not a station's id"
    sqlite3 -readonly -separator '  ' "$state/openfumes-scorer/scorer.sqlite" \
      "SELECT (SELECT group_concat(json_extract(t.value, '\$[1]')) FROM json_each(n.json, '\$.tags') t WHERE json_extract(t.value, '\$[0]') = 'name'),
         char(10) || '  event ' || id, char(10) || '  key   ' || pubkey FROM names n WHERE station_id = '$1' ORDER BY seq"
    exit 0 ;;
  npub1*)
    entry=$(cd "$package/apps/scorer" && "$node" --input-type=module -e 'import { decode } from "nostr-tools/nip19"; console.log(decode(process.argv[1]).data)' "$1" 2> /dev/null) || refuse "that npub has a typing mistake" ;;
  *) entry=$1 ;;
esac
[[ $entry =~ ^[0-9a-f]{64}$ ]] || refuse "give an npub, or the 64 hex digits of a key or an event"
[ "$entry" != "$(sed -n 's/^SCORER_PUBKEY=//p' "$secrets/relay.env" 2> /dev/null)" ] || refuse "that is this server's own key"
shift

if [ -n "$undo" ]; then
  grep -q "^$entry" "$list" || refuse "that is not blocked"
  { grep -v "^$entry" "$list" || true; } > "$list.tmp"
  mv "$list.tmp" "$list"
else
  ! grep -q "^$entry" "$list" || refuse "that is blocked already"
  printf '%s  %s %s\n' "$entry" "$(date +%F)" "$(printf '%s' "$*" | tr -d '\n\r')" >> "$list"
fi
# The relay first, so that nothing more from them gets in.
systemctl restart openfumes-relay openfumes-scorer
if [ -n "$undo" ]; then
  echo "OK unblocked. What they sent before counts again, and the relay takes new events from them"
else
  for filter in "{\"authors\":[\"$entry\"]}" "{\"ids\":[\"$entry\"]}"; do
    setpriv --reuid=openfumes-relay --regid=openfumes-relay --clear-groups strfry --config="$strfry_config" delete --filter="$filter" 2> /dev/null
  done
  echo "OK blocked $entry"
fi
