#!/usr/bin/env bash
# Put the splash page together from site/ and a folder with pictures of the app.
#
#   infra/splash/page.sh <pictures> <folder to write>
set -euo pipefail
[ $# = 2 ] || { sed -n '2,4s/^# \{0,1\}//p' "$0" >&2; exit 1; }
pictures=$(cd "$1" && pwd)
mkdir -p "$2"
out=$(cd "$2" && pwd)
cd "$(dirname "${BASH_SOURCE[0]}")"
cp site/*.{css,js,svg,woff2,webp,bin} "$pictures"/*.{webp,png} "$out/"
# A square picture for the profile of the project's Nostr account
cp ../../apps/web/public/icon-512.png "$out/logo.png"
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
python3 - site/body.html "$pictures/sizes.json" <<'P'
import json, sys
body = open(sys.argv[1], encoding='utf-8').read()
for name, (width, height) in json.load(open(sys.argv[2])).items():
    body = body.replace(f'src="{name}"', f'src="{name}" width="{width}" height="{height}"')
sys.stdout.write(body)
P
echo '</body></html>'
} > "$out/index.html"
