# Links to a chain's own prices

Some chains post each store's prices on their website. Where no driver has reported a price in the last 24 hours, the
station page has a box above the prices, "See prices on loves.com", that opens that store's own page. A fresh report
takes the box away again.

It is only a link. The server never opens these pages, no price from them is stored, shown, published or exported, and
the app asks the chain's website for nothing until someone taps. The API has the link as `pricePage`, beside `prices`
and not in it.

## Which stations have one

| Chain | Page | Where the address is from | Stations (December 2026) |
| --- | --- | --- | --- |
| Pilot Flying J | `pilotcompany.com/locations/<store>` | `data/chain-stops.ndjson.xz` | 671 |
| Love's | `loves.com/locations/<state>/<town>/<store>` | `data/chain-stops.ndjson.xz` | 611 |
| TA, Petro | `ta-petro.com/location/<state>/<store>` | `data/chain-stops.ndjson.xz` | 329 |
| Sam's Club | `samsclub.com/club/<club>-<city>-<state>/fuel-center` | `data/price-pages.ndjson.xz` | 445 |

Both files come from the chains' store lists in [All The Places](https://www.alltheplaces.xyz) (CC0) and are made by
`pnpm --filter @openfumes/import-stations chain`. The scorer reads the second from `PRICE_PAGES_PATH`, by default
`price-pages.ndjson` beside the station list. Without the file, Sam's Club has no links.

A wrong link would say that one store's prices are another's, so the rule is stricter than for truck stops
(`packages/scoring/src/pricePages.ts`):

- The address has to be that of one store on the chain's own site, never a home page or a search.
- The station has the chain's name, or it is within 100 m of the store on the list and does not have the name of another
  chain. Many TAs are a Shell or a BP on the map, after the gas they sell.
- A Sam's Club has to have that name, within 600 m of the club.

To stop linking to a chain, remove its line from `PRICE_SITES` in that file.

## The prices are not imported

A chain's posted prices belong in OpenFumes only if its terms and robots.txt can be read and allow it, or the chain agrees.
No chain checked so far does. Do not work around a refusal or a bot check.
