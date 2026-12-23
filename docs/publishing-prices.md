# Publishing prices from another app

Any app can put fuel prices on the OpenFumes map. A fuel log, an expense app or a car dashboard already knows what a driver paid, and can publish that price as one signed [Nostr](https://nostr.com) event. OpenFumes treats it like a report from its own app: its scorer, a program on the server, reads the reports, works out each station's price and gives points. Points and rewards go to the driver's Nostr key, whichever app signed with it.

You need no API key and no permission. The event format is in the public domain, and so is the example in [`examples/fuel-log`](../examples/fuel-log). Your app can have any licence, as long as it does not include OpenFumes' own code, which is under the AGPL.

This guide covers what an app needs to write. The [specification](spec/openfumes-v1.md) has every event kind and scoring rule.

> **During the beta, openfumes.org takes no reports from other apps.** The relay and the API at app.openfumes.org are behind a login until launch, so the addresses below do not work for other apps yet. Build against [a server on your own machine](#try-it-on-your-own-machine), which follows the same rules.

## What your app does

1. Find the station's id.
2. Build a price report, kind 3660.
3. Have the driver's key sign it.
4. Send it to the OpenFumes relay within 10 minutes of signing.

Ask the driver first. A report is public and permanent, and it says that this key was at this station at this time. A fuel log that published every fill-up would publish where its user goes. Make publishing a choice, and leave it off until they turn it on. OpenFumes also has [anonymous reports](spec/openfumes-v1.md#anonymous-reports), which cannot be linked to the driver and earn nothing.

Publish only the price. Gallons, totals, odometer readings, card digits and pictures of the receipt stay in your app.

## Find the station

Stations are identified by their OpenStreetMap id, such as `osm:node/123456789`. The API finds the stations in a box given as west, south, east, north:

```sh
curl 'https://app.openfumes.org/v1/stations?bbox=-89.803,38.497,-89.797,38.503'
```

Each result has `id`, `name`, `lat`, `lon`, and the `currency` and `unit` of its prices, along with current prices and open rewards (`potSats`). Web pages on any domain may call the API. The box can be up to 3 degrees wide, and an answer has at most 500 stations. Add `&has=trucks` for stations that semi trucks can use.

Prices are in US dollars per gallon in the United States and in Canadian dollars per litre in Canada. The API gives Canadian stations only to apps that ask with `&countries=US,CA`, so an app that knows nothing of litres keeps working. Ask for Canada only if your app shows and sends prices in the `currency` and `unit` that each station has.

Stations in Quebec also have `official`: the prices that the Régie de l'énergie publishes each morning. They are under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), not under the licence of `prices`, so name the Régie and link the licence where you show them. Never send one as a report: a report is what a driver saw.

Let the driver check the station when there are several nearby. A price at the wrong station misleads people, and nobody can take it back.

## Build the report

```json
{
  "kind": 3660,
  "created_at": 1796850300,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dnb5h8"],
    ["observed_at", "1796850000"],
    ["price", "regular", "2.899"],
    ["currency", "USD"],
    ["unit", "gal"],
    ["evidence", "receipt", "regular"],
    ["client", "your-app"],
    ["t", "openfumes"]
  ]
}
```

| Tag | What goes in it |
| --- | --- |
| `i` | The id from the station search, with `:` in place of `/`: `osm:node/123456789` becomes `osm:node:123456789` |
| `k` | Always `osm` |
| `g` | Geohash of the station's `lat` and `lon`, exactly six characters |
| `observed_at` | When the driver was at the pump, in Unix seconds |
| `price` | `regular`, `midgrade`, `premium`, `diesel`, `def`, `taxfree_diesel`, `ethanol_free`, `e85`, `unl88`, `kerosene` or `propane` (filling a tank, never swapping one), then the amount in the station's currency for one of its units, with up to three decimals: dollars per gallon in the US, and Canadian dollars per litre in Canada, `1.599` where the sign says 159.9. Add `"cash"` as a fourth element for a cash price. Repeat the tag for other fuels |
| `currency`, `unit` | The station's own, from the search: `USD` and `gal`, or `CAD` and `l` in Canada. Nothing else is read. Do not convert a price |
| `evidence` | `receipt`, `photo` (of the pump) or `sign`, then the fuels read from it. When the driver typed every price, `["evidence", "none"]` |
| `client` | Your app's name. Optional, and the scorer does not read it |
| `t` | Always `openfumes`. Optional, but without it your reports cannot be found again on public relays |

Every tag but `client` and `t` is required. The relay stores a malformed report and the scorer ignores it, with no error, so test with the [local server](#try-it-on-your-own-machine).

**Use the price on the pump.** With a loyalty discount or fuel points, the price on the receipt is the driver's own. Publish the price before the discount, or nothing. Most pump prices end in 9 tenths of a cent, so `2.899` is right and `2.90` is a rounded total.

**Say honestly where the price came from.** `receipt` means that your app read it from a receipt. Where a receipt and a photo of the pump disagree within the same hour, the receipt wins. Evidence earns no extra points.

**Set both times.** `observed_at` is the fill-up and `created_at` is the moment you send. Sign when you are about to send, even if the driver was offline at the pump. A fill-up more than 24 hours old is too old to publish.

## Sign it with the driver's key

Each driver needs their own key. One key for all of your users would make them one person to the scorer: they could not confirm each other, and the scorer would ignore a second user who reports the same fuel at the same station within 30 minutes.

Use the key that the driver already has. In a browser, a [NIP-07](https://github.com/nostr-protocol/nips/blob/master/07.md) extension signs without showing your app the key:

```js
const event = await window.nostr.signEvent(report);
```

Elsewhere, let them paste the key that **Copy backup key** gives them in OpenFumes (it starts with `nsec1`), or connect to a signer app such as Amber ([NIP-46](https://github.com/nostr-protocol/nips/blob/master/46.md)), which OpenFumes supports too. If your app makes a new key, let the driver export it. They can then use it in OpenFumes too.

A driver who ends up with two keys can join them with a pair of [kind 3665 events](spec/openfumes-v1.md#moving-to-another-key). This moves their points and unpaid rewards to one key, and cannot be undone.

## Send it

Send to the OpenFumes relay:

```
wss://app.openfumes.org/relay
```

A report sent only to other relays does not reach the map, because the scorer reads only this one. You may send a copy elsewhere.

With [nostr-tools](https://github.com/nbd-wtf/nostr-tools):

```js
import { Relay } from 'nostr-tools/relay';

const relay = await Relay.connect('wss://app.openfumes.org/relay');
await relay.publish(event); // throws with the reason when the relay refuses
relay.close();
```

| The relay says | Why |
| --- | --- |
| `invalid: the date is more than 10 minutes off` | `created_at` is not the current time. Sign again |
| `blocked: this relay only takes fuel price events` | It takes reports, rewards, station names, profiles and little else |
| `blocked: only the scorer publishes this kind` | Points, claims and station prices come from the server alone |
| `rate-limited: too many events` | One address may send 300 events in 10 minutes. Send from the driver's device, so that your users do not share one limit |

## What makes a price count

Acceptance by the relay means only that it stored the report. The scorer then judges each price in it, and leaves one out when:

- the station is not on its list, which has stations in the United States and Canada
- `currency` and `unit` are not those of the station's country
- `observed_at` is more than 24 hours before `created_at`, or more than 10 minutes after it
- the price is below half or above 1.6 times the regional average for that fuel. E85 and UNL88 have no average, so for them it must be between $1.00 and $9.99. In Canada there is an average only for Ontario, and elsewhere the price must be between 0.500 and 5.000 a litre
- the same driver had a price accepted for the same station, fuel and payment type in the last 30 minutes. A price with a receipt still counts after one without

The scorer sends no reason back. To see whether a report counted, look up the driver at `/v1/reporters/<public key>`, where `accepted` goes up by one. The newest awards are there too, each with the id of its report.

**A receipt does not confirm a price.** A price shows on the map at once as `reported`. It becomes `confirmed` when a second driver reports the same price, within about a cent (in Canada, 0.2 cents a litre), seen within 24 hours of the first. There is no separate event for confirming: the second driver publishes an ordinary price report.

| Points | For |
| --- | --- |
| 10 | A price that differs from the current one, when that is under 24 hours old |
| 20 | The same, when the current one is 24 to 72 hours old |
| 30 | The same, when it is older than that, or the station had no price for this fuel |
| 3 | Reporting the same price as another driver, at most once in 12 hours for each station and fuel. Repeating your own price earns nothing |
| 5 | The first driver's bonus, once someone confirms their price |

### Limits on points and rewards

From January 8, 2027 (UTC), a report earns no points and wins no rewards when either of these is true:

- The driver's reports from the last 24 hours that could earn already cover 100 different places, and this station is not one of them. Gas stations and EV chargers count together.
- The station is too far from the place of one of those reports for the time between them: more than 10 miles plus 100 miles for each hour between the two `observed_at` times, in a straight line.

The same goes for a report of what charging costs (kind 3666). The price counts all the same. It shows on the map and can confirm another driver's. Send each report with the `observed_at` of that visit, so that reports sent together after a day offline are not taken for one moment. The [specification](spec/openfumes-v1.md#limits-on-what-one-person-earns) has the details.

## Rewards

People can pledge Bitcoin, in sats, to whoever first reports a price at a station. A report from your app can win one, and your app has nothing to do for that. `potSats` in the station search says how much is waiting, if you want to show it.

The first accepted price wins, from anyone but the pledger. The driver must have been at the pump after the pledge was made and before it ran out, and some pledges ask for one fuel. A second driver is not needed to win.

The pledger's own app pays from the pledger's wallet, the next time it is open. It asks the pledger before every payment unless they turned on automatic payment. Then it pays without asking only when the driver is *established*, which means prices accepted on at least 3 different days over a week or more. As the pledger chose, either another established driver must also have confirmed the price, or the driver must have 100 points or more. OpenFumes cannot make anyone pay a pledge.

Some people keep a watch list of stations and offer a small reward there after some days without a price (`autoSats` in the station search). A report wins it in the same way, if it has a price for a car or truck fuel. For these, the owner's app pays established drivers without asking, up to the list's monthly limit, and asks about the rest.

[The limits on points](#limits-on-points-and-rewards) are for rewards too. A pledge or a watch list reward that a report cannot win stays open for the next driver.

To be paid, the driver needs a Lightning address that accepts Nostr payments (zaps) in the `lud16` field of their Nostr profile. A profile is replaced as a whole, so an app that adds the address must load the old profile first and keep the rest of it.

`/v1/claims?reporter=<public key>` lists what a driver has won and whether it was paid.

## Name a station

Some stations have no name in OpenStreetMap. Their `nameSource` in the station search is `null`, or `driver` while a name from one driver waits for a second driver to give the same one. Your app can send the name printed on the receipt as a kind 3664 event, signed and sent like a price:

```json
{
  "kind": 3664,
  "created_at": 1796850300,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dnb5h8"],
    ["name", "Corner Fuel"],
    ["evidence", "receipt"],
    ["client", "your-app"],
    ["t", "openfumes"]
  ]
}
```

`evidence` is `receipt`, `sign` when the driver saw the name at the station, or `["evidence", "link", "https://…"]` with a page that shows it. The name shows at once. When a second driver gives the same one, it is confirmed. The first driver then earns 15 points and the second 3. The [spec](spec/openfumes-v1.md#naming-stations) says which names are refused.

## Read prices back

The API is the easy way. The same facts are on the relay, for apps that already speak Nostr:

```json
{ "kinds": [33660], "#i": ["osm:node:123456789"] }
{ "kinds": [3660], "#i": ["osm:node:123456789"] }
{ "kinds": [33660], "#g": ["dnb5h8"] }
{ "kinds": [3661], "#p": ["<driver's public key>"] }
```

The first is the current price at a station, the second every report from there, the third the current prices in an area and the last points. A geohash must match in full, so list every six-character cell you want.

Prices are under the [Open Database License](../DATA_LICENSE). Say where they come from, and share a database made from them under the same licence.

## What belongs to each server

Anyone can run their own OpenFumes. Reports are signed by drivers and are the same everywhere. The rest is each server's own work, signed with that server's key:

| Shared by all | Separate on each server |
| --- | --- |
| Price reports and station names | Current prices and which are confirmed |
| Drivers' keys and profiles | Points and the leaderboard |
| | Pledges and who won them |

To run a server that also uses the reports from OpenFumes, put both relays in the scorer's `RELAY_URLS`. The OpenFumes relay refuses your scorer's own events, which does no harm. Two servers with the same reports and the same version of the rules come to the same prices, apart from small differences when reports arrived in another order.

To send your drivers' reports to OpenFumes as well, put both relays in `VITE_RELAY_URLS` when you build the OpenFumes web app.

A pledge belongs to one server. It names that server's scorer in a tag, `["p", "<scorer's public key>", "", "scorer"]`, and only that scorer picks the winner. Other servers ignore the pledge, and their relays refuse it. `/v1/scorer` gives the key. An app that offers pledges or pays them should read the [pledge rules](spec/openfumes-v1.md#pledges) first, because it has to make sure that a pledge is paid only once.

## Try it on your own machine

These commands start a relay and a scorer with two made-up stations. They need [Nix](https://nixos.org/download/).

```sh
git clone https://github.com/ww4/openfumes && cd openfumes
nix develop
pnpm install
examples/fuel-log/local-server.sh
```

Each run of the next script makes a new key. In a second terminal, also in `nix develop`, report a price as one driver and then as another:

```sh
node examples/fuel-log/publish.mjs 38.5 -89.8 regular 2.999 receipt
node examples/fuel-log/publish.mjs 38.5 -89.8 regular 2.999
```

The first driver gets 30 points. The second gets 3, and the station search now shows the price as `confirmed`:

```sh
curl 'http://127.0.0.1:14180/v1/stations?bbox=-90,38,-89,39'
```

Point your own app at `ws://127.0.0.1:17777` and `http://127.0.0.1:14180/v1`. Never send made-up prices to a server that people use. Reports are copied and cannot be recalled.
