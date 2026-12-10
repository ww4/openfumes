#!/usr/bin/env bash
# Install OpenFumes from an unpacked package, or update to it. Run it as root, in the package's folder:
#
#   tar -xzf openfumes-<commit>.tar.gz && cd openfumes-<commit> && ./install.sh
#
# Running it again is safe. It never touches the databases, the keys or the tunnel token.
set -euo pipefail
umask 022

fail() { echo "NOT INSTALLED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "run this as root"
[ "$(uname -m)" = x86_64 ] || fail "this package is for x86_64"
[ -d /run/systemd/system ] || fail "this needs systemd"
command -v apt-get > /dev/null || fail "this needs Debian or Ubuntu"
pkg=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
[ -f "$pkg/store.tar" ] || fail "run this from an unpacked package"
commit=$(cat "$pkg/commit")
files=$pkg/release/infra/deploy/files
root=/opt/openfumes
etc=/etc/openfumes

echo "1/6 System packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -q
apt-get install -qy --no-install-recommends ca-certificates curl nginx sqlite3 unattended-upgrades
if [ ! -f /usr/share/keyrings/cloudflare-main.gpg ]; then
  curl -fsSL --retry 3 https://pkg.cloudflare.com/cloudflare-main.gpg -o /usr/share/keyrings/cloudflare-main.gpg.tmp
  mv /usr/share/keyrings/cloudflare-main.gpg.tmp /usr/share/keyrings/cloudflare-main.gpg
fi
echo 'deb [signed-by=/usr/share/keyrings/cloudflare-main.gpg] https://pkg.cloudflare.com/cloudflared any main' > /etc/apt/sources.list.d/cloudflared.list
apt-get update -q
apt-get install -qy --no-install-recommends cloudflared

echo "2/6 Users"
for user in openfumes-relay openfumes-scorer; do
  id "$user" > /dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin "$user"
done

echo "3/6 Programs"
mkdir -p "$root/releases" "$root/bin" /nix/store
# Unpacked beside the rest and moved into place, so a broken-off install leaves no half a program behind.
store=$(mktemp -d /nix/.unpack-XXXXXX)
tar -C "$store" --no-same-owner -xf "$pkg/store.tar"
while read -r path; do
  [ -e "$path" ] || mv "$store$path" "$path"
done < "$pkg/store-paths"
chmod -R u+w "$store"
rm -rf "$store"
if [ ! -d "$root/releases/$commit" ]; then
  rm -rf "$root/releases/.new"
  cp -r "$pkg/release" "$root/releases/.new"
  chown -R root:root "$root/releases/.new"
  mv "$root/releases/.new" "$root/releases/$commit"
fi
for list in stations chargers; do
  install -m 0644 "$pkg/$list.ndjson" "$root/$list.ndjson.tmp"
  mv "$root/$list.ndjson.tmp" "$root/$list.ndjson"
done
ln -sfn "$(cat "$pkg/node")" "$root/bin/node"
ln -sfn "$(cat "$pkg/strfry")" "$root/bin/strfry"
ln -sfn "$root/current/infra/deploy/set-secret.sh" /usr/local/sbin/openfumes-secret
"$root/bin/node" --version > /dev/null || fail "node does not run here"

echo "4/6 Settings"
install -d -m 0755 "$etc"
if [ ! -f "$etc/scorer.env" ]; then
  key=$(cd "$root/releases/$commit/apps/scorer" && "$root/bin/node" --import tsx src/keygen.ts)
  secret=$(sed -n 's/^SCORER_SECRET_KEY=//p' <<< "$key")
  public=$(sed -n 's/^# Public key: //p' <<< "$key")
  [[ $secret =~ ^[0-9a-f]{64}$ && $public =~ ^[0-9a-f]{64}$ ]] || fail "could not make a key"
  (
    umask 077
    while IFS= read -r line; do
      [ "$line" = SCORER_SECRET_KEY= ] && line=SCORER_SECRET_KEY=$secret
      printf '%s\n' "$line"
    done < "$files/scorer.env.example" > "$etc/scorer.env.tmp"
  )
  printf 'SCORER_PUBKEY=%s\n' "$public" > "$etc/relay.env"
  mv "$etc/scorer.env.tmp" "$etc/scorer.env"
  unset key secret
fi
install -m 0644 "$files/strfry.conf" "$etc/strfry.conf"
install -m 0644 "$files"/openfumes-*.service "$files"/openfumes-*.timer /etc/systemd/system/
install -m 0644 "$files/nginx-proxy.conf" /etc/nginx/openfumes-proxy.conf
install -m 0644 "$files/nginx.conf" /etc/nginx/sites-available/openfumes
ln -sfn /etc/nginx/sites-available/openfumes /etc/nginx/sites-enabled/openfumes
rm -f /etc/nginx/sites-enabled/default

echo "5/6 Starting"
ln -sfn "releases/$commit" "$root/current.tmp"
mv -T "$root/current.tmp" "$root/current"
nginx -t -q || fail "nginx does not accept its settings"
systemctl daemon-reload
systemctl enable -q nginx openfumes-relay openfumes-scorer openfumes-tunnel openfumes-backup.timer
systemctl restart openfumes-relay
missing=$(sed -n 's/^\(ORS_API_KEY\|EIA_API_KEY\)=$/\1/p' "$etc/scorer.env" | paste -sd' ')
# Gas prices and chargers work without either key; routes need the first.
if grep -q '^ORS_API_KEY=$' "$etc/scorer.env" && ! grep -q '^ROUTER_URL=' "$etc/scorer.env"; then
  echo "ROUTER_URL=http://127.0.0.1:9" > "$etc/no-router.env"
else
  rm -f "$etc/no-router.env"
fi
systemctl restart openfumes-scorer openfumes-backup.timer
systemctl restart nginx
[ ! -f "$etc/tunnel-token" ] || systemctl restart openfumes-tunnel

echo "6/6 Checking"
for _ in $(seq 60); do
  health=$(curl -fsS http://127.0.0.1:8080/v1/health 2> /dev/null) && break
  sleep 1
done
[ -n "${health:-}" ] || fail "the API does not answer. See: journalctl -u openfumes-scorer -n 50"
curl -fsS http://127.0.0.1:8080/ | grep -q '<div id="root"' || fail "the app is not served. See: journalctl -u nginx -n 50"
systemctl is-active -q openfumes-relay || fail "the relay is not running. See: journalctl -u openfumes-relay -n 50"

# The splash page is optional: splash/install.sh puts it on this machine once, and from then on it is kept up to date here.
if [ -d /opt/openfumes-splash ] && [ -f "$pkg/splash/install.sh" ]; then
  bash "$pkg/splash/install.sh" || fail "the app is updated, but the splash page is not"
fi

# Keep the newest three, for going back.
find "$root/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.*' ! -name "$commit" -printf '%T@ %p\n' | sort -rn | tail -n +3 | cut -d' ' -f2- | xargs -r rm -rf

echo "OK $commit for $(cat "$pkg/public-url"). Health: $health"
[ -f "$etc/tunnel-token" ] || missing="$missing TUNNEL_TOKEN"
for name in $missing; do echo "Still to do: openfumes-secret $name"; done
