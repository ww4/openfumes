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
mkdir -p "$2/site"
out=$(cd "$2" && pwd)
cd "$(dirname "$0")"
cp server/* "$out/"
cp site/*.{css,js,svg,woff2,webp,bin} "$out/site/"
nix --extra-experimental-features 'nix-command flakes' develop "${FLAKE:-../..}#screens" -c node screens/take.mjs "$web" "$out/site"
{
cat <<'H'
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>OpenFumes</title>
<meta name="description" content="Just the gas prices. An open source gas price map with no ads, and we don't follow you around. Request access to the beta.">
<meta name="theme-color" content="#ffd21f">
<meta property="og:type" content="website">
<meta property="og:title" content="OpenFumes: just the gas prices">
<meta property="og:description" content="An open source gas price map, built from scratch. No ads, and we don't follow you around.">
<meta property="og:url" content="https://openfumes.org/">
<meta property="og:image" content="https://openfumes.org/card.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="logo.svg" type="image/svg+xml">
<link rel="preload" href="overpass.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="splash.css">
<script src="splash.js" defer></script>
</head>
<body>
H
# The pictures' sizes go into the page, so that nothing moves while they load.
python3 - site/body.html "$out/site/sizes.json" <<'P'
import json, sys
body = open(sys.argv[1], encoding='utf-8').read()
for name, (width, height) in json.load(open(sys.argv[2])).items():
    body = body.replace(f'src="{name}"', f'src="{name}" width="{width}" height="{height}"')
sys.stdout.write(body)
P
rm "$out/site/sizes.json"
echo '</body></html>'
} > "$out/site/index.html"
echo "Splash page in $out"
