import { addChainStops, type ChainStop } from './chain.js';
import { addPricePages, isSameStore, pricePageOf } from './pricePages.js';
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
