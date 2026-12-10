# Put a secret in place without showing it:   openfumes-secret ORS_API_KEY | EIA_API_KEY | TUNNEL_TOKEN
refuse() { echo "NOT WRITTEN: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
umask 077
name=${1:-}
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
  printf '%s' "$value" > "$secrets/tunnel-token"
  systemctl restart openfumes-tunnel
else
  [ -f "$secrets/scorer.env" ] || refuse "the scorer has no key yet. See docs/deploy-nixos.md"
  { grep -v "^$name=" "$secrets/scorer.env" || true; printf '%s=%s\n' "$name" "$value"; } > "$secrets/scorer.env.tmp"
  mv "$secrets/scorer.env.tmp" "$secrets/scorer.env"
  systemctl restart openfumes-scorer
fi
echo "OK $name, ${#value} characters"
