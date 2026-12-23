import { addChainStops, chainStationId, nameWords, type ChainStop } from './chain.js';
import type { Station } from './types.js';

// 0.001 degrees of latitude is about 110 m.
const at = (metresNorth: number) => 38.5 + metresNorth / 110_540;
const station = (id: string, metresNorth: number, more: Partial<Station> = {}): Station => ({ id, name: 'Gas station', brand: null, lat: at(metresNorth), lon: -89.8, region: 'PADD2', ...more });
const stop = (more: Partial<ChainStop> = {}): ChainStop => ({ list: 'loves_us', ref: '382', chain: "Love's", name: "Love's Travel Stop", brand: "Love's", lat: at(0), lon: -89.8, region: 'PADD2', ...more });
const run = (stations: Station[], stops: ChainStop[]) => addChainStops(new Map(stations.map((s) => [s.id, s])), stops);

test('a station within 300 m gets the listing, and nothing is added', () => {
  const { stations, attached, added } = run([station('osm:node/1', 200)], [stop({ url: 'https://www.loves.com/x' })]);
  expect({ attached, added }).toEqual({ attached: 1, added: 0 });
  expect(stations.get('osm:node/1')?.chain).toEqual({ list: 'loves_us', ref: '382', chain: "Love's", url: 'https://www.loves.com/x' });
});

test('of the stations close by, one already marked for trucks wins, then one with the same name, then the nearest', () => {
  const near = station('osm:node/1', 50);
  const named = station('osm:node/2', 150, { brand: "Love's" });
  const trucks = station('osm:node/3', 250, { facilities: { trucks: true } });
  expect([...run([near, named, trucks], [stop()]).stations.values()].filter((s) => s.chain).map((s) => s.id)).toEqual(['osm:node/3']);
  expect([...run([near, named], [stop()]).stations.values()].filter((s) => s.chain).map((s) => s.id)).toEqual(['osm:node/2']);
  expect([...run([near], [stop()]).stations.values()].filter((s) => s.chain).map((s) => s.id)).toEqual(['osm:node/1']);
});

test('truck pumps drawn apart give the listing to the station they belong to', () => {
  const { stations } = run([station('osm:node/1', 0, { brand: "Love's" }), station('osm:node/2', 100, { partOf: 'osm:node/1' })], [stop({ lat: at(100) })]);
  expect(stations.get('osm:node/1')?.chain).toBeDefined();
  expect(stations.get('osm:node/2')?.chain).toBeUndefined();
});

test('between 300 m and 1 km only a station with the same name or brand counts', () => {
  const far = [station('osm:node/1', 600, { name: "Love's Travel Stop #382" })];
  expect(run(far, [stop()])).toMatchObject({ attached: 1, added: 0 });
  const other = [station('osm:node/1', 600, { brand: 'Shell' })];
  const { stations, added } = run(other, [stop()]);
  expect(added).toBe(1);
  expect(stations.get('atp:loves_us/382')).toMatchObject({ name: "Love's Travel Stop", brand: "Love's", region: 'PADD2', chain: { chain: "Love's" } });
  expect(stations.get('osm:node/1')?.chain).toBeUndefined();
});

test('a stop that two lists have is added once, and the first list wins', () => {
  const scale = stop({ list: 'cat_scale_ca_us', ref: '9', chain: 'CAT Scale', name: 'Joe’s Truck Stop', brand: 'Joe’s Truck Stop', lat: at(120) });
  const { stations, added } = run([], [stop(), scale]);
  expect(added).toBe(1);
  expect([...stations.keys()]).toEqual(['atp:loves_us/382']);
});

test('a station that is gone does not count', () => {
  expect(run([station('osm:node/1', 0, { gone: 1 })], [stop()])).toMatchObject({ attached: 0, added: 1 });
});

test('a store number becomes a safe id', () => {
  expect(chainStationId({ list: 'roadys_us', ref: 'A 12/3' })).toBe('atp:roadys_us/A-12-3');
});

test('names are compared by the words that say whose they are', () => {
  expect(nameWords("Love's Travel Stop #382")).toEqual(['loves']);
  expect(nameWords('Flying J Travel Plaza')).toEqual(['flyingj']);
  expect(nameWords('TA Express')).toEqual(['ta']);
});

test("a station OpenStreetMap has no name for is listed as the store list's name; a named one keeps its own", () => {
  const { stations } = run(
    [station('osm:node/1', 0), station('osm:node/2', 5000, { name: 'Corner Fuel' }), station('osm:node/3', 10000, { chain: { list: 'x', ref: '1', chain: 'X' } })],
    [stop(), stop({ ref: '2', lat: at(5000) }), stop({ ref: '3', lat: at(10000), name: 'Exit 9 Plaza' })],
  );
  expect(stations.get('osm:node/1')?.listedAs).toEqual({ name: "Love's Travel Stop", from: "Love's" });
  expect(stations.get('osm:node/2')?.listedAs).toBeUndefined();
  // already on another list: keeps that listing, and still gets a name to go by
  expect(stations.get('osm:node/3')).toMatchObject({ chain: { list: 'x' }, listedAs: { name: 'Exit 9 Plaza' } });
});

test("a store list's address is kept for finding a station OpenStreetMap has no address for, and OpenStreetMap's wins", () => {
  const { stations } = run([station('osm:node/1', 0), station('osm:node/2', 5000, { address: '1 Main Street, Here' })], [stop({ address: '791 10th St, Carlin' }), stop({ ref: '2', lat: at(5000), address: '9 Other Rd, There' })]);
  expect(stations.get('osm:node/1')?.listedAddress).toBe('791 10th St, Carlin');
  expect(stations.get('osm:node/1')?.address).toBeUndefined();
  expect(stations.get('osm:node/2')?.listedAddress).toBeUndefined();
});
