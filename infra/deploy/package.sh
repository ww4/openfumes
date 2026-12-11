#!/usr/bin/env bash
# Pack a commit into one file that installs OpenFumes on a fresh Debian or Ubuntu machine.
#
#   PUBLIC_URL=https://example.org nix develop -c infra/deploy/package.sh [git ref]      default: origin/main
#
# Writes dist/openfumes-<commit>.tar.gz. In it are the app, node and strfry with every library they need, the station
# and charger lists, and install.sh. It holds no keys, so it can be copied around freely.
#
# The splash page goes along, with pictures of this very build of the app. SPLASH=no leaves it out.
set -euo pipefail

repo=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
ref=${1:-origin/main}
: "${PUBLIC_URL:?Set PUBLIC_URL to the address people will open, such as https://example.org}"
[[ $PUBLIC_URL =~ ^https://[a-z0-9.-]+$ ]] || { echo "PUBLIC_URL must be https:// and a name, with nothing after it" >&2; exit 1; }
for list in stations chargers; do
  [ -f "$repo/data/$list.ndjson" ] || { echo "data/$list.ndjson is missing. README.md says how to build it." >&2; exit 1; }
done

commit=$(git -C "$repo" rev-parse --verify --short=12 "$ref^{commit}")
work=$(mktemp -d)
trap 'chmod -R u+w "$work"; rm -rf "$work"' EXIT

# The public copy's own build, since its address is built in, and so is where its source code is. Running a changed
# copy? Then the AGPL asks you to point SOURCE_URL at yours.
VITE_FEEDBACK=$([ "${SPLASH:-yes}" = no ] || echo yes) VITE_PUBLIC_URL=$PUBLIC_URL VITE_SOURCE_URL=${SOURCE_URL:-https://github.com/ww4/openfumes} RELEASE_ROOT=$work/built "$repo/infra/release.sh" "$commit"

pkg=$work/openfumes-$commit
mkdir "$pkg"
mv "$work/built/releases/$commit" "$pkg/release"
mv "$work/built/stations.ndjson" "$work/built/chargers.ndjson" "$pkg/"
cp "$pkg/release/infra/deploy/install.sh" "$pkg/"
if [ "${SPLASH:-yes}" != no ]; then
  FLAKE=$repo bash "$pkg/release/infra/splash/build.sh" "$pkg/release/apps/web/dist" "$pkg/splash"
fi
echo "$commit" > "$pkg/commit"
echo "$PUBLIC_URL" > "$pkg/public-url"
# The database driver comes with builds for other systems.
find "$pkg/release/node_modules" -path '*better-sqlite3/prebuilds/*' -name '*.node' ! -name 'linux-x64.node' -delete

# node and strfry run from the folders they were built for, so those go along as they are.
node=$(readlink -f "$(command -v node)")
strfry=$(readlink -f "$(command -v strfry)")
echo "$node" > "$pkg/node"
echo "$strfry" > "$pkg/strfry"
nix-store --query --requisites "${node%/bin/*}" "${strfry%/bin/*}" | sort -u > "$pkg/store-paths"
tar -C / -cf "$pkg/store.tar" --files-from <(sed 's|^/||' "$pkg/store-paths")

mkdir -p "$repo/dist"
out=$repo/dist/openfumes-$commit.tar.gz
tar -C "$work" --owner=0 --group=0 -czf "$out.tmp" "openfumes-$commit"
mv "$out.tmp" "$out"
(cd "$repo/dist" && sha256sum "openfumes-$commit.tar.gz" | tee "openfumes-$commit.tar.gz.sha256")
du -h "$out"
