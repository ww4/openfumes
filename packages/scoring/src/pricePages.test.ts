import { addChainStops, type ChainStop } from './chain.js';
import { addPricePages, isSameStore, pricedStoreProblem, pricePageOf, type PricedStore } from './pricePages.js';
import type { Station } from './types.js';

const at = (metresNorth: number) => 38.5 + metresNorth / 110_540;
const station = (id: string, metresNorth: number, more: Partial<Station> = {}): Station => ({ id, name: 'Gas station', brand: null, lat: at(metresNorth), lon: -89.8, region: 'PADD2', ...more });
const byId = (...stations: Station[]) => new Map(stations.map((s) => [s.id, s]));
const URL_OF = 'https://www.loves.com/locations/il/town/loves-travel-stop-town-1';
const stop = (more: Partial<ChainStop> = {}): ChainStop => ({ list: 'loves_us', ref: '1', chain: "Love's", name: "Love's Travel Stop", brand: "Love's", lat: at(0), lon: -89.8, region: 'PADD2', url: URL_OF, ...more });

test('only a page of one store at a chain that posts prices there counts', () => {
  expect(pricePageOf({ list: 'loves_us', url: URL_OF })).toEqual({ chain: "Love's", site: 'loves.com', url: URL_OF });
  expect(pricePageOf({ list: 'pilot_flying_j', url: 'https://pilotcompany.com/locations/1' })?.site).toBe('pilotcompany.com');
  expect(pricePageOf({ list: 'travelcenters_of_america_us', url: 'https://www.ta-petro.com/location/il/ta-town/' })?.site).toBe('ta-petro.com');
  // A home page or a list of stores is not the store's page, and neither is one on another site.
  for (const url of ['https://www.loves.com/', 'https://www.loves.com/locations', 'http://www.loves.com/locations/il/town/x', 'https://loves.com.example/locations/il/town/x', 'not an address', undefined]) {
    expect(pricePageOf({ list: 'loves_us', ...(url && { url }) })).toBeNull();
  }
  expect(pricePageOf({ list: 'cat_scale_ca_us', url: URL_OF })).toBeNull();
});

test("a chain's station gets its page, on the map or only on the list", () => {
  const { stations } = addChainStops(byId(station('osm:node/1', 40, { name: "Love's" })), [stop(), stop({ ref: '2', lat: at(5000) })]);
  expect(stations.get('osm:node/1')?.pricePage?.url).toBe(URL_OF);
  expect(stations.get('atp:loves_us/2')?.pricePage?.site).toBe('loves.com');
});

test('a station under another name gets the page only at the same pumps, and never one of another chain', () => {
  const page = (metres: number, name: string) => addChainStops(byId(station('osm:node/1', metres, { name, brand: name })), [stop()]).stations.get('osm:node/1');
  expect(page(60, 'Shell')?.pricePage).toBeDefined();
  expect(page(60, 'Speedway')).toMatchObject({ chain: { ref: '1' } });
  expect(page(60, 'Speedway')?.pricePage).toBeUndefined();
  expect(page(200, 'Shell')?.pricePage).toBeUndefined();
  expect(isSameStore({ chain: 'TravelCenters of America', brand: 'TA' }, { name: 'Pilot', brand: null }, 10)).toBe(false);
});

test("a warehouse club's gas station gets its page by name and place", () => {
  const url = 'https://www.samsclub.com/club/1-town-il/fuel-center';
  const store = { list: 'sams_club', ref: '1', lat: at(0), lon: -89.8, url };
  const { stations, linked } = addPricePages(byId(station('osm:node/1', 50, { name: 'Shell' }), station('osm:node/2', 300, { name: "Sam's Club" }), station('osm:node/3', 900, { name: "Sam's Club" })), [store]);
  expect(linked).toBe(1);
  expect(stations.get('osm:node/2')?.pricePage).toEqual({ chain: "Sam's Club", site: 'samsclub.com', url });
  expect(stations.get('osm:node/2')?.chain).toBeUndefined();
  expect([stations.get('osm:node/1')?.pricePage, stations.get('osm:node/3')?.pricePage]).toEqual([undefined, undefined]);
});

test('each store goes to the nearest station of its chain, and no page or station is used twice', () => {
  const page = (n: number) => `https://www.kwiktrip.com/locator/store?id=${n}`;
  const store = (n: number, metres: number) => ({ list: 'kwik_trip', lat: at(metres), lon: -89.8, url: page(n) });
  const { stations, linked } = addPricePages(byId(station('osm:node/1', 0, { name: 'Kwik Star' }), station('osm:node/2', 300, { name: 'Kwik Trip' }), station('osm:node/3', 20, { name: 'Kwik Shop' })), [store(2, 260), store(1, 10)]);
  expect(linked).toBe(2);
  expect([stations.get('osm:node/1')?.pricePage?.url, stations.get('osm:node/2')?.pricePage?.url, stations.get('osm:node/3')?.pricePage]).toEqual([page(1), page(2), undefined]);
});

test('a page looked up by hand goes to its station, also after a mapper redrew it, and says so when it has several', () => {
  const own = { list: 'own', chain: 'Corner Fuel', url: 'https://fuel.example/prices' };
  const { stations } = addPricePages(byId(station('osm:way/9', 0, { was: ['osm:node/1'] }), station('osm:node/2', 500)), [{ ...own, station: 'osm:node/1' }, { ...own, station: 'osm:node/2', kind: 'all' }, { ...own, station: 'osm:node/404' }]);
  expect(stations.get('osm:way/9')?.pricePage).toEqual({ chain: 'Corner Fuel', site: 'fuel.example', url: own.url });
  expect(stations.get('osm:node/2')?.pricePage?.kind).toBe('all');
});

test('a chain with one page for all its stations gives it to each of them, by brand', () => {
  const { stations } = addPricePages(byId(station('osm:node/1', 0, { brand: 'Road Ranger' }), station('osm:node/2', 500, { name: 'Fast Stop' }), station('osm:node/3', 900, { brand: "BJ's Wholesale Club" }), station('osm:node/4', 1500, { brand: 'Murphy Express' })), []);
  expect(stations.get('osm:node/4')?.pricePage).toMatchObject({ site: 'murphyusa.com', kind: 'pick' });
  expect(stations.get('osm:node/3')?.pricePage).toEqual({ chain: "BJ's", site: 'bjs.com', url: 'https://www.bjs.com/gas', kind: 'pick' });
  expect(stations.get('osm:node/1')?.pricePage).toMatchObject({ site: 'roadrangerusa.com', kind: 'all' });
  expect(stations.get('osm:node/2')?.pricePage).toBeUndefined();
});

test('an address of EG America counts only with the store number at its end, where the prices are', () => {
  const url = 'https://www.cumberlandfarms.com/stores-directory/ma/town/1-main-st/';
  expect(pricePageOf({ list: 'cumberland_farms', url })).toBeNull();
  expect(pricePageOf({ list: 'cumberland_farms', url: `${url}000001/` })?.kind).toBe('below');
});

test("a finder's address is made from the station's own position", () => {
  const { stations } = addPricePages(byId(station('osm:node/1', 0, { brand: 'Marathon' }), station('osm:node/2', 500, { brand: 'Marathon' })), [{ list: 'marathon', station: 'osm:node/1' }, { list: 'arco', station: 'osm:node/404' }]);
  expect(stations.get('osm:node/1')?.pricePage).toEqual({ chain: 'Marathon', site: 'marathonfuel.com', url: 'https://www.marathonfuel.com/stations?location_search_origin=38.5,-89.8&location_search_radius=5', kind: 'first' });
  expect(stations.get('osm:node/2')?.pricePage).toBeUndefined();
  expect(pricedStoreProblem({ list: 'marathon', station: 'osm:node/1' })).toBeNull();
  expect(pricedStoreProblem({ list: 'marathon', lat: at(0), lon: -89.8 })).toMatch(/needs a station/);
  expect(pricedStoreProblem({ list: 'arco', station: 'osm:node/1', url: 'https://www.arcorewards.com/' })).toMatch(/no url/);
});

test('the website is named the way people know it', () => {
  expect(pricePageOf({ list: 'maverik', url: 'https://locations.maverik.com/ut/town/1-main-st' })?.site).toBe('maverik.com');
});

test('an entry that names no station and no known chain is skipped, and the import can say what is wrong with it', () => {
  const place = { lat: at(0), lon: -89.8 };
  const own = { list: 'own', chain: 'Corner Fuel', url: 'https://fuel.example/prices' };
  const unknown = { list: 'nobody', url: 'https://fuel.example/prices' };
  const here = byId(station('osm:node/1', 0, { name: 'Corner Fuel' }));
  expect(addPricePages(here, [{ ...own, ...place }, { ...unknown, ...place }, { ...unknown, station: 'osm:node/1' }]).linked).toBe(0);
  expect(pricedStoreProblem({ ...own, ...place })).toMatch(/needs a station/);
  expect(pricedStoreProblem({ ...unknown, ...place })).toMatch(/not a known list/);
  expect(pricedStoreProblem({ list: 'kwik_trip', url: 'https://www.kwiktrip.com/', ...place })).toMatch(/not the address of one store/);
  expect(pricedStoreProblem({ list: 'own', url: own.url, station: 'osm:node/1' })).toMatch(/needs a chain/);
  expect(pricedStoreProblem({ ...own } as PricedStore)).toMatch(/needs a station/);
  expect(pricedStoreProblem({ list: 'kwik_trip', url: 'https://www.kwiktrip.com/locator/store?id=1' } as PricedStore)).toMatch(/lat and lon/);
  expect(pricedStoreProblem({ ...own, station: 'osm:node/1' })).toBeNull();
});
