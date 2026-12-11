#!/usr/bin/env bash
# A relay and a scorer on this machine with two made-up stations, for trying out an app that publishes prices.
# Run it inside `nix develop`, after `pnpm install`. Ctrl-C stops both and deletes their data.
set -euo pipefail
repo=$(cd "$(dirname "$0")/../.." && pwd)
relay_port=${RELAY_PORT:-17777}
api_port=${API_PORT:-14180}

dir=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; wait; rm -rf "$dir"' EXIT
trap exit INT TERM

cat > "$dir/stations.ndjson" <<'EOF'
{"id":"osm:node/1","name":"Test Stop","brand":null,"lat":38.5,"lon":-89.8,"region":"PADD2"}
{"id":"osm:node/2","name":"Gas station","brand":null,"lat":38.6,"lon":-89.8,"region":"PADD2"}
EOF
keys=$(cd "$repo/apps/scorer" && node --import tsx src/keygen.ts)
SCORER_PUBKEY=$(sed -n 's/^# Public key: //p' <<< "$keys")
SCORER_SECRET_KEY=$(sed -n 's/^SCORER_SECRET_KEY=//p' <<< "$keys")
export SCORER_PUBKEY SCORER_SECRET_KEY

mkdir "$dir/relay"
cat > "$dir/strfry.conf" <<EOF
db = "$dir/relay/"
dbParams { mapsize = 1073741824 }
relay {
    bind = "127.0.0.1"
    port = $relay_port
    nofiles = 0
    writePolicy { plugin = "exec node '$repo/infra/write-policy.mjs'" }
}
EOF
strfry --config="$dir/strfry.conf" relay > "$dir/relay.log" 2>&1 &

cd "$repo/apps/scorer"
echo "Relay ws://127.0.0.1:$relay_port, API http://127.0.0.1:$api_port/v1"
RELAY_URLS=ws://127.0.0.1:$relay_port PROFILE_RELAY_URLS=ws://127.0.0.1:$relay_port ROUTER_URL=http://127.0.0.1:9 EIA_API_KEY='' \
    DB_PATH="$dir/scorer.sqlite" STATIONS_PATH="$dir/stations.ndjson" HOST=127.0.0.1 PORT=$api_port \
    node --import tsx src/main.ts &
wait -n
echo "One of the two stopped. The relay said:" >&2
tail -n 5 "$dir/relay.log" >&2
exit 1
