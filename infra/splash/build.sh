#!/usr/bin/env bash
# Make the splash page, with fresh pictures of the app as it was just built.
#
#   infra/splash/build.sh <built web app> <folder to write>      for example: infra/splash/build.sh apps/web/dist dist/splash
#
# Writes the page to site/ in that folder, beside install.sh and what else the server needs. Needs nix and the internet.
set -euo pipefail
[ $# = 2 ] || { sed -n '2,6s/^# \{0,1\}//p' "$0" >&2; exit 1; }
[ -f "$1/index.html" ] || { echo "There is no built app in $1. First: pnpm --filter @openfumes/web build" >&2; exit 1; }
web=$(cd "$1" && pwd)
rm -rf "$2"
mkdir -p "$2/site" "$2/pictures"
out=$(cd "$2" && pwd)
cd "$(dirname "$0")"
cp server/* "$out/"
nix --extra-experimental-features 'nix-command flakes' develop "${FLAKE:-../..}#screens" -c node screens/take.mjs "$web" "$out/pictures"
bash page.sh "$out/pictures" "$out/site"
rm -r "$out/pictures"
echo "Splash page in $out"
