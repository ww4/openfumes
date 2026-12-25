<p align="center">
  <a href="https://openfumes.org"><img src="https://openfumes.org/card.png" alt="OpenFumes: just the gas prices. Open source, no ads." width="100%"></a>
</p>

<p align="center">
  <a href="https://openfumes.org"><b>openfumes.org</b></a> ·
  <a href="https://app.openfumes.org">Open the app</a> (beta testers) ·
  <a href="docs/spec/openfumes-v1.md">Specification</a> ·
  <a href="docs/publishing-prices.md">Publish prices from your app</a>
</p>

<p align="center">
  <a href="LICENSE"><img alt="Code: AGPL-3.0-or-later" src="https://img.shields.io/badge/code-AGPL--3.0-0a4a94"></a>
  <a href="DATA_LICENSE"><img alt="Price data: ODbL 1.0" src="https://img.shields.io/badge/data-ODbL_1.0-0a4a94"></a>
  <a href="https://nostr.how/en/what-is-nostr"><img alt="Built on Nostr" src="https://img.shields.io/badge/built_on-Nostr-8e44ad"></a>
</p>

# OpenFumes

OpenFumes is an open source map of gas prices in the US and Canada, built on Nostr: each price a driver reports is a signed Nostr event on an open relay, scored by a small server anyone can run, on stations from OpenStreetMap. Drivers report what the sign or the pump says, and the app shows the latest price at each of about 123,000 gas stations, along with about 85,000 EV charging sites in the US. There are no ads, it doesn't save your searches or trips, and you don't need to sign up.

The app is in private beta. You can request access at [openfumes.org](https://openfumes.org), or [run your own copy](#running-it).

<p align="center">
  <img src="https://openfumes.org/map.webp" alt="The map, with prices on each station" width="270">
  <img src="https://openfumes.org/trip.webp" alt="A route, with the stations along it and the cheapest marked" width="270">
</p>
<p align="center">
  <img src="https://openfumes.org/scan.webp" alt="Prices read from a photo of a price sign" width="380">
  <img src="https://openfumes.org/pump-warning.webp" alt="A warning on a station whose pump charged more than it showed" width="380">
</p>
<p align="center"><sub>Screens from the app, with example prices.</sub></p>

- Enter a destination and the app lists the stations along the way, in the order you'll reach them, with the age of each price and the cheapest one marked.
- Instead of typing a price, take a photo of the sign, the pump or your receipt. Your phone reads the prices, and the photo is not uploaded. During the beta, when the app reads one wrong, it asks whether you want to send that photo to help improve the reader.
- When a receipt doesn't match what the pump showed, everyone sees a warning on that station.
- The app installs from the browser like any other. Reports made without a signal go out later.
- Anyone can pledge sats for a fresh price at a station, and the person who pledged pays the reporter directly over Lightning.
- Every report is public. Anyone can download all of them and get the same prices and points by running the same scoring rules.

Drivers report prices as signed Nostr events, and a deterministic scorer turns them into a current price per station. The design, event format and scoring rules are in [docs/spec/openfumes-v1.md](docs/spec/openfumes-v1.md). Other apps can report prices too; see [Publishing prices from another app](docs/publishing-prices.md).

## Development

```sh
nix develop      # Node 22, pnpm and the tools below
pnpm install
pnpm test
pnpm typecheck
pnpm e2e         # a report, a pledge and a restart against a real relay, on this machine only
```

| Path | What it is |
| --- | --- |
| `packages/protocol` | Event format: build and parse Nostr events. No I/O, no clock |
| `packages/scoring` | Scoring rules: a pure function of reports, stations and reference prices |
| `apps/scorer` | Service that reads reports from a relay, applies the rules, publishes the results and serves the HTTP API |
| `apps/web` | The app: map, route search, reporting and key backup. Installable, and reports wait offline |
| `apps/android` | The Android app, which opens the web app full screen. [Its README](apps/android/README.md) says how to build it |
| `apps/answers` | Finds questions about OpenFumes on Nostr and drafts answers for a person to approve: [docs/answers.md](docs/answers.md) |
| `tools/import-stations` | Builds the station list of the US and Canada from OpenStreetMap |
| `examples/fuel-log` | How another app publishes a price, and a local server to try it on |
| `infra` | What runs it on a server: the relay's write policy, the NixOS module, the package for Ubuntu, the splash page, and the admin page in `infra/beta` |
| `data` | The lists of stations, chargers and truck stops that come with the code, compressed |
| `docs` | The specification, the deploy guides and the runbook |

### Station list

```sh
pnpm --filter @openfumes/import-stations start
```

This downloads an OpenStreetMap extract of North America (about 20 GB, deleted afterwards), keeps the fuel stations inside the borders of US states and Canadian provinces, reads [what each one has](docs/spec/openfumes-v1.md#what-a-station-has), and writes `data/stations.ndjson`. Set `OSM_EXTRACT_URL` to use another server; it must publish an `.md5` file beside the extract. If that one covers only the US, `CANADA_EXTRACT_URL` says where to get Canada.

### Charger list

```sh
pnpm --filter @openfumes/import-stations chargers
```

This downloads the US Department of Energy's list of public EV chargers (about 290 MB) and writes `data/chargers.ndjson`. Without it, the app shows no chargers and everything else works. Set `AFDC_API_KEY` to use your own free key.

### Truck stop list

```sh
pnpm --filter @openfumes/import-stations chain
xz -9ek -f data/chain-stops.ndjson
xz -9ek -f data/price-pages.ndjson
```

Many truck stops are in OpenStreetMap with nothing that says semis fill up there, and a few are not in it at all. This downloads the truck stop chains' own store lists from the latest weekly run of [All The Places](https://www.alltheplaces.xyz) (CC0, about 5 MB): Pilot Flying J, Love's, TravelCenters of America, Road Ranger, Roady's, the Kwik Trip, Maverik, Speedway, RaceTrac, 7-Eleven, Sheetz and Thorntons stores marked for trucks, and the truck stops that CAT Scale lists its scales at. It writes `data/chain-stops.ndjson`. The scorer matches them to the station list each time it starts: a station within 300 m, or within 1 km with the same name or brand, counts as a truck stop where OpenStreetMap says nothing about trucks, and any other stop shows as an unconfirmed truck stop until drivers confirm it. Nothing from these lists goes to OpenStreetMap by itself; see [docs/osm.md](docs/osm.md#truck-stops-from-the-chains-store-lists). Without the file, there are no such truck stops and everything else works.

It also writes `data/price-pages.ndjson`: the stores of other chains that post their prices online, such as 7-Eleven and Casey's, each with the address of its page. The app links to such pages where no driver has reported a price lately, and never reads them: [docs/price-pages.md](docs/price-pages.md).

### Possible truck stops

```sh
unxz -k data/truck-questions.ndjson.xz
```

Stations that may be truck stops but that nothing marks for trucks yet, from what is around them on OpenStreetMap and from brands' store lists in All The Places (CC0). The app asks drivers there whether a semi can fill up. How the list is made and what may go into it: [docs/truck-stops.md](docs/truck-stops.md). Without the file, nothing is asked.

### Scorer

Needs the station list above and a Nostr relay, such as [strfry](https://github.com/hoytech/strfry).

```sh
cp apps/scorer/.env.example apps/scorer/.env   # then fill it in
pnpm --filter @openfumes/scorer start
```

| Route | Returns |
| --- | --- |
| `GET /v1/health` | Number of stored reports and the time of the last one |
| `GET /v1/activity` | Areas about 45 miles across where stations have a price from the last 7 days, or 30 or 90 while few do, shaded 1 to 3 |
| `GET /v1/search?q=words&near=lon,lat` | Up to 8 stations by name, brand, address or chain, nearest first. A station at exactly the address typed comes first |
| `GET /v1/stations?bbox=west,south,east,north` | Up to 500 stations with prices and estimates. In Quebec with the [official prices](docs/spec/openfumes-v1.md#official-prices-in-quebec) as `official`. `has=trucks,def` keeps those known to have each [facility](docs/spec/openfumes-v1.md#what-a-station-has) |
| `POST /v1/stations/by-id` with `ids` | The stations with these ids, wherever they are, for watch lists |
| `GET /v1/truck-questions?bbox=west,south,east,north` | Up to 20 stations that may be truck stops and still need a driver's answer, most likely first |
| `GET /v1/bounties` | Every station with sats waiting, wherever it is |
| `GET /v1/rewards-paid` | How many rewards were paid, with how many sats, and the last five |
| `POST /v1/route` with `from`, `to` and `fuel` | A driving route and the stations within 2 km of it. `has`, a list, narrows it the same way |
| `GET /v1/exchange-rate` | The Bank of Canada's rate for comparing prices across the border, or null without a recent one |
| `GET /v1/chargers?bbox=west,south,east,north` | Up to 500 EV chargers. `plug=ccs` and `fast=1` narrow it |
| `POST /v1/route/chargers` with `from` and `to` | A driving route and the chargers within 2 km of it. `plug` and `fast` narrow it |
| `GET /v1/reporters/:pubkey` | Points, accepted reports and the newest awards, for prices and for station names |
| `GET /v1/reporters/:pubkey/reports` | The newest 50 reports of gas and charging prices by a person, with their points and why a price did not count |
| `GET /v1/scorer` | The scorer's public key, which a pledge has to name, and the version of the rules |
| `GET /v1/pledges?station=id` or `?pledger=pubkey` | Open pledges on a station or by a person, with each pledger's record |
| `GET /v1/claims?pledger=pubkey` or `?reporter=pubkey` | Claims, and whether each is `unpaid`, `paid` or `lapsed` |
| `GET /v1/pledgers/:pubkey` | How many pledges a person has open, has paid and has let lapse |
| `GET /v1/people/:pubkey` | The name a participant uses on Nostr |
| `GET /v1/station-overruled` | Where a mapper changed in OpenStreetMap what drivers had agreed on |
| `GET /v1/station-names` | Names that two or more drivers agree on, for stations without one in OpenStreetMap |
| `GET /v1/station-facilities` | What two or more drivers agree that stations have, where OpenStreetMap does not say so |
| `GET /v1/passes` | The keys that sign passes for anonymous reports. `POST` gets passes |
| `GET /v1/access/:pubkey` | Whether a key may send while only approved keys can. `POST /v1/access` asks for that, signed with the key |
| `POST /v1/message-to` | Sets the key that gets private messages about a person's pledges, signed with the key that pledges |
| `GET /v1/leaderboard` | Top 50 reporters |
| `GET /v1/export/reports.ndjson` | Every stored report from the US, in the order it was scored. `countries=all` for every country |
| `GET /v1/export/names.ndjson` | Every name report, with the number of account moves before it |
| `GET /v1/export/facilities.ndjson` | Every report of what a station has, with the number of account moves before it |
| `GET /v1/export/charging.ndjson` | Every accepted report of a charging price, with the number of account moves before it |
| `GET /v1/export/moves.ndjson` | Every account move, with the report it came after |
| `GET /v1/export/references.ndjson` | Every reference price and when it took effect |

### Web app

```sh
pnpm --filter @openfumes/web dev
```

This expects the scorer on port 4180 and a relay on port 7777. `build` writes a static site to `apps/web/dist`; serve it with `/v1` going to the scorer and `/relay` to the relay. Other addresses, such as the map style and place search, are set in `apps/web/.env` (see `.env.example`).

Photos of pumps and receipts are read on the device by two small neural networks in `apps/web/src/scan/models`, run by [ONNX Runtime Web](https://onnxruntime.ai). They are downloaded when someone first scans a photo. `apps/web/src/scan/fixtures` has a real pump and a made-up receipt for the tests, and two signs: [Gas-hike.jpg](https://commons.wikimedia.org/wiki/File:Gas-hike.jpg) and [Shell Gas Station.jpg](https://commons.wikimedia.org/wiki/File:Shell_Gas_Station.jpg), both in the public domain.

The logo is `apps/web/public/logo.svg`. After changing it, run `nix develop -c node apps/web/icons.mjs` to make the icons again.

## Running it

The app does not depend on the system it runs on. It needs Node 22, a [strfry](https://github.com/hoytech/strfry) relay and a web server, on any Linux machine. Pick one way to set it up:

- **Ubuntu or Debian:** [docs/deploy-proxmox.md](docs/deploy-proxmox.md) makes one package that installs all of it. No NixOS needed, though building the package uses the Nix tool.
- **NixOS:** [docs/deploy-nixos.md](docs/deploy-nixos.md) has a module, and describes the server behind openfumes.org, which runs whatever is merged here.
- **By hand, on anything:** [docs/runbook.md](docs/runbook.md) explains the parts, the first deploy, backups, and what to change before opening it to the public.

A deployment has three parts behind one web server name: a strfry relay at `/relay`, the scorer at `/v1/`, and the files in `apps/web/dist` at `/`.

```sh
infra/release.sh            # build origin/main and make it the running release
infra/release.sh 1a2b3c4    # go back to an earlier commit
```

The script writes to `/var/lib/openfumes`, or to `RELEASE_ROOT`. Its header lists what goes where.

`infra/write-policy.mjs` is the relay's write policy. Set it as strfry's `relay.writePolicy.plugin`, with the scorer's public key in `SCORER_PUBKEY`. The scorer relies on it to refuse backdated reports. `pnpm --filter @openfumes/scorer exec tsx src/keygen.ts` prints a new scorer key.

## Contributing

[CONTRIBUTING.md](CONTRIBUTING.md) says how to send a change, and what a change to the scoring rules needs. A security problem goes to [SECURITY.md](SECURITY.md).

## Licences

- Code: [AGPL-3.0-or-later](LICENSE)
- Price data: [ODbL 1.0](DATA_LICENSE)
- Event specification and `examples/`: CC0 1.0

Charger data is from the US Department of Energy's [Alternative Fuels Data Center](https://afdc.energy.gov/stations), which does not endorse this project.

Official prices in Quebec are from the [Régie de l'énergie](https://www.donneesquebec.ca/recherche/dataset/reqc-prix), under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). OpenFumes matches them to its stations. They are shown beside drivers' prices and are not part of the price data above.

Reference prices in Ontario contain information licensed under the [Open Government Licence – Ontario](https://www.ontario.ca/page/open-government-licence-ontario). The exchange rate is from the [Bank of Canada](https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/). Neither endorses this project.

Station locations are © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the ODbL.

Truck stops from the chains' store lists are collected by [All The Places](https://www.alltheplaces.xyz), under [CC0](https://creativecommons.org/publicdomain/zero/1.0/).
