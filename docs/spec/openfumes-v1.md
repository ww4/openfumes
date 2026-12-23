# OpenFumes v1 specification

The design decisions, event format, scoring rules and pledge rules for version one, copied from the project plan. The event spec is dedicated to the public domain under [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/).

## Design decisions for version one

Version one is a web app, a scorer service and a relay, covering every gas station in the United States and Canada that is in OpenStreetMap, with pledges so users can put sats on stations they want priced. The decisions below are the ones that are hard to change later, so they are fixed now.

| Decision | Choice | Why it cannot wait |
| --- | --- | --- |
| Data format | Every report is a signed Nostr event | Unsigned early history cannot be signed afterwards |
| Identity | A Nostr keypair, created in the browser on first use, no account | Points, reputation and later payouts all attach to the key |
| Source of truth | The events. The scorer database and HTTP API are a rebuildable cache | Keeps the project forkable |
| Scoring | Pure, deterministic code. Replaying the same events gives the same prices and points | A successor must be able to reproduce every result |
| Points | A ledger of signed award events, each naming the report that earned it | The ledger later gates bounties and stakes |
| Stations | OpenStreetMap `amenity=fuel`, identified as `osm:<type>/<id>`, or `osm:<type>:<id>` in events | Station identity is in every event |
| Licences | Code AGPL-3.0-or-later, price data ODbL 1.0, event spec CC0 | Relicensing after outside contributions is close to impossible |
| Platform | Installable web app (PWA) | Avoids app store approval and works on iOS |

### How the parts fit

1. The web app signs a report with the user's key and publishes it to the project relay.
2. The scorer subscribes to the relay, validates each report against the rules, and updates its SQLite cache.
3. For each change the scorer publishes two kinds of event with its own key: the station's current price, and any points awarded.
4. The web app reads prices, route results and the leaderboard from the scorer's HTTP API. Other clients can read the same facts straight from the relay.

### Left out of version one on purpose

Each of these is designed for and has a place reserved in the event format, but no code: station owners posting their own prices, challenge windows, staking and slashing, a project-funded bounty pool, the AI operator, native apps, any legal entity, and countries other than the United States and [Canada](#countries). The Later phases section says what triggers each.

## Event spec

Reporting and scoring use three Nostr event kinds; the Pledges section adds two more. Nothing else on Nostr was found to use these numbers on 2026-12-11. [How the numbers were picked](../kinds.md) says what was checked. Until then the same events were numbered 1573 to 1579 and 31573, and had the place in a `station` or `charger` tag, written `osm:node/<id>` or `afdc:<id>`. Those are still read, but the relay takes no new ones.

| Kind | Name | Type | Signed by |
| --- | --- | --- | --- |
| 3660 | Fuel price report | Regular, every event kept | The reporter |
| 3661 | Points award | Regular, every event kept | The scorer |
| 33660 | Station price | Addressable, newest replaces older, `d` = `i` | The scorer |

### Kind 3660: fuel price report

One event per station visit, with one `price` tag per fuel grade the reporter saw. `content` is empty.

```json
{
  "kind": 3660,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dngy5k"],
    ["observed_at", "1796850000"],
    ["price", "regular", "2.899"],
    ["price", "diesel", "3.459", "cash"],
    ["currency", "USD"],
    ["unit", "gal"],
    ["evidence", "none"],
    ["client", "openfumes"],
    ["t", "openfumes"]
  ]
}
```

- `i`: required. The station, as [NIP-73](https://github.com/nostr-protocol/nips/blob/master/73.md) names places in OpenStreetMap: `osm:node:<id>`, `osm:way:<id>` or `osm:relation:<id>`. Relays can be asked for one station by it. Everywhere else, such as in the API, the same station is `osm:node/<id>`.
- `k`: `osm`, the sort of id in `i`. The scorer does not check it.
- A truck stop that OpenStreetMap does not have, known only from a chain's store list in [All The Places](https://www.alltheplaces.xyz), is `atp:<list>:<store>` in `i`, such as `atp:loves_us:382`, with `k` = `atp`. In the API it is `atp:loves_us/382`. It is the same everywhere an event names a station.
- `g`: required. Six-character geohash of the station's coordinates, so relays can filter by area. An event may add shorter ones, each the start of the six-character one, so that a larger area can be asked for with one filter.
- `observed_at`: required. Unix seconds when the reporter saw the price. This can be earlier than `created_at` when a report was queued offline.
- `price`: one or more. Fuel is `regular`, `midgrade`, `premium`, `diesel`, `def` (diesel exhaust fluid, from the pump), `taxfree_diesel` (off-road diesel: dyed and untaxed, for machines that stay off public roads), `ethanol_free`, `e85`, `unl88` (88 octane with 15% ethanol, also sold as E15), `kerosene` or `propane` (filling a tank by the gallon or litre, never a tank exchange). Names added later follow OpenStreetMap's `fuel:*` keys. Amount is a decimal string with up to three decimals, in dollars per gallon, or for a station in Canada, in Canadian dollars per litre: `1.599` where the sign says 159.9. A fourth element `cash` marks a cash-only price; without it the price is the credit or posted price.
- `currency` and `unit`: required, `USD` with `gal` or `CAD` with `l`. Parsers reject anything else, also `USD` with `l`. They follow from the station's country. See [Countries](#countries).
- `alt`: optional. What the report says in words, for Nostr apps that do not know this kind. Not read by the scorer. Pledges may carry one too.
- `t`: optional, always `openfumes`. It is how reports are found on relays that carry everything, even if another app should pick the same numbers. Names, pledges, charging prices and account moves have it too.
- `pass`: only in an anonymous report. See [Anonymous reports](#anonymous-reports).
- `evidence`: required. `["evidence", "none"]` when the reporter typed every price. Otherwise one tag for each kind of evidence with the fuels it is for, such as `["evidence", "receipt", "regular"]` and `["evidence", "photo", "midgrade", "premium"]`. `receipt` is a receipt, `photo` a photo of the pump and `sign` a photo of the station's price sign. A fuel has at most one kind, and fuels without any were typed. See [Receipts and photos](#receipts-and-photos). `station` is reserved for later.
- `pump`: optional, only for a fuel with a receipt. What the pump showed for that fuel, such as `["pump", "regular", "3.899"]`, whether or not it is the same.

### Kind 33660: station price

The scorer publishes one per station, replacing the previous one whenever the station's state changes.

```json
{
  "kind": 33660,
  "content": "",
  "tags": [
    ["d", "osm:node:123456789"],
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dngy5k"],
    ["price", "regular", "2.899", "credit", "confirmed", "1796850000", "<report event id>"],
    ["price", "diesel", "3.459", "cash", "reported", "1796850000", "<report event id>"],
    ["currency", "USD"],
    ["unit", "gal"],
    ["rules", "v3"]
  ]
}
```

Each `price` tag is: fuel, amount, `credit` or `cash`, status (`reported` or `confirmed`), observed-at time, and the id of the report it came from. A price read from a receipt or a photo ends with `receipt`, `photo` or `sign`. `currency` and `unit` say what every amount in the event is in, as in a report.

A `["pump", "regular", "3.899", "credit", "3.099", "1796850000", "1"]` tag warns of a pump that showed the first amount and charged the second. It ends with when that was last seen and how many people have reported it. Ignore it once it is 7 days old.

### Kind 3661: points award

```json
{
  "kind": 3661,
  "content": "",
  "tags": [
    ["p", "<reporter pubkey>"],
    ["e", "<report event id>"],
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["fuel", "regular"],
    ["points", "20"],
    ["reason", "price_change"],
    ["rules", "v3"]
  ]
}
```

`reason` is `price_change`, `confirmation` or `confirmed_bonus`. An award for a cash price also carries `["payment", "cash"]`; without it the award is for the credit price. `created_at` is that of the report that triggered the award, so publishing an award again produces the same event id and never counts twice. `rules` is the version in force at `created_at`: `v2` before 2027-01-08 00:00 UTC, and `v3` from then on. A reporter's point total is the sum of all awards from the scorer key.

## Scoring rules v3

Since v2, there are [limits on what one person earns](#limits-on-what-one-person-earns). Since v1, a report has to be sent, and not only observed, before a pledge expires to win it. Everything else is the same.

v3 is for reports with a `created_at` of 2027-01-08 00:00 UTC (1799366400) or later. Earlier ones are scored by v2 whenever that is done, so points and claims already given stay the same, with the same event ids, after a restart or a rebuild. A server has to run the new version before that moment.

Scoring is a pure function of three inputs: the reports in order, the station list, and a dated table of reference prices. The scorer processes reports in order of `created_at`, then event id. "Now" for any rule is the `created_at` of the report being processed, so a replay gives identical results.

The numbers below are starting values. They live in one constants file and changing any of them means a new `rules` version, from a moment still to come. Adding a country's own numbers does not, as long as every result for the stations of the others stays the same. Amounts are for the US. [Countries](#countries) has those that differ in Canada.

### Ingest guard

This runs in the scorer service before scoring and is the only rule that uses the server clock. A live event is dropped if its `created_at` differs from server time by more than 600 seconds. The web app signs a queued report at the moment it publishes, so honest offline reports pass.

### Accepting a report

Each `price` line is judged separately. A line is rejected with the first reason that applies.

| Reason | Rule |
| --- | --- |
| `unknown_station` | The station id is not in the station list |
| `wrong_units` | `currency` and `unit` are not those of the station's country |
| `future` | `observed_at` is more than 600 seconds after `created_at` |
| `too_old` | `observed_at` is more than 24 hours before `created_at` |
| `out_of_band` | Amount is outside 0.5 to 1.6 times the reference price for that fuel and region; with no reference, outside $1.00 to $9.99 |
| `pass_used` | The key of an anonymous report has sent one before. See [Anonymous reports](#anonymous-reports) |
| `throttled` | The same key had a line accepted for the same station, fuel and payment type less than 30 minutes earlier. People photograph the sign, then the pump, and then get the receipt, so a line with a receipt only counts earlier ones with a receipt, and a line with a pump photo does not count earlier ones from a sign |

The reference price is the EIA weekly regional average in effect at `created_at`. EIA publishes one only for regular, midgrade, premium and diesel, so the other fuels use the fixed limits. Kentucky is in EIA's Midwest region (PADD 2).

### Current price

A cash price and a credit price for the same fuel are tracked separately. For each station, fuel and payment type, the current price is the accepted line with the latest `observed_at`; ties go to the later `created_at`, then the higher event id.

Two amounts match when they differ by no more than $0.011. That treats 2.89 and 2.899 as the same price. In Canada it is 0.2 cents a litre.

A current price is `confirmed` when two people have accepted lines that match it, observed within 24 hours of it. Anonymous reports do not count. Otherwise it is `reported`.

### Freshness

The scorer does not store freshness; the API computes it from age at read time.

| Age of the current price | Label | Shown as |
| --- | --- | --- |
| Under 24 hours | `fresh` | Price |
| 24 to 72 hours | `aging` | Price with its age |
| 72 hours to 14 days | `stale` | Price greyed, with its age |
| Over 14 days, or never reported | `expired` | Dashes. The API also gives the regional average |

### Points

Points are awarded per accepted line. Reports signed by the scorer key earn nothing.

| Reason | When | Points |
| --- | --- | --- |
| `price_change` | The line does not match the current price, or there is none under 14 days old | 10 times the staleness multiplier |
| `confirmation` | The line matches the current price and comes from a different key than the one that reported it. Once per key, station, fuel and payment type per 12 hours | 3 |
| `confirmed_bonus` | Paid to the original reporter the first time their price becomes `confirmed` | 5 |

The staleness multiplier is the demand signal that later becomes bounties: 1 when the previous price was under 24 hours old, 2 for 24 to 72 hours, 3 for over 72 hours or no previous price. A line from the same key that matches that key's own current price earns nothing.

### Limits on what one person earns

Points and rewards are for prices that someone could have driven past. A report is *held back* when either of these is true. It then earns no points, for itself or later as a `confirmed_bonus`, and wins no pledge and no watch list reward.

| Reason | Rule |
| --- | --- |
| Too many places | The person's earning reports from the last 24 hours are already at 100 different places, and this one is not one of them |
| Too far away | The place is more than 10 miles (16,093 m) plus 100 miles an hour (44.704 m/s) times the difference in `observed_at` from the place of any of the person's earning reports from the last 24 hours, in a straight line |

- A *place* is a gas station or a charger. Reports of [charging prices](#charging-prices) are under the same limits, and the two kinds count together, since it is one person driving.
- An *earning report* has at least one accepted line, is not anonymous and was not held back itself. Those held back do not count towards the 100, and do not become a place to measure from. Otherwise one report from a far city would clear the way for all the next ones there.
- The 24 hours go by `created_at`, which the relay checks. Nothing checks `observed_at`, so going by it would let someone spread one batch of reports over a day that is past. A report counts while its `created_at` is later than that of the new one minus 24 hours.
- The distance is measured to every earning report of those 24 hours, before or after in `observed_at`, not only the last to arrive. So the order in which reports come in makes no difference to it, and many small steps at one moment do not add up to a long way. Someone who sets false times can at most describe a drive that is possible.
- The 10 miles are for stations close together, for signs seen from one spot, and for people who type the prices from their drive when they stop: a typed price has the time of typing.
- The person is all keys that have [moved](#moving-to-another-key) to one.
- Nothing else changes. The price is accepted, can become the current one, and confirms others. Someone else whose price it confirms gets their `confirmed_bonus`. A pledge stays open, and a [watch list](#kind-33669-watch-list-with-a-reward) reward goes on as if the report had not come.
- This is for prices, not for names or what a station has.

`GET /v1/reporters/<public key>` has `atLimit: true` while someone is at 100 places, so that an app can tell them.

### Edge cases

- **Late arrivals.** An accepted line observed earlier than the current price never becomes current. It earns `confirmation` if it matches the current price and nothing otherwise.
- **One bonus per price run.** A price run is a stretch of current prices that each match the one before. `confirmed_bonus` is paid once per run, to the key whose line started it.
- **Restart.** Scoring state lives in memory and is rebuilt at startup by replaying every stored report in order.

**Order of live reports.** The scorer scores live reports in the order it receives them and stores that sequence number with each one. Its own replay and the public export use the stored sequence. Someone replaying from relays alone orders by `created_at`, then event id; their result can differ only for reports made within 600 seconds of each other at the same station.

## Countries

A station has a country, which is the United States when the station list does not say. Everything about its prices follows from that, and nobody picks a currency or unit.

| | United States | Canada |
| --- | --- | --- |
| `currency`, `unit` | `USD`, `gal` | `CAD`, `l` |
| Shown as | $2.89⁹. The last 9 is not typed | 159.9¢/L. Every digit is typed |
| Distances | Miles | Kilometres |
| Two amounts match within | $0.011 a gallon | 0.2 cents a litre |
| Accepted without a reference price | $1.00 to $9.99 a gallon | 50.0 to 500.0 cents a litre |
| Reference price | EIA, for four fuels | In Ontario, the province's weekly average for the same four. None elsewhere |
| Reading prices from photos | Yes | No |

A cent a litre is about four cents a gallon, which is why the American tolerance is far too wide there. The Canadian limits are about a third of an ordinary price and three times one, because diesel has been 283 cents on average in one Ontario city and the far north pays more. A price per gallon, about $6, is above them, and one with a digit missing is below.

**Reference prices in Ontario** are the "Ontario Average" of the [Fuels Price Survey](https://data.ontario.ca/dataset/fuels-price-survey-information), for regular, midgrade, premium and diesel. As with EIA's, a Monday's price takes effect three days later, and a line is accepted from 0.5 to 1.6 times it. It counts for 28 days at most: after that, if no newer one came, the fixed limits apply. From 2000 to 2026, no city's average in the survey was more than 1.40 times the provincial average of two weeks before, or less than 0.69 times. *Contains information licensed under the [Open Government Licence – Ontario](https://www.ontario.ca/page/open-government-licence-ontario).* An American reference price is never used in Canada, because the regions there have names of their own, such as `CA-ON`.

### Official prices in Quebec

The [Régie de l'énergie](https://www.donneesquebec.ca/recherche/dataset/reqc-prix), Quebec's energy regulator, publishes what each station there charged at 7:00 in the morning, once a day, under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The scorer fetches the newest day and finds which of our stations each one is. A station that has any gives them as `official`: `source`, `date`, `observedAt`, `freshness` and `prices`.

- **They are not reports.** They are never signed or published as events, are in no station price event (kind 33660) and no export, earn nothing, win nothing, and neither confirm nor reject what a driver says. Scoring does not know them.
- **What is shown.** For each fuel, the newer of the official price and the driver's credit price, labelled with whose it is. An official price is as old as 7:00 AM in Quebec on its day, and goes from `fresh` to `expired` like any other. The areas on the map of the whole country count drivers' prices only.
- **Fuels.** The three are regular, premium and diesel. The Régie's super is "essence super sans plomb avec un indice d'octane de 91", by its [guide](https://www.regie-energie.qc.ca/storage/app/media/consommateurs/informations-pratiques/prix-petrole/Guide-methodologique/Guide-methodologique-Partie1.pdf), which is premium here.
- **Matching.** An official station is ours when both have the same house number and street within 400 m, when they have a brand in common within 150 m, or when ours has no name and is within 50 m with nothing else around. It gets no match when two fit about as well, when the house numbers are far apart, or when a station of another brand is right there. No station of ours gets two. Nothing from the list makes or changes a station, or goes to OpenStreetMap.
- **Rewards from watch lists.** See [below](#kind-33669-watch-list-with-a-reward). Pledges are not affected.

**Across the border.** Amounts in different units are compared only to put them in order and to say about what a price is on the other side, at the [Bank of Canada](https://www.bankofcanada.ca/rates/exchange/daily-exchange-rates/)'s daily average rate. `GET /v1/exchange-rate` gives it. The rate has no part in scoring. When the newest one is more than 10 days old it is not used: then a route has a cheapest station in each country, and a list by price has one country after the other.

**In the API.** Each station has `country`, `currency` and `unit`, which hold for its `prices`, `pumps` and `estimate`. A price elsewhere, as in a claim or a past report, has its own `currency` and `unit`. A client names the countries whose prices it can show, such as `countries=US,CA`. Without that, it gets the United States only, because an app that does not look at the units would show C$1.599 a litre as $1.599 a gallon. This goes for every request that gives stations: on the map, along a route, by id, by name, with rewards, with pledges, and those that still need a name or an answer. It also goes for past reports, for `GET /v1/activity` and for `GET /v1/export/reports.ndjson`. Claims are always given, but without the `price` when the station's country was not asked for. `countries=all` gives everything, for copying the data. The exports of names, facilities, moves and charging prices have no fuel prices and are always whole.

## Receipts and photos

The app reads prices from a photo of the pump, the price sign or a receipt. It does this on the person's own device, and the person checks the result before sending it. The photo is not stored or sent. A report says only where a price came from, so evidence is the reporter's word, signed with their key. Nobody else can check it, and it earns no extra points and does not make a price `confirmed`.

From a receipt, the app takes the fuel, the price per gallon, the time to the minute, and the station's name and street. The street is only compared with the station's address on the device. Card digits, payment codes, gallons and totals are never kept.

A receipt says what was paid, so it counts for more than the pump's display:

- When a receipt and a photo of the pump were observed within an hour of each other and do not match, the receipt's price is the current one, whichever came last.
- When the same person gives both, in one report or within an hour, and they do not match, the station gets a warning for that pump. Two people's reports never start one, because the price may have changed between them. The app first asks whether something such as a discount explains the difference.
- While there is a warning, a photo with the same wrong amount does not become the current price and does not confirm one.
- The warning ends after 7 days, when a photo shows another price, when a receipt and the pump agree, or when the current price becomes what the pump shows.

A sign counts for less than both, because it is read from further away, often from a moving car, and may show only one fuel or a cash price. When a sign and a pump photo or receipt were observed within an hour of each other and do not match, the sign's price is not the current one. A sign neither starts nor ends a warning about a pump.

A photo of a sign also finds its station. The app uses the place in the photo, or where the phone was when its camera took it, and the names on the sign. When more than one station fits, it asks. The place is used on the device, to ask the server for the stations in the area around it, and is then dropped. It is not in the report.

The app does not offer the camera while the phone moves faster than about 9 miles an hour, unless someone says they are a passenger.

Receipt clocks are often an hour off because they miss the change of daylight saving time. The app sets a receipt that is up to about an hour ahead of the photo back by an hour. It does not use receipts and photos that are more than a day old.

## Pledges

A pledge is a signed promise to pay sats to whoever first reports a price at a station. The project never holds the money or a wallet connection: the pledger's own browser pays the reporter from the pledger's wallet.

### How a pledge is paid

1. A user picks a station, an amount and an expiry, and publishes a pledge. Open pledges on one station add up to its pot, which the map shows.
2. The scorer watches accepted reports. A pledge is won by the first accepted price line at that station from a report that was not [held back](#limits-on-what-one-person-earns), observed after the pledge was created, and both observed and sent before it expires, from a key other than the pledger's. If the pledge names a fuel, the line must be for that fuel. The scorer publishes a claim.
3. The next time the pledger's app is open, it sees the claim. It pays through the pledger's connected wallet (Nostr Wallet Connect, NIP-47) without asking when the auto-pay rule is met; otherwise it asks the pledger to approve.
4. The app shows its payment request to the pledger's other devices and looks for theirs, as [Paying once](#paying-once) describes. The payment is a standard zap (NIP-57) to the reporter's Lightning address, tagged with the claim. The zap receipt marks the claim paid.

### Rules

| Rule | Value |
| --- | --- |
| Pledge amount | 21 to 50,000 sats |
| Who decides | Only the scorer that the pledge names. Others ignore it |
| Pledge lifetime | Up to 30 days; the form defaults to 7 |
| Cancelling | A deletion event (kind 5) from the pledger, honoured only before a claim exists |
| Auto-pay rule | Off until the pledger turns it on. It pays established reporters only, and as the pledger chooses: when another established person confirmed the price, or when the reporter has 100 or more points. At most 1,000 sats in 24 hours in one browser, which they can change |
| Established | Had prices accepted on at least 3 different days, with a week or more from the first to the last. Keys cost nothing, so a second key alone proves nothing |
| Time to pay | 14 days from the claim; after that the claim counts as unpaid |
| Pledger record | Counts of paid and unpaid claims, shown beside every pledge |
| Verified pledger | Has paid claims of at least 3 different established reporters, and at least 90% of the claims that were paid or went 14 days without payment. Shown with a badge beside their name, never beside an amount |
| On the map | Sats from verified pledgers stand out. Where a station has only unverified pledges, they are shown smaller and give way to other labels |

### What this design accepts

- **A pledge is a promise, not escrow.** A pledger can fail to pay. The app says `pledged`, never `guaranteed`, and shows each pledger's record.
- **Payment waits for the pledger.** Nothing pays while the pledger's app is closed. Automatic payment by the server would mean the server holding wallet connections for many users, which is the custody role this project avoids.
- **The fraud check sits with the person whose money it is.** Nothing proves that a reporter was at the station. So the app asks before it pays, unless the pledger chose otherwise, and before it pays by itself it checks that the claim matches the pledge they signed and the report that won it.
- **A reporter needs a Lightning address** in their profile to be paid. Without one the claim still shows, marked as waiting on the reporter.

### Kind 3662: pledge

Signed by the pledger. `content` may hold a short note.

```json
{
  "kind": 3662,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dngy5k"],
    ["p", "<scorer pubkey>", "", "scorer"],
    ["fuel", "diesel"],
    ["amount", "500"],
    ["expires_at", "1797454800"],
    ["t", "openfumes"]
  ]
}
```

`fuel` is optional; without it any fuel wins, but not DEF, kerosene or propane. In place of `fuel`, a pledge may carry `["for", "trucks"]`: it is then for the driver who settles whether semi trucks can fill up at the station, and no price wins it. Facility answers (kind 3667) settle it once two drivers agree, as they settle anything else there; the answer that makes it settled, by the second driver to agree, wins, whether it says yes or no. The pledger's own answer wins nothing. A pledge with both `fuel` and `for` is malformed. `amount` is whole sats. The one `p` tag is required. It names the scorer that may say who won, whose key `GET /v1/scorer` gives. Reports are shared between servers, and without this each server that saw the pledge would pick a winner of its own. A relay refuses a pledge that names another scorer than its own.

### Kind 3663: claim

Signed by the scorer, one per pledge won.

```json
{
  "kind": 3663,
  "content": "",
  "tags": [
    ["e", "<pledge event id>", "", "pledge"],
    ["e", "<report event id>", "", "report"],
    ["p", "<pledger pubkey>", "", "pledger"],
    ["p", "<reporter pubkey>", "", "reporter"],
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["amount", "500"],
    ["rules", "v3"]
  ]
}
```

`created_at` is that of the winning report, so publishing a claim again produces the same event id. A claim won by settling a question has `["for", "trucks", "yes" | "no"]`, and its `report` tag names the facility answer (kind 3667) that settled it. Before paying such a claim by itself, the pledger's app checks that the signed answer is the reporter's, at that station, in the pledge's lifetime, and says what the `for` tag says. Reports signed by the scorer key win nothing.

The zap request for a claim carries `["e", "<claim event id>"]`, `["p", "<reporter pubkey>"]`, `["k", "3663"]` and `["q", "<pledge event id>"]`, and its amount equals the claim's. A claim is paid when the scorer sees a valid zap receipt (kind 9735) that references it. The pledger's app passes the receipt on to the project's relay, because the reporter's wallet service may not be able to reach it.

### Paying once

A pledge is paid at most once.

- **One winner.** Only the scorer that a pledge names issues a claim for it, and only one.
- **One browser.** The app remembers what it paid by pledge, not by claim. It records a payment before it asks the wallet. While the outcome is unknown, it tries only the same invoice again.
- **Several devices.** Before the app asks the wallet, it publishes its zap request (kind 9734) on the server's relay, and then looks there for other requests by the same person for the same pledge. If there is one, it does not pay, and asks the person to look in their wallet. When two devices begin at the same moment, at least one of them sees the other. If the relay does not answer, nothing is paid.

Another app that pays claims has to do the same.

### Kind 33669: watch list with a reward

A watch list is a set of stations someone keeps an eye on. The app keeps lists on the device. Only a list whose owner turns on a reward is sent, as this event, signed by the owner. It is addressable: a newer event with the same `d` tag replaces the one before, and one with no stations turns the reward off. The list's name is never in it.

```json
{
  "kind": 33669,
  "content": "",
  "tags": [
    ["d", "<random id the app picks>"],
    ["p", "<scorer pubkey>", "", "scorer"],
    ["i", "osm:node:123456789"],
    ["i", "osm:way:2345"],
    ["k", "osm"],
    ["amount", "21"],
    ["daily", "10"],
    ["max", "210"],
    ["after", "259200"],
    ["cap", "2100"],
    ["since", "1797454800"],
    ["t", "openfumes"]
  ]
}
```

At time `t`, a station on the list offers `min(max, amount + daily × whole days since start)`, where start is the later of `since` and the station's newest price plus `after` seconds. A report that was [held back](#limits-on-what-one-person-earns) does not count as the newest price here, nor in the `pledge` tag below: for each fuel and payment type whose current price came from one, the newest report before it that was not held back counts. A station that never had a price starts at `since`. An [official price](#official-prices-in-quebec) counts as a price here: the station's newest is the later of the last report's and that of the last day on which it had an official one, which counts from 9:00 AM in Quebec, or from when the scorer got it if that was later. So no reward is offered where there is an official price of the day. The scorer keeps those days, so the same report at the same time always finds the same reward, and a claim never changes. The first accepted report of a fuel for cars or trucks (not DEF, kerosene or propane) that is not the owner's wins what is offered at the report's `created_at`, and the scorer issues a claim for it (kind 3663) with `["a", "33669:<owner pubkey>:<d>", "", "list"]` beside the `pledge` tag. The `pledge` tag then holds the SHA-256 of `<list address>|<station id>|<id of the report with the station's newest price, or "none">`, which stays the same for as long as the station goes without a price, so a list pays once for each such time. The app pays and remembers it the same way as a pledge.

All of a list's claims in one calendar month (UTC), paid or not, add up to no more than `cap`; the last may be cut short to fit. Once the cap is reached, the list's stations show no reward until the month ends.

Limits: 500 stations, `amount` at least 1, `max` at least `amount` and at most 5,000, `daily` at most 5,000, `after` from 1 to 30 days, `cap` from 1 to 1,000,000, and 20 lists with stations per person. A list outside them is ignored. Like a pledge, the one `p` tag must name this relay's scorer.

The owner's app pays a list's claim without asking when the reporter is established (see Rules above), the newest list on the relay still covers the station and the amount, and its own count of this month's payments stays under `cap`. It asks about the rest. When the reporter's wallet takes no less than more than the claim, it may pay up to `max`, and a receipt for more than the claim still marks a list's claim paid.

The relay keeps these events, and the scorer does not copy them to public relays.

## Anonymous reports

Every report is public and names a station and a time, so the reports of one key say where that key's owner goes. Someone can report under a key that the app made and that is not their Nostr account, but those reports can still be linked to each other. An anonymous report cannot: it is signed with a key that is used once.

A key that nobody knows also says nothing about whether to believe it. So an anonymous report carries a **pass**, which shows that it comes from a driver in good standing without showing which one. This is the idea behind [Privacy Pass](https://www.rfc-editor.org/rfc/rfc9576.html), with the blind signatures of [RFC 9474](https://www.rfc-editor.org/rfc/rfc9474.html).

### Getting and using passes

1. The app makes ten new keys, hides them, and asks the scorer to sign them. The request is signed by the person, in the manner of NIP-98.
2. The scorer gives passes to someone who has had reports accepted on at least 3 different days (UTC) in the last 90, under any of their keys. One person gets 10 in 7 days. It signs without seeing the keys.
3. The app removes the hiding. What is left is the scorer's signature on a key that the scorer has never seen.
4. An anonymous report is signed with one of those keys and carries its pass:

```json
["pass", "<pass key id>", "<salt>", "<signature>"]
```

The signature is RSABSSA-SHA384-PSS-Randomized with a 2048-bit key, in base64url, over the 32-byte salt (in hex here) followed by the text `openfumes pass <public key of the report>`. `GET /v1/passes` gives the public keys. The id is the first 16 hex digits of the SHA-256 of the key in DER form. There is one for each calendar month, and its passes are good until the end of the next month. The scorer drops a report whose pass is not genuine or not good at its `created_at`.

The app fetches passes before they are wanted, sends each anonymous report over a connection of its own, and gives its time to the minute.

### What an anonymous report can do

| | By name | Anonymous |
| --- | --- | --- |
| Set the current price | Yes | Yes, but not while a different price that two people confirmed is under 24 hours old |
| Confirm a price, or count towards `confirmed` | Yes | No. It might be from someone who already reported it |
| Earn points, or the bonus for a confirmed price | Yes | No |
| Win a pledge | Yes | No |
| Warn about a pump, or end a warning | Yes | No |
| Post to a Nostr feed | If they want | No |

A pass is good for one report. Another report with the same key is rejected as `pass_used`, also when the first was rejected. Names and charging prices cannot be reported anonymously yet.

### What this protects, and what it does not

- The public and other relays cannot link an anonymous report to a person, or two of them to each other.
- The scorer cannot either, from the passes. All it can tell is that the report came from someone who got passes in that month or the one before. With few such people, that says a lot. The app gets passes for everyone who can have them, to make that group larger.
- Whoever runs the server, or a login in front of it, can see the internet address a report comes from. So can the relay. Someone who needs to hide from them should use Tor or a VPN.
- A report at a small station at an odd hour, or one minute after a report by name nearby, can give someone away whatever the key.
- A pass cannot be taken away from one person, because nobody knows whose it is. That is why passes are few and why an anonymous report can do less.
- Three days of reporting make it slow to collect passes with many keys, not impossible. The same is true of reporting by name with many keys.

## Moving to another key

Nostr has no accepted way to move from one key to another (checked 2026-12-09; several proposals are open). OpenFumes has its own, for someone who holds both keys. It covers OpenFumes only: it does not say that the old key's Nostr account has ended.

A move is two events of kind 3665, one signed by each key. Nothing moves until the scorer has both.

```json
{ "kind": 3665, "pubkey": "<old key>", "tags": [["p", "<new key>", "", "to"]] }
{ "kind": 3665, "pubkey": "<new key>", "tags": [["p", "<old key>", "", "from"]] }
```

- Points, unpaid claims, open pledges and the pledger's record go to the new key. Later awards for the old key's reports do too.
- From then on both keys are one person. Neither can confirm the other's price or win the other's pledge, and they share the reporting limits.
- A key moves once. It cannot be moved to after it has itself moved. One person can have at most 16 keys.
- A claim between the two keys is dropped.
- A zap receipt for either key counts, so a payment made just before the move is not lost.
- Points award events already published keep the old key. To add up a person's points from the relay, follow the moves.

## Naming stations

A station with no name or brand in OpenStreetMap shows as "Gas station". Drivers can say what it is called, in an event of kind 3664.

These names are a layer of our own on top of OpenStreetMap. The app uses a name whether or not OpenStreetMap ever takes it, and a name that is turned down there stays in use here. A name that OpenStreetMap has comes first. The layer is published under the ODbL like the rest of the data.

```json
{
  "kind": 3664,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dngy5k"],
    ["name", "Corner Fuel"],
    ["evidence", "link", "https://example.com/corner-fuel"],
    ["client", "openfumes"],
    ["t", "openfumes"],
    ["alt", "The gas station here is called Corner Fuel"]
  ]
}
```

- `name`: required, up to 60 characters, in Unicode form NFKC without control characters, symbols or pictures, and not a web address. "Gas station" alone is not a name.
- `evidence`: required. `sign` when the reporter saw the name at the station, `receipt` when it is printed on their receipt, or `link` and the `https` address of a page that shows it, such as the station's own website or a map listing. The app shows these links so that others can check a name without going there. Anyone can give any link, so it shows which site each one goes to. The scorer never opens them.
- `contribute`: optional, as in [kind 3667](#kind-3667-what-a-driver-saw).
- `i`, `k` and `g` are as in a price report. The date must be within 10 minutes of when the event arrives. The scorer ignores names for stations that have one in OpenStreetMap.

**When a name shows, and when it counts.** A name shows in the app as soon as one driver gives it, marked as not confirmed, like a price does. While drivers disagree, the newest name shows. Each person has one vote per station, and a later one replaces it. A name counts as confirmed once two people give the same one. Two spellings are the same name when they match after ignoring capitals, accents, spaces, punctuation and a closing "gas station". The spelling most people used is shown. A different name takes over only when more people give it.

**Points.** When a station first gets a name, the first person who gave it earns 15 points (`station_name`) and the second earns 3 (`name_confirmation`). Each station pays once. Nothing is earned before the second person agrees, so inventing names for empty stations earns nothing alone. These awards are kind 3661 events without a `fuel` tag.

**Replaying.** Names and prices do not affect each other. `GET /v1/export/names.ndjson` gives each name report with the number of account moves before it. A name that has since reached OpenStreetMap still counts for points.

## What a station has

The station list has what OpenStreetMap says about each station, and drivers can confirm or correct it. `GET /v1/stations` gives it as `facilities`, where each is true or false. What nobody knows is left out, which is not the same as `false`. `has=trucks,def` asks only for stations that have each of these.

| Facility | Tags in OpenStreetMap |
| --- | --- |
| `trucks` | [`hgv`](https://wiki.openstreetmap.org/wiki/Key:hgv) is `yes`, `designated` or `only`, or `fuel:HGV_diesel=yes` |
| `regular`, `midgrade`, `premium` | `fuel:octane_87`, `fuel:octane_89`, `fuel:octane_91` to `93`, or `fuel:regular` and the like |
| `diesel` | `fuel:diesel`, `fuel:HGV_diesel=yes` |
| `def` | `fuel:adblue`, `fuel:DEF` |
| `taxfree_diesel` | `fuel:taxfree_diesel`, `fuel:off-road_diesel`, `fuel:dyed_diesel` |
| `ethanol_free` | `fuel:ethanol_free`, `fuel:e0` |
| `e85`, `unl88` | `fuel:e85`, `fuel:e15` or `fuel:octane_88` |
| `kerosene` | `fuel:kerosene` |
| `propane` | `fuel:propane`: filling a tank by the gallon |
| `propane_exchange` | None, so it is known only from drivers: swapping an empty tank for a full one, which has no price here |
| `open24` | `opening_hours=24/7` |
| `store` | `shop` is `convenience`, or another kind that sells food |
| `toilets`, `showers` | `toilets`, `shower` |
| `air` | `compressed_air` |
| `carWash`, `atm` | `car_wash`, `atm` |
| `payAtPump` | None, so it is known only from drivers |
| `cards`, `cash` | `payment:cards` or one for a kind of card, `payment:cash` |
| `selfService` | `self_service` |

Each fuel has a facility of the same name, which says whether the station sells it. Regular, midgrade, premium and diesel are asked for unless the station is marked as not selling them. Every other fuel is asked for only where it is marked as sold, by OpenStreetMap or by drivers.

`phone`, `hours` (as in `opening_hours`), `address` and `clearanceIn` (`maxheight`, in inches) come from OpenStreetMap only.

### Kind 3667: what a driver saw

```json
{
  "kind": 3667,
  "content": "",
  "tags": [
    ["i", "osm:node:123456789"],
    ["k", "osm"],
    ["g", "dngy5k"],
    ["facility", "trucks", "yes"],
    ["facility", "showers", "no"],
    ["contribute", "osm"],
    ["client", "openfumes"],
    ["t", "openfumes"],
    ["alt", "What a gas station has: trucks yes, showers no"]
  ]
}
```

- `facility`: one or more, each from the table above and at most once, with `yes` or `no`. Only for what the person has seen there.
- `contribute`: optional. `osm` says that the person agrees to their answers being added to OpenStreetMap under its [Contributor Terms](https://osmfoundation.org/wiki/Licence/Contributor_Terms). An app must ask before it adds this.
- `t`: optional, always `openfumes`, so that these events can be found on relays that carry everything.
- `i`, `k` and `g` are as in a price report. The date must be within 10 minutes of when the event arrives.

**When it counts.** Each person has one vote on each facility of a station, and a later one replaces it. Once two people say the same, it counts, also against OpenStreetMap. The opposite takes its place only when more people say so. Until then `facilitySuggestions` has what single drivers say. The app shows it, marked as the word of one driver, but `has` does not count it.

There are no points for this, so making up answers earns nothing. `GET /v1/station-facilities` lists what is confirmed and not yet in OpenStreetMap, for the United States only unless other countries are asked for. `forOsm` counts the people who agreed to it being added there.

### Truck stops

**One truck stop, several stations.** Most truck stops are drawn as two stations: the car pumps, which have the name and `hgv=no`, and the truck pumps, which often have no name. Often a `highway=services` area is drawn around both. The import joins them:

- A station without a name, or with the same one as the other, is part of another station in the same area. Where no area is drawn around both, they must be within 100 m, with at least one of them for trucks.
- The named one stands for both. It has everything that either has, and what the area is tagged with. `truckPumps` says where the truck pumps are when they are apart.
- The other has `partOf`. It is left out of the API unless someone reported a price or pledged sats at it, and it can still be reported on by its id.
- Car pumps marked `hgv=no` count as being for trucks only when their own truck stop has truck pumps. A station of another brand in the same area does not.

In the extract of 2026-12-11, 2,681 of 110,966 stations are part of another, and 2,895 are for trucks. Not every truck stop is tagged: 70 of 648 Love's and 30 of 481 Pilots are not marked as having room for trucks. A brand alone is not taken as proof, because the chains also run stations that trucks cannot use.

### A chain's own price page

Some chains post each store's prices on their website. The API gives such a station `pricePage`: `chain`, `site` and the `url` of that store's page. `kind` says how to find the prices there when they are not in sight at once: `below` when they are further down, `first` when the page lists stations with this one at its top, `all` when it lists all of the chain's, and `pick` when people look up the station. It is a link for people to open and nothing more. The scorer does not read the page, and what it says is never a report: it is not in `prices`, not in any event or export, earns no points, wins no pledge, and neither confirms nor replaces what a driver reported. The app offers it while the station has no `fresh` price, and always to someone about to pledge for a price there.

## Charging prices

What charging costs at a public charger is reported in an event of kind 3666, one for each price the reporter saw.

```json
{
  "kind": 3666,
  "content": "",
  "tags": [
    ["i", "afdc:123456"],
    ["k", "afdc"],
    ["g", "dngy5k"],
    ["observed_at", "1796850000"],
    ["speed", "fast"],
    ["cost", "kwh", "0.480"],
    ["cost", "session", "1.000"],
    ["currency", "USD"],
    ["client", "openfumes"],
    ["t", "openfumes"],
    ["alt", "Fast charging at City Garage: $0.48 per kWh plus $1.00 to start"]
  ]
}
```

- `i`: required. `afdc:<id>`, from the US Department of Energy's list. NIP-73 has no name for these yet. `k` is `afdc`.
- `speed`: required, `fast` or `slow`. A site can price its fast and its slow chargers differently, so each has its own price. The charger must have that speed.
- `cost`: one of `["cost", "free"]`, or `kwh`, `minute` or `hour` with an amount in dollars. A fee for each charge is added as a second tag, `["cost", "session", "<amount>"]`.
- The price is what a driver without a membership pays.
- `g`, `observed_at` and `currency` are as in a fuel price report, and the same clock rules apply.

**Scoring.** The rules are those for gas prices: the newest price counts, a second person confirms it, and points are the same. These things differ:

- A price is `fresh` for 7 days, `aging` until 30, `stale` until 90, and then `expired`, because charging prices change far less often.
- Two prices are the same when they are per the same thing and both the price and the fee are within half a cent.
- Accepted amounts are $0.05 to $2 per kWh, $0.01 to $3 per minute, $0.10 to $60 per hour, and a fee of up to $20.

Awards are kind 3661 events with the charger in `i`, and `speed` in place of `fuel`. `GET /v1/export/charging.ndjson` gives every accepted report with the number of account moves before it.

[The limits on what one person earns](#limits-on-what-one-person-earns) cover charging prices and gas prices together. So a replay has to take both kinds in the order they came: `afterReport` in the export is the `seq` of the last gas price report before it.

A driver's price is shown before the one in the federal list, until it expires. Pledges cannot be put on chargers yet.

## Later phases

Each later phase gets its own plan, written when its trigger is met. None changes the event format of Phase 1; each adds event kinds or rules on top.

| Phase | Adds | Build it when |
| --- | --- | --- |
| 2. Evidence and station posts | Higher points for evidence that others can check, duplicate-photo detection, signed-capture checks, and free self-posting for verified station owners | Wrong or junk reports start showing up, or station owners ask |
| 3. Challenges and stakes | A challenge window before a claim is issued, staked reporters, slashing for disproved reports, a points threshold to win pledges | Pots are large enough that someone tries to cheat them |
| 4. Funding and entity | An LLC, a paid bulk API with uptime terms, a project-funded bounty pool held in multisig | An organisation asks to pay for data, or pooled funds are needed |
| 5. AI operator | An agent handling disputes, support and fraud review, with prompts, policies and replay tests in the repository, and spending limits enforced in code | The workload is more than a few hours a week |
| Other countries | Canada is built. See [Countries](#countries). Official prices are, in Quebec. Other official feeds, and other countries, are not | Started at the owner's request |
| Station names | Reports of a station's name, sent back to OpenStreetMap. Built. See below | Enough names are confirmed to make a batch worth reviewing |
| EV charging | Charging stations and price reports from drivers are built. Pledges on chargers and prices by the time of day are not. See below | Started at the owner's request |
| Any time | A draft NIP for the event kinds | A second client reads or writes the events |

Rules that carry forward from the design work:

- Payout and scoring decisions stay in deterministic code. An AI never decides who gets paid.
- The project never holds other people's money on their behalf. Pooled custody is the design that would make it a money transmitter.
- Points are recognition. Do not promise that they convert to sats.
- Never seed the database from GasBuddy, OPIS or any scraper of them.

### Station names

Of the 110,942 US stations imported on 2026-12-09, 20,863 have no name or brand in OpenStreetMap and show as "Gas station". This phase pays reporters to fill those in and gives the names back to OpenStreetMap.

Reporting, confirming and showing names works as described in [Naming stations](#naming-stations), and does not depend on this. `GET /v1/station-names` lists the names that drivers agree on. `seen` counts the people who saw the sign, and `forOsm` those who agreed that OpenStreetMap gets the name. Only names with `seen` above zero and `forOsm` of two or more may be sent: OpenStreetMap does not accept names taken from other maps, and links are only for checking. Sending names and [facilities](#what-a-station-has) is done by a person on the admin page, and [docs/osm.md](../osm.md) says how. Once one is there, the next station import picks it up.

Pledges cannot be won by a name report yet.

OpenStreetMap's rules shape how the names are sent:

- The [Organised Editing Guidelines](https://osmfoundation.org/wiki/Organised_Editing_Guidelines) apply. They ask for a wiki page describing the activity, a post to the affected communities at least two weeks before it starts, and a hashtag in every changeset comment. The wiki page must also describe any measure of participants' performance, so it should explain the rewards.
- Every edit is made under the [Contributor Terms](https://osmfoundation.org/wiki/Licence/Contributor_Terms) by the account that submits it. Either reporters edit with their own OpenStreetMap accounts, or a project account submits batches that a person has reviewed. A project account needs reporters to agree that their names may be contributed.
- Edits made without reviewing each one fall under the [Automated Edits code of conduct](https://wiki.openstreetmap.org/wiki/Automated_Edits_code_of_conduct).
- Names must come from the sign at the station, not from another map or directory. That is why each report says which it was.

### EV charging

Public chargers are on the map, in the list and along a route, and drivers can report [what charging costs](#charging-prices).

- **Station data.** The US Department of Energy's [Alternative Fuels Data Center](https://afdc.energy.gov/stations) lists 84,842 public charging sites in the US (2026-12-09). Its [terms](https://developer.nlr.gov/terms) allow any use, but not naming the department as endorsing the app. `pnpm --filter @openfumes/import-stations chargers` builds `data/chargers.ndjson` from it. Ids are `afdc:<id>`.
- **What is kept.** Sites that are open to the public and working, with a CCS, NACS, J1772 or CHAdeMO plug. Household sockets and plugs for heavy trucks are left out.
- **Prices.** The list has a price for 12,382 of them, as free text, and 8,500 of those say only "Free". The app reads an amount from the plain forms, such as "$0.40 per kWh" or "$2 per hour". Anything else, such as a price that changes at 4 pm, is shown in the operator's words, because half understanding it would show the wrong price. The list does not say how old a price is.
- **Comparing.** The map and lists show the price per kilowatt-hour, or per hour. Chargers are not ranked by price, since the two cannot be compared without knowing the car.

Still open: prices that differ for members of a network or by the time of day, and pledges on chargers. Chargers built with certain federal funds must also share their real-time price through a free API, under [23 CFR 680.116(c)](https://www.law.cornell.edu/cfr/text/23/680.116). How many networks do so in practice has not been checked.
