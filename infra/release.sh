#!/usr/bin/env bash
# Build a commit and make it the running release on this machine.
#
#   infra/release.sh [git ref]      default: origin/main
#
# Needs node, pnpm and git (`nix develop`). Writes to $RELEASE_ROOT (default /var/lib/openfumes):
#
#   releases/<commit>/   the repository with its production dependencies and the built web app
#   current              link to the release in use
#   stations.ndjson      copied from data/ when there is one, and so is chargers.ndjson
#   released             written last; services restart when it changes
set -euo pipefail
umask 022

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
ref=${1:-origin/main}
root=${RELEASE_ROOT:-/var/lib/openfumes}
keep=3

commit=$(git -C "$repo" rev-parse --verify --short=12 "$ref^{commit}")
release=$root/releases/$commit

if [ ! -d "$release" ]; then
  mkdir -p "$root/releases"
  build=$(mktemp -d "$root/releases/.build-XXXXXX")
  trap 'rm -rf "$build"' EXIT
  chmod 755 "$build"
  git -C "$repo" archive "$commit" | tar -x -C "$build"
  (
    cd "$build"
    export CI=true
    pnpm install --frozen-lockfile
    pnpm --filter @openfumes/web build
    # Start again with only what the scorer needs to run.
    rm -rf node_modules apps/*/node_modules packages/*/node_modules tools/*/node_modules
    pnpm install --frozen-lockfile --prod --filter '@openfumes/scorer...'
  )
  mv "$build" "$release"
fi

for list in stations chargers; do
  if [ -f "$repo/data/$list.ndjson" ]; then
    cp "$repo/data/$list.ndjson" "$root/$list.ndjson.tmp"
    mv "$root/$list.ndjson.tmp" "$root/$list.ndjson"
  fi
done

ln -s "releases/$commit" "$root/current.tmp"
mv -T "$root/current.tmp" "$root/current"
echo "$commit" > "$root/released"

# Keep the newest few for going back: run this script again with an older commit.
touch "$release"
find "$root/releases" -mindepth 1 -maxdepth 1 -type d ! -name '.*' -printf '%T@ %p\n' \
  | sort -rn | tail -n "+$((keep + 1))" | cut -d' ' -f2- | xargs -r rm -rf

echo "Released $commit"
