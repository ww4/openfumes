# Contributing

Changes are welcome: fixes, stations the map gets wrong, other countries, and other apps that publish prices.

## Before you start

- For anything larger than a fix, open an [issue](https://github.com/ww4/openfumes/issues) first, so nobody builds what will not be merged.
- A station that is missing or wrong is fixed in [OpenStreetMap](https://www.openstreetmap.org), not here. The station list is rebuilt from it every night.
- A security problem goes to [SECURITY.md](SECURITY.md), not to an issue.

## Setting up

```sh
nix develop      # Node 22, pnpm and the other tools
pnpm install
pnpm test
pnpm typecheck
```

Without Nix, install Node 22 and the pnpm version named in `package.json`. The [README](README.md#development) says how to run the scorer, a relay and the app beside each other.

## What a change needs

- **Tests.** A fix comes with a test that fails without it. `pnpm test` and `pnpm typecheck` pass.
- **One subject.** A pull request does one thing. A second idea is a second pull request.
- **Comments that say why.** The code explains its reasons in plain sentences. What the code does is for the code to say.
- **A commit message for people.** The subject says what changes for someone using the app, such as "Search: a station's exact address finds and opens it". The body says why.

## Changes to the scoring rules

Every scorer must give the same points for the same reports, today and when the reports are replayed years from now. So a change to a rule in `packages/scoring` never changes what was already scored:

- It gets a new rules version that takes effect at a moment still to come. `packages/scoring/src/constants.ts` shows how.
- [The specification](docs/spec/openfumes-v1.md) changes in the same pull request.
- Adding a country is not a new version, as long as nothing changes for the stations of the others.

The same goes for the event format in `packages/protocol`: events that are already signed cannot be changed, so old ones must still be read.

## Where things are

The table in the [README](README.md#development) names each folder. In short: `packages/` holds the event format and the rules, with no input, output or clock; `apps/` holds the programs; `infra/` holds what runs them on a server.

## Licence

By contributing you agree that your code is under [AGPL-3.0-or-later](LICENSE), like the rest. Price data is under the [ODbL](DATA_LICENSE).
