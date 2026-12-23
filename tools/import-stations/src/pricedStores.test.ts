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

test("Wawa's list does not say which stores have gas, so all are kept for a gas station to match", () => {
  expect(urls('wawa', [feature({ amenity: null, website: 'https://www.wawa.com/locations/0948' })])).toEqual(['https://www.wawa.com/locations/0948']);
});

const seed = (name: string) => JSON.parse(readFileSync(new URL(`../../../data/${name}`, import.meta.url), 'utf8')) as PricedStore[];

test('every entry in the seed files can be used', () => {
  expect([...seed('price-pages.seed.json'), ...seed('station-pages.seed.json')].flatMap((store) => pricedStoreProblem(store) ?? [])).toEqual([]);
});

test('station-pages.seed.json has our stations and their pages, and nothing else about a store', () => {
  const allowed = new Set(['list', 'station', 'url']);
  expect(seed('station-pages.seed.json').filter((store) => !('station' in store) || Object.keys(store).some((key) => !allowed.has(key)))).toEqual([]);
});
