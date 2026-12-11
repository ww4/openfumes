# Connect the page for approving beta testers to Cloudflare. It asks for five values, checks them with Cloudflare,
# makes the testers group if it is not there, and starts the page. Running it again replaces them.
refuse() { echo "NOT SET UP: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
umask 077
ask() { # variable, question, shape, hidden
  local value
  if [ -n "${4:-}" ]; then read -rsp "$2 (hidden): " value; echo; else read -rp "$2: " value; fi
  value=${value//[[:space:]]/}
  [[ $value =~ $3 ]] || refuse "that does not look right (${#value} characters)"
  printf -v "$1" '%s' "$value"
}
account='' team='' audience='' first='' token=''
ask account "Cloudflare account ID" '^[0-9a-f]{32}$'
ask team "Access team name, the part before .cloudflareaccess.com" '^[a-z0-9-]+$'
ask audience "Application Audience (AUD) tag of the admin page" '^[0-9a-f]{64}$'
ask first "Your own email. You are the first tester, and emails about requests and feedback go here" '^[^@]+@[^@]+\.[^@]+$'
ask token "API token" '^[A-Za-z0-9_-]{30,200}$' hidden
file=$secrets/admin.env
trap 'rm -f "$file.tmp"' EXIT
printf '%s=%s\n' CF_ACCOUNT_ID "$account" ACCESS_TEAM "$team" ACCESS_AUD "$audience" CF_API_TOKEN "$token" NOTIFY_TO "$first" > "$file.tmp"
ACCESS_GROUP=$group FIRST=$first "$node" --env-file="$file.tmp" "$package/infra/beta/setup.mjs" || refuse "Cloudflare did not accept it, and nothing was changed here"
mv "$file.tmp" "$file"
systemctl restart openfumes-admin
sleep 2
systemctl is-active -q openfumes-admin || refuse "the page did not start. See: journalctl -u openfumes-admin -n 20"
echo "OK admin page on port 4191"
