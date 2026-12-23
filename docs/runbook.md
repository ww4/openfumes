# Running OpenFumes

[deploy-nixos.md](deploy-nixos.md) and [deploy-proxmox.md](deploy-proxmox.md) are the short ways: a NixOS container that updates itself, or one package for a fresh Ubuntu container. This page explains the parts.

One server runs three parts behind one web server name: a [strfry](https://github.com/hoytech/strfry) relay at `/relay`, the scorer at `/v1/`, and the files in `apps/web/dist` at `/`. HTTPS is required, because browsers only give a page the location and offline storage over HTTPS.

## First deploy

1. Build the station list: `pnpm --filter @openfumes/import-stations start`. It needs about 25 GB of free disk while it runs. On NixOS a timer keeps it up to date; see [Refreshing the station list](#refreshing-the-station-list).
2. Make the scorer's key: `pnpm --filter @openfumes/scorer exec tsx src/keygen.ts`. Keep the secret half outside the repository. Back it up somewhere the server cannot reach.
3. Set the scorer's environment. [`apps/scorer/.env.example`](../apps/scorer/.env.example) lists every variable.
4. Run `infra/release.sh`. It builds a commit into `/var/lib/openfumes`; its header says what goes where.
5. Start strfry with `infra/write-policy.mjs` as `relay.writePolicy.plugin` and the scorer's public key in `SCORER_PUBKEY`. strfry starts the policy with `sh`, so `sh` must be on its `PATH`. Without it, every event is refused.
6. Start the scorer from `current/apps/scorer` with `node --import tsx src/main.ts`.
7. Point the web server at all three. `/relay` needs WebSocket upgrades. Send `Cache-Control: no-cache` for everything outside `/assets/`, or phones keep an old version of the app.

Check it with `/v1/health`, then open the app on a phone. Do not send made-up prices to a server people use: reports are signed events that anyone may already have copied. To test, use `pnpm e2e`, which starts its own relay and scorer.

## Before opening it to the public

- **Routing.** `ROUTER_URL` must not stay on OSRM's public demo server, which is for testing. Set `ORS_API_KEY` to use [openrouteservice](https://openrouteservice.org), which is free for a limited number of routes a day. Its [account page](https://account.heigit.org) shows the limit. The scorer remembers routes for a day to stay under it. A server of our own for the whole United States would need far more memory than the rest: OSRM's [figures from 2021](https://github.com/Project-OSRM/osrm-backend/wiki/Disk-and-Memory-Requirements) come to roughly 75 GB to prepare the data for a country this size.
- **Map and place search.** The app uses OpenFreeMap for the map and Photon for place search. Read their current terms first. `VITE_MAP_STYLE_URL`, `VITE_MAP_STYLE_DARK_URL` and `VITE_GEOCODER_URL` change them at build time.
- **Links.** Set `VITE_PUBLIC_URL`, so posts to Nostr link to the app, and `VITE_SOURCE_URL`, because the AGPL entitles users to the source.
- **Limits.** The relay policy lets one address send 300 events in 10 minutes, if strfry is told the visitor's address in `relay.realIpHeader`. The scorer has no limits, so set them in the web server. `infra/deploy/files/nginx.conf` has an example.
- **Seeding.** Before announcing it, report the stations on the routes you drive, and keep them under 72 hours old.

## A new version

Run `infra/release.sh` after merging, then restart strfry and the scorer. To go back, run it with the earlier commit. The last three releases are kept.

Before merging a change to the relay policy, the scorer or the event format, run `pnpm e2e`. It checks a report, a pledge, a confirmation, a move to another key and a restart against a real relay.

## Backups

Two things cannot be recreated: the relay's events and the scorer's key. The scorer's database can be rebuilt from the relay, but not exactly, so back it up too.

```sh
strfry --config=strfry.conf export > events.jsonl
sqlite3 scorer.sqlite ".backup scorer-copy.sqlite"
```

Both are safe while the servers run. Do not copy the database files themselves.

**Restoring.** With both servers stopped and an empty relay database:

```sh
strfry --config=strfry.conf import < events.jsonl
```

Then put the copy at `DB_PATH` and start both servers. The scorer picks up anything the relay has that its copy does not.

**Without a copy of the scorer's database**, start it with none. It reads every event from the relay and scores them in order of their dates. Reports made within ten minutes of each other at one station can then score differently than they did live. `/v1/export/reports.ndjson` has the original order, so a saved copy of it is better than the relay alone.

### Copies on public relays

With `MIRROR_RELAY_URLS`, or `services.openfumes.mirrorRelays` on NixOS, the scorer copies what people sent to public relays: accepted reports, station names, what stations have, charging prices, pledges that were not cancelled, and account moves. Nothing from before copying was turned on goes out, and nothing with the kind numbers used before December 2026.

Events from people who had prices accepted on three days over a week go out after 10 minutes. Those from new keys, where spam comes from, wait a day, so that they can be blocked first. `openfumes-block --pause-copies` stops all copying until `openfumes-block --resume-copies`.

The scorer also publishes lists of what it accepted, signed with its key (kind 33668). They can be replaced, and when someone is blocked, the lists are published again without their events. Nobody but an event's author can delete it from a public relay, so the events stay there, but a rebuild leaves them out. Once a day the scorer looks for some of the copies and lists, and sends again what a relay has lost. `/v1/health` counts them under `mirrors`. `listsWaiting` above zero for long means that a relay does not take the lists, so a rebuild from it alone would miss events.

These relays promise nothing, so this does not replace a backup. It is for when everything else is gone, and for anyone who wants to carry on without us. To start a new server from them, with the relay running and its database empty, give the old scorer's public key (`/v1/scorer` says it), so that only what that scorer accepted comes back:

```sh
cd apps/scorer
node --import tsx src/gather.ts <scorer's public key> wss://nostr.mom wss://relay.nostr.net wss://nos.lol wss://offchain.pub > events.jsonl
strfry --config=strfry.conf import < events.jsonl
```

It stops when a relay does not answer, because that one may hold the newest form of a list. `--some-relays` goes on with those that do.

Then start the scorer with no database. Prices, names and points come back, except for what had not been copied yet. Whether pledges were paid, and pledges cancelled after they were copied, do not. With another scorer key, open pledges are left out, because they name the old one.

## Changing the scorer's key

Do this only if the secret key has leaked or is lost. Points, claims and station prices are signed with it. Other apps that trust the old key have to be told about the new one. Keep the scorer's database: one rebuilt under a new key gives every claim a new id, and payments already made no longer match. Pledges name the scorer's key. Those that the database already has stay open, and new ones name the new key.

1. Stop the scorer and make a new key with `keygen.ts`.
2. Set `SCORER_SECRET_KEY` for the scorer and `SCORER_PUBKEY` for the relay policy. They must change together, or the relay refuses the scorer's events.
3. Restart both. Station prices are published under the new key as they change.

If the key leaked, publish a note from the project's own account saying from which date the old key is not to be trusted.

## Refreshing the station list

On NixOS, `openfumes-stations.service` does this every night at about 4:40 AM and restarts the scorer. The first run downloads Geofabrik's US extract, about 12 GB, into `/var/lib/openfumes-stations`, and keeps it. Later runs bring it up to date with each day's changes, which takes minutes. Canada has an extract of its own, 6.5 GB. Once a week it is downloaded, the stations are taken out of it, and it is deleted again, so it needs no more disk than the US update does. Canadian stations are therefore up to a week behind. It needs the size of the extract free again while it updates, about 25 GB in all, and stops without changing anything when there is less. Its journal ends with how many stations came and went: `journalctl -u openfumes-stations`. Until its first run, the scorer uses the list that came with the app.

Elsewhere, run the import again and then `infra/release.sh`, which copies the new list. With `KEEP_EXTRACT=yes` the import keeps the extract and updates it next time, which needs `pyosmium-up-to-date`.

A new list does not simply replace the old one:

- **Redrawn stations.** A mapper who deletes a station and draws it again, often as the outline of the building instead of a pin, gives it a new id. When a station leaves and one of the same name or brand turns up within 50 m, it is taken to be the same station. Prices, names, points, pledges and claims follow it to the new id.
- **Closed stations.** A station that leaves without such a match is kept in the list, marked gone. It is no longer shown and takes no new reports, but what was said about it still counts, so nobody loses points.
- **A broken download.** A list with 3% fewer live stations than the last one is refused, and the old one stays. If so many really closed, delete the old list and run the import again. Each country is checked by itself. When only Canada fails, the US is updated and Canada stays as it was. The journal then says `Canada stays as it was`, and why.
- **Who is right.** When OpenStreetMap changes what it says a station has, the change is dated from the night the list first had it. The app shows the newer of that and what drivers last confirmed. So a mapper's change replaces what drivers said before it, and drivers who see otherwise later replace the mapper's. The OpenStreetMap page lists where a mapper changed what drivers said. Nothing is sent back over a mapper's change. Station pages link to the station on OpenStreetMap and its history, so drivers can take it up there.

Chargers come from another list: `pnpm --filter @openfumes/import-stations chargers`, then `infra/release.sh`. It is updated daily at the source, so refresh it more often than the stations.

## Official prices in Quebec

The scorer looks for the new day of the [Régie de l'énergie's prices](https://www.donneesquebec.ca/recherche/dataset/reqc-prix) at about 8:10 in the morning, Eastern time. If it is not there, it looks again after half an hour, then less often, up to every four hours. `/v1/health` says which day it has, as `officialPrices`, and the log says how many stations were matched.

A day that looks wrong is refused, and the log says why: too few stations, prices that cannot be right, or a usual price that moved by more than 30%. The last good day stays and ages like any price. After a week without a good one, a new day is no longer compared with the last. Nothing here touches what drivers report.

**To turn them off,** set `QUEBEC_PRICES_URL=no` for the scorer (on NixOS in `/var/lib/openfumes-secrets/scorer.env`) and restart it. That also deletes the stored prices. Which stations had one on which days is kept, without the prices, because rewards from watch lists went by it. Take the line out and restart to turn them on again.

## Blocking someone

On the NixOS server, as root:

| Command | What it does |
| --- | --- |
| `openfumes-block` | Lists who and what is blocked |
| `openfumes-block osm:node/123` | Shows the names drivers gave a station, with the event and the key of each |
| `openfumes-block <npub or hex> [why]` | Blocks a person by their key, or a single event |
| `openfumes-block --undo <npub or hex>` | Takes that back |

Blocking a person covers every key they moved to or from. Their prices, names, pledges and points stop counting, the relay deletes their events and refuses new ones, and nobody is asked to pay them. A pledge they had won stays closed. The scorer keeps what they sent, so undoing it brings their reports back, but not their events on the relay.

They get no more passes for anonymous reports. Those they already had, at most 10 for each week, still work until the end of the month after they got them, because nobody can tell whose they are.

Elsewhere, put the keys and events in a file, one on each line, and set `BLOCKED_PATH` to it for the scorer and the relay. Restart both after a change. Add every key of a person there: the scorer finds the ones they moved to or from, but the relay does not.

A new key costs nothing, so this stops a person who keeps one, not one who makes another.

## Pledges

- **What the server stores:** pledges, which report won each one, and whether a valid zap receipt has arrived. All of it is public.
- **What it never has:** sats, wallet connections or secret keys. The pledger's own browser pays the reporter directly.

**"Why have I not been paid?"** Look the claim up at `/v1/claims?reporter=<public key>`.

| Status | Meaning |
| --- | --- |
| `unpaid` | The pledger's app has not paid yet. It asks them when they next open it, unless they chose to pay some claims without being asked. The reporter also needs a Lightning address in their Nostr profile |
| `paid` | A receipt signed by the reporter's Lightning provider arrived. If the sats did not, that provider has to answer |
| `lapsed` | 14 days went by. It counts against the pledger's record, and the server cannot make them pay |

A payment can arrive without the claim turning `paid`, when the provider's receipt never reached the relay. The scorer also checks waiting receipts again every ten minutes.
