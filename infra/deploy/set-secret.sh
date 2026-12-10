#!/usr/bin/env bash
# Put a secret in place without showing it. Run it as root in the container:
#
#   openfumes-secret ORS_API_KEY | EIA_API_KEY | TUNNEL_TOKEN
#
# It asks for the value with input hidden, checks its shape, stores it for root only and restarts what uses it.
set -euo pipefail
umask 077

etc=/etc/openfumes
name=${1:-}
refuse() { echo "NOT WRITTEN: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
case $name in
  ORS_API_KEY) shape='^[A-Za-z0-9._=+/-]{20,400}$' ;;
  EIA_API_KEY) shape='^[A-Za-z0-9]{40}$' ;;
  TUNNEL_TOKEN) shape='^eyJ[A-Za-z0-9+/=_-]{80,600}$' ;;
  *) refuse "give one of ORS_API_KEY, EIA_API_KEY or TUNNEL_TOKEN" ;;
esac

read -rsp "Paste $name (hidden), then Enter: " value
echo
value=${value//[[:space:]]/}
[[ $value =~ $shape ]] || refuse "that does not look like a $name (${#value} characters)"

if [ "$name" = TUNNEL_TOKEN ]; then
  printf '%s' "$value" > "$etc/tunnel-token.tmp"
  mv "$etc/tunnel-token.tmp" "$etc/tunnel-token"
  systemctl restart openfumes-tunnel || {
    echo "STORED, but the tunnel did not connect. See: journalctl -u openfumes-tunnel -n 30" >&2
    exit 1
  }
else
  while IFS= read -r line; do
    [[ $line == "$name="* ]] && line=$name=$value
    printf '%s\n' "$line"
  done < "$etc/scorer.env" > "$etc/scorer.env.tmp"
  mv "$etc/scorer.env.tmp" "$etc/scorer.env"
  [ "$name" != ORS_API_KEY ] || rm -f "$etc/no-router.env"
  systemctl restart openfumes-scorer
fi
echo "OK $name, ${#value} characters"
