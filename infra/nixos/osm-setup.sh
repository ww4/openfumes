# Let the admin page send changes to OpenStreetMap as the project's account. docs/osm.md says what to do first.
refuse() { echo "NOT SET UP: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
[ -f "$secrets/admin.env" ] || refuse "the admin page is not set up yet. Run openfumes-admin-setup"
umask 077
read -rp "Client ID of the OpenStreetMap application: " CLIENT_ID
read -rsp "Client secret (hidden): " CLIENT_SECRET; echo
for value in "$CLIENT_ID" "$CLIENT_SECRET"; do [[ $value =~ ^[A-Za-z0-9_-]{20,100}$ ]] || refuse "that does not look right (${#value} characters)"; done
echo "Log in to OpenStreetMap as the project's account, open this address and allow it:"
echo "  https://www.openstreetmap.org/oauth2/authorize?response_type=code&client_id=$CLIENT_ID&redirect_uri=urn:ietf:wg:oauth:2.0:oob&scope=read_prefs%20write_api"
read -rsp "Code it shows (hidden): " CODE; echo
export CLIENT_ID CLIENT_SECRET CODE
file=$secrets/osm.env
trap 'rm -f "$file.tmp"' EXIT
"$node" "$package/infra/beta/osm-setup.mjs" > "$file.tmp" || refuse "nothing was changed here"
mv "$file.tmp" "$file"
systemctl restart openfumes-admin
sleep 2
systemctl is-active -q openfumes-admin || refuse "the page did not start. See: journalctl -u openfumes-admin -n 20"
echo "OK the admin page has a link to the changes now. Nothing is sent until you approve it there"
