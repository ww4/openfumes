#!/usr/bin/env bash
# Install or update the splash page in the OpenFumes container. Run as root, in the unpacked folder.
# Running it again is safe. It keeps the list of requests, and it does not touch the app.
set -euo pipefail
umask 022
fail() { echo "NOT INSTALLED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "run this as root"
[ -x /opt/openfumes/bin/node ] || fail "install OpenFumes first"
cd "$(dirname "${BASH_SOURCE[0]}")"
[ -f site/index.html ] || fail "run this from the unpacked folder"
root=/opt/openfumes-splash

rm -rf "$root.new"
mkdir "$root.new"
cp -r site "$root.new/site"
install -m 0644 requests.mjs "$root.new/requests.mjs"
chown -R root:root "$root.new"
rm -rf "$root.old"
[ ! -d "$root" ] || mv "$root" "$root.old"
mv "$root.new" "$root"
rm -rf "$root.old"
install -m 0755 openfumes-beta /usr/local/sbin/openfumes-beta
install -m 0644 openfumes-beta.service /etc/systemd/system/openfumes-beta.service
install -m 0644 nginx.conf /etc/nginx/sites-available/openfumes-splash
sed -i "s/OPENFUMES_VERSION/$(cat ../commit 2> /dev/null || echo unknown)/" /etc/nginx/sites-available/openfumes-splash
# Where "Open the app" goes. Without APP_URL, to the preview on this page's own address.
sed -i "s|OPENFUMES_APP_URL|${APP_URL:-/preview}|" /etc/nginx/sites-available/openfumes-splash
ln -sfn /etc/nginx/sites-available/openfumes-splash /etc/nginx/sites-enabled/openfumes-splash
if ! nginx -t -q; then
  rm -f /etc/nginx/sites-enabled/openfumes-splash
  fail "nginx does not accept its settings, so the page was left out"
fi
systemctl daemon-reload
systemctl enable -q openfumes-beta
systemctl restart openfumes-beta
systemctl reload nginx

for _ in $(seq 20); do
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' http://127.0.0.1:4190/request || true)
  [ "$code" = 400 ] && break
  sleep 0.5
done
[ "$code" = 400 ] || fail "the request form does not answer. See: journalctl -u openfumes-beta -n 30"
# Read in full first: grep -q would hang up on curl halfway, and pipefail would call that a failure.
page=$(curl -fsS --retry 5 --retry-connrefused --retry-delay 1 http://127.0.0.1:8081/) || fail "the page is not served. See: journalctl -u nginx -n 30"
[[ $page == *'Request beta access'* ]] || fail "the page is not served. See: journalctl -u nginx -n 30"
curl -fsS http://127.0.0.1:8080/v1/health > /dev/null || fail "the splash page works, but the app stopped answering"
echo "OK splash page on port 8081, app still on port 8080"
