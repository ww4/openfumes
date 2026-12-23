import { readFileSync } from 'node:fs';
import { pricedStoreProblem, pricePageOf, type PricedStore } from '@openfumes/scoring';
import type { AtpFeature } from './chainStops.js';
import { pricedStores } from './pricedStores.js';

const feature = (properties: AtpFeature['properties'], coordinates = [-84.5, 38.2]): AtpFeature => ({
  geometry: { type: 'Point', coordinates },
  properties: { ref: '1', amenity: 'fuel', 'addr:state': 'KY', 'addr:country': 'US', 'addr:city': 'Example', 'addr:street_address': '1 Main St.', ...properties },
});
const urls = (...args: Parameters<typeof pricedStores>) => pricedStores(...args).map((s) => s.url);

test("a Sam's Club gas station gets its fuel center page, and the club itself and other places are left out", () => {
  const club = (properties: AtpFeature['properties']) => feature({ ref: '12_fuel', 'addr:city': "St. Mary's Grove", ...properties });
  const stores = pricedStores('sams_club', [club({}), club({ ref: '12', amenity: null }), club({ 'addr:state': 'PR' })]);
  expect(stores).toEqual([{ list: 'sams_club', lat: 38.2, lon: -84.5, url: 'https://www.samsclub.com/club/12-st-marys-grove-ky/fuel-center' }]);
  expect(pricePageOf({ ...stores[0]! })?.site).toBe('samsclub.com');
});

test('a store list with the address of each store page is used as it is, once for each page', () => {
  const store = feature({ website: 'https://www.kwiktrip.com/locator/store?id=1' });
  expect(urls('kwik_trip', [store, store, feature({ website: null })])).toEqual(['https://www.kwiktrip.com/locator/store?id=1']);
});

test("Maverik's pages are found by town and house number, unless two share them", () => {
  const page = (path: string) => `<url><loc>https://locations.maverik.com/${path}</loc></url>`;
  const sitemap = page('ut') + page('ut/example') + page('ut/example/7-w-main-st') + page('ut/example/9-n-road') + page('ut/example/9-s-road');
  const at = (street: string) => feature({ 'addr:state': 'UT', 'addr:street_address': street });
  expect(urls('maverik', [at('7 West Main Street'), at('9 N Road'), at('8 Elsewhere')], sitemap)).toEqual(['https://locations.maverik.com/ut/example/7-w-main-st']);
});

test("the pages of EG America's stores are made from their addresses", () => {
  const eg = (name: string, street: string) => feature({ name, 'addr:state': 'PA', 'addr:city': 'EXAMPLE TOWN', 'addr:street_address': street });
  const found = pricedStores('eg_america_us', [eg('Turkey Hill', '320 N. Furnace St.'), eg('Turkey Hill', "1 O'Neil Rd"), eg('Somebody Else', '1 Main St')]);
  expect(found.map((s) => s.url)).toEqual(['https://www.turkeyhillcstores.com/stores-directory/pa/example-town/320-n-furnace-st-/']);
  expect(pricePageOf(found[0]!)).toMatchObject({ chain: 'Turkey Hill', kind: 'details' });
});

test('every entry written by hand can be used', () => {
  const byHand = JSON.parse(readFileSync(new URL('../../../data/price-pages.seed.json', import.meta.url), 'utf8')) as PricedStore[];
  expect(byHand.flatMap((store) => pricedStoreProblem(store) ?? [])).toEqual([]);
});
