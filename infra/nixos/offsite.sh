# The copy outside this server: everything that is needed to start again, encrypted here, in a Cloudflare R2 bucket.
#   openfumes-offsite setup      connect it, send a first copy and check that it can be opened again
#   openfumes-offsite now        send a copy. A timer does this every night
#   openfumes-offsite restore    on a new and empty server: fetch a copy and take it over
# The key that opens the copies is shown once, at setup, and is not kept here. docs/deploy-nixos.md
refuse() { echo "STOPPED: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || refuse "run this as root"
umask 077
settings=$secrets/offsite.env
work=$(mktemp -d "$state/.openfumes-offsite-XXXXXX")
trap 'rm -rf "$work"' EXIT
endpoint='' bucket='' key_id='' key_secret='' recipient='' saved=''

ask() { # variable, question, shape, hidden
  local value
  if [ -n "${4:-}" ]; then read -rsp "$2 (hidden): " value; echo; else read -rp "$2: " value; fi
  value=${value//[[:space:]]/}
  [[ $value =~ $3 ]] || refuse "that does not look right (${#value} characters)"
  printf -v "$1" '%s' "$value"
}
ask_bucket() {
  ask endpoint "S3 API address, https://....r2.cloudflarestorage.com" '^https://[0-9a-f]{32}(\.[a-z]+)?\.r2\.cloudflarestorage\.com/?$'
  endpoint=${endpoint%/}
  ask bucket "Bucket name" '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'
  ask key_id "Access Key ID" '^[0-9a-f]{32}$'
  ask key_secret "Secret Access Key" '^[0-9a-f]{64}$' hidden
}
save_settings() { # recipient
  printf '%s=%s\n' endpoint "$endpoint" bucket "$bucket" key_id "$key_id" key_secret "$key_secret" recipient "$1" > "$work/settings"
  install -m 0600 "$work/settings" "$settings"
}
load() {
  [ -f "$settings" ] || refuse "it is not set up. Run: openfumes-offsite setup"
  local name value
  while IFS='=' read -r name value; do
    case $name in endpoint | bucket | key_id | key_secret | recipient) printf -v "$name" '%s' "$value" ;; esac
  done < "$settings"
}
# The secret goes to curl in a file that only root can read, because anyone can see a command's arguments.
r2() { # path, further arguments for curl
  local path=$1
  shift
  printf 'user = "%s:%s"\n' "$key_id" "$key_secret" > "$work/login"
  curl -sS --fail-with-body --connect-timeout 20 --max-time 1800 --retry 4 --retry-delay 15 --aws-sigv4 "aws:amz:auto:s3" -K "$work/login" "$@" "$endpoint/$bucket$path"
}

# In the layout that openfumes-import reads
pack() {
  local copy file part dir=$work/pack
  openfumes-backup > /dev/null
  copy=$(find "$state/openfumes-backup" -mindepth 1 -maxdepth 1 -type d -name '20??-??-??' | sort | tail -n 1)
  mkdir -p "$dir/etc/openfumes" "$dir/var/lib/openfumes-relay" "$dir/var/lib/openfumes-scorer"
  for file in scorer.env relay.env tunnel-token admin.env osm.env postmark.env answers.env answers-draft.env; do
    [ ! -f "$secrets/$file" ] || cp "$secrets/$file" "$dir/etc/openfumes/"
  done
  cp "$copy/events.jsonl.gz" "$dir/var/lib/openfumes-relay/"
  cp "$copy/scorer.sqlite" "$dir/var/lib/openfumes-scorer/"
  for part in openfumes-beta openfumes-admin openfumes-blocked openfumes-access-requests; do
    [ ! -d "$state/$part" ] || cp -r "$state/$part" "$dir/var/lib/"
  done
  tar -C "$dir" -c etc var | gzip | age -r "$recipient" -o "$work/copy"
  rm -rf "$dir"
}

send() {
  local name size stored
  pack
  name=openfumes-$(date -u +%Y-%m-%dT%H%M%SZ).tar.gz.age
  size=$(stat -c %s "$work/copy")
  r2 "/$name" -T "$work/copy" -o "$work/answer" || refuse "Cloudflare did not take the copy: $(head -c 300 "$work/answer" 2> /dev/null)"
  stored=$(r2 "/$name" -I | tr -d '\r' | sed -n 's/^content-length: //Ip' | tail -n 1)
  [ "$stored" = "$size" ] || refuse "the copy at Cloudflare has ${stored:-no} bytes instead of $size"
  # The admin page reads this, and sends an email when it gets old.
  printf '{"at":"%s","name":"%s","bytes":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$name" "$size" > "$work/last.json"
  install -m 0644 "$work/last.json" "$state/openfumes-offsite/last.json"
  echo "OK sent $name, $size bytes"
}

fetch() { # name. Opens the copy with the key in $work/saved and leaves it in $work/opened
  r2 "/$1" -o "$work/fetched" || refuse "Cloudflare did not give the copy back"
  age -d -i "$work/saved" "$work/fetched" | gunzip > "$work/opened" || refuse "that key does not open the copy"
  rm "$work/fetched"
}

case ${1:-} in
  setup)
    [ -f "$secrets/scorer.env" ] || refuse "this server has no data yet"
    ask_bucket
    age-keygen -o "$work/key" 2> /dev/null
    recipient=$(age-keygen -y "$work/key")
    echo
    echo "This key opens the copies. Without it they are worthless, and it is not kept on this server."
    echo "Save it in your password manager now. Do not paste it into a chat or an email."
    echo
    grep '^AGE-SECRET-KEY-' "$work/key"
    echo
    rm "$work/key"
    ask saved "Paste it back from your password manager" '^AGE-SECRET-KEY-(PQ-)?1[0-9A-Z]{58}$' hidden
    clear 2> /dev/null || true
    printf '%s\n' "$saved" > "$work/saved"
    [ "$(age-keygen -y "$work/saved")" = "$recipient" ] || refuse "that is another key. Nothing was set up. Start again"
    sent=$(send) || exit 1
    echo "$sent"
    name=${sent#OK sent }
    fetch "${name%%,*}"
    mkdir "$work/check"
    tar -C "$work/check" -xf "$work/opened"
    db=$work/check/var/lib/openfumes-scorer/scorer.sqlite
    [ "$(sqlite3 "$db" 'PRAGMA integrity_check')" = ok ] || refuse "the database in the copy is damaged"
    events=$(zcat "$work/check/var/lib/openfumes-relay/events.jsonl.gz" | wc -l) || refuse "the events in the copy are damaged"
    save_settings "$recipient"
    echo "OK fetched it again and opened it with your key: $events events. From now on a copy goes out every night" ;;
  now)
    load
    send ;;
  restore)
    [ ! -e "$secrets/scorer.env" ] || refuse "this server already has its keys. Restore onto a new one"
    ask_bucket
    ask saved "The key that opens the copies, from your password manager" '^AGE-SECRET-KEY-(PQ-)?1[0-9A-Z]{58}$' hidden
    printf '%s\n' "$saved" > "$work/saved"
    names=$(r2 '/?list-type=2&prefix=openfumes-' | grep -oE '<Key>openfumes-[0-9TZ-]+\.tar\.gz\.age</Key>' | sed -E 's/<[^>]*>//g' | sort) || refuse "Cloudflare shows no copies in $bucket"
    tail -n 10 <<< "$names"
    read -rp "Which one? Enter takes the last: " name
    name=${name:-$(tail -n 1 <<< "$names")}
    grep -qxF -- "$name" <<< "$names" || refuse "there is no such copy"
    fetch "$name"
    openfumes-import < "$work/opened"
    save_settings "$(age-keygen -y "$work/saved")"
    echo "OK restored from $name. From now on a copy goes out from here every night" ;;
  *) refuse "say setup, now or restore" ;;
esac
