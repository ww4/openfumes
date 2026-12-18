#!/usr/bin/env bash
# Take the Zapstore listing's screenshots again, from the app as it is now, with the splash page's demo stations and
# example prices (infra/splash/screens). Nothing reaches a relay. Needs nix. The map comes from infra/splash/screens/tiles.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
shots=$(mktemp -d)
trap 'rm -rf "$shots"' EXIT
nix develop -c bash -c 'pnpm install --frozen-lockfile && pnpm --filter @openfumes/web build'
nix develop .#screens -c node infra/splash/screens/take.mjs apps/web/dist "$shots"
for name in map trip; do
  nix develop .#android -c magick "$shots/$name.webp" "apps/android/zapstore/$name.png"
done
