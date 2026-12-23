# Links to a chain's own prices

Some chains post each store's prices on their website. Where no driver has reported a price in the last 24 hours, the
station page has a box above the prices, "See prices on loves.com", that opens that store's own page. A fresh report
takes the box away again.

It is only a link. The server never opens these pages, no price from them is stored, shown, published or exported, and
the app asks the chain's website for nothing until someone taps. The API has the link as `pricePage`, beside `prices`
and not in it.

## What we collect, and what we do not

- We link to any public page.
- Finding the addresses of a chain's price pages: slowly, and stop where a site refuses or asks whether you are human.
- The prices themselves are not collected.
- Only what the links need goes in this repository: the ids of our stations and the addresses of their pages, not a
  chain's full list of stores. Lists that are open data, such as All The Places, are different.

## Which stations have one

12,431 stations, December 2026:

| Owner | Page | Where the address is from | Stations |
| --- | --- | --- | --- |
| Pilot Flying J | the store | `chain-stops` | 671 |
| Love's | the store | `chain-stops` | 611 |
| TA, Petro | the store | `chain-stops` | 329 |
| 7-Eleven | the store | store list | 1,302 |
| Casey's | the store | store list | 1,002 |
| Kwik Trip, Kwik Star | the store | store list | 771 |
| RaceTrac | the store | store list | 507 |
| Maverik | the store | store list, and Maverik's sitemap for the address | 449 |
| Sam's Club | the club's fuel center | store list | 445 |
| Marathon | Marathon's station finder, opened on the station, which it lists first | `station-pages`, and the station's position in OpenStreetMap | 2,437 |
| Murphy USA, Murphy Express | the station finder, where people look up the station | the brand in OpenStreetMap | 1,255 |
| EG America: Cumberland Farms, Turkey Hill, Kwik Shop, Loaf 'N Jug, Quik Stop, Fastrac, Certified, Sprint | the store, with the prices further down | `station-pages` | 837 |
| ARCO, where Marathon runs it | the finder of ARCO Rewards, as for Marathon | as for Marathon | 706 |
| Wawa | the store | store list | 618 |
| GetGo | the store | `station-pages` | 162 |
| Parker's Kitchen, Sapp Bros., 24/7 Travel Stores, Enmarket | the store | by hand | 79 |
| Road Ranger, FAST STOP | one page for all stations | the brand in OpenStreetMap | 86 |
| BJ's Wholesale Club | one page, which shows one club at a time | the brand in OpenStreetMap | 147 |
| Stations with a website of their own | theirs | by hand | 17 |

The store lists are from [All The Places](https://www.alltheplaces.xyz) (CC0). Four files hold the addresses:

- `data/chain-stops.ndjson.xz`, the truck stops ([truck-stops.md](truck-stops.md)).
- `data/price-pages.seed.json`, looked up by hand: `list`, `station` and `url`. A station with
  its own website has `"list": "own"` and the owner's name as `chain`, with `"kind": "all"` when the page is for several.
- `data/station-pages.seed.json`, stations of chains whose page addresses no open list has: `station`, and the `url` of its
  page. They were looked up in December 2026 with the chains' own store finders, and only stations we have were kept. For
  Marathon and ARCO it says only which stations they post prices for; the link is made from our position of the station.
  A station that is new on the map gets no link from it until someone adds one.
- `data/price-pages.ndjson.xz`, all of these but the truck stops, with the stores on All The Places' lists.
  `pnpm --filter @openfumes/import-stations chain` makes it. The scorer reads it from `PRICE_PAGES_PATH`, by default
  `price-pages.ndjson` beside the station list. Without the file, only truck stops and one-page chains have links.

A wrong link would say that one store's prices are another's, so the rules are strict
(`packages/scoring/src/pricePages.ts`):

- The address has to look like that of one store on the chain's own site, never a home page. Where people have to scroll, pick or look for the station there, the box says so (`kind`).
- A truck stop has the chain's name, or it is within 100 m of the store on the list and does not have the name of another
  chain. Many TAs are a Shell or a BP on the map, after the gas they sell.
- Any other store goes to the nearest station within 600 m that has the chain's name. No page and no station is used twice.

**To add a chain**, open a few of its store pages in a browser. Only a page seen showing prices counts, not one with a
"check gas prices" title. Then add a line to `PRICE_SITES`, and its store list to
`tools/import-stations/src/pricedStores.ts` or its stations to `station-pages.seed.json`.
All The Places and OpenStreetMap have the addresses of most chains. For others, see what we collect, above. **To stop
linking to a chain**, remove its line.

## Checked, without public prices

Kroger and its sister stores (King Soopers, Fred Meyer, Smith's, Fry's, Dillons, Harris Teeter) show none. Sheetz and
Speedway send people to their apps. Shell, Chevron, Texaco, BP, Sunoco, Valero, Sinclair, Circle K, QuikTrip, Gulf, Costco
and Safeway had none on the station pages opened in December 2026.

## The prices are not imported

A chain's posted prices belong in OpenFumes only if its terms and robots.txt can be read and allow it, or the chain agrees.
No chain checked so far does. Do not work around a refusal or a bot check.
