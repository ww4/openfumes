#!/usr/bin/env bash
# Take the pictures in infra/splash/pictures again, from the app as it is now, and save the map files they need in
# infra/splash/screens/tiles, so the server build can take them again without the internet. Needs nix and the internet.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/../../.."
nix develop -c bash -c 'pnpm install --frozen-lockfile && pnpm --filter @openfumes/web build'
TILES=save nix develop .#screens -c node infra/splash/screens/take.mjs apps/web/dist infra/splash/pictures
