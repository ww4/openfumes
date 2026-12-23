import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { normalize, StationSearch } from './search.js';
import { context, noRouter, NOW, recorder, reference, station } from './testing.js';

const stations = [
  station('osm:node/1', 38.14, -84.91, { name: 'Frankfort Truck Stop', brand: 'Marathon', address: 'US 127, Frankfort' }),
  station('osm:node/2', 38.2, -84.87, { name: 'Speedway', brand: 'Speedway', address: 'Main Street, Frankfort' }),
  station('osm:node/3', 31.5, -94.1, { name: "Love's Travel Stop", brand: "Love's", chain: { list: 'loves_us', ref: '7', chain: "Love's" } }),
  station('osm:node/4', 38.2, -84.8, { name: 'Copilot Fuel' }),
  station('osm:node/5', 38.2, -84.8, { name: 'Old Truck Stop', gone: NOW }),
  station('osm:node/6', 38.2, -84.8, { name: 'Truck pumps', partOf: 'osm:node/1' }),
  station('osm:node/7', 31.5, -94.1, { name: 'Frankfort Fuel' }),
];

test('words count from their start, in any order, with punctuation ignored', () => {
  const search = new StationSearch(stations);
  const ids = (q: string, near: [number, number] | null = null) => search.find(q, near, 8).map((s) => s.id);
  expect(normalize("Love's  & Co.")).toBe('loves and co');
  expect(ids('loves')).toEqual(['osm:node/3']);
  expect(ids('truck frankfort')[0]).toBe('osm:node/1');
  expect(ids('pilot')).toEqual([]); // not inside "Copilot"
  expect(ids('old truck')).toEqual([]); // gone
  expect(ids('truck pumps')).toEqual([]); // only part of another station
  // A name that starts with the words comes first nearby; past that, nearer first
  expect(ids('frankfort', [-84.87, 38.2])).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/7']);
  expect(ids('frankfort', [-94.1, 31.5])).toEqual(['osm:node/7', 'osm:node/1', 'osm:node/2']);
  expect(ids('frankfort truck', [-84.87, 38.2])[0]).toBe('osm:node/1'); // "truck" is generic: not needed, but the one that has it comes first
  expect(ids('   ')).toEqual([]);
});

test('the API finds stations by name, nearest first, and refuses nonsense', async () => {
  const db = openDb(':memory:');
  const ctx = context(stations);
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish: recorder().publish });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const get = async (url: string) => (await api.inject(url)).json();
  expect((await get('/v1/search?q=frankfort&near=-84.87,38.2')).map((s: { id: string }) => s.id)).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/7']);
  expect((await get('/v1/search?q=frankfort+truck'))[0]).toMatchObject({ id: 'osm:node/1', name: 'Frankfort Truck Stop', address: 'US 127, Frankfort' });
  expect((await api.inject('/v1/search?q=a')).statusCode).toBe(400);
  expect((await api.inject(`/v1/search?q=${'x'.repeat(101)}`)).statusCode).toBe(400);
  expect((await get('/v1/search?q=frankfort&near=nonsense')).length).toBe(3);
});

test('generic words such as "travel center" are not needed, but rank a station that has them higher', () => {
  const search = new StationSearch([
    station('osm:way/1', 46.32, -122.91, { name: 'Space Age' }),
    station('osm:way/2', 46.32, -122.91, { name: 'Space Age Travel Center' }),
    station('osm:way/3', 38.2, -84.8, { name: 'Travel Center of Kentucky' }),
  ]);
  const ids = (q: string) => search.find(q, [-122.91, 46.32], 8).map((s) => s.id);
  expect(ids('space age travel center')).toEqual(['osm:way/2', 'osm:way/1']);
  expect(ids('travel center')).toEqual(['osm:way/2', 'osm:way/3']); // only generic words: then they are all needed
});

test('a typed address finds the stations at exactly that address, nearest first, and the API puts them first', async () => {
  const at = [
    station('osm:way/10', 45.446, -122.62, { name: 'Space Age', address: '4140 Southeast Harrison Street, Milwaukie' }),
    station('osm:way/11', 38.2, -84.87, { name: 'Speedway', address: '4140 Southeast Harrison Street, Frankfort' }),
    station('osm:way/12', 45.447, -122.62, { name: 'Harrison Fuel', address: '4142 Southeast Harrison Street, Milwaukie' }),
    station('osm:way/13', 40.72, -116.1, { name: 'ONE9 Travel Center', listedAddress: '791 10th St, Carlin' }),
  ];
  const search = new StationSearch(at);
  expect(search.atAddress('4140 SE Harrison St', [-122.6, 45.4], 8).map((s) => s.id)).toEqual(['osm:way/10', 'osm:way/11']);
  expect(search.atAddress('4140 SE Harrison St, Milwaukie, OR', null, 8).map((s) => s.id)).toEqual(['osm:way/10']);
  expect(search.atAddress('791 10th Street, Carlin, NV', null, 8).map((s) => s.id)).toEqual(['osm:way/13']); // from a store list
  expect(search.atAddress('Harrison', null, 8)).toEqual([]);

  const db = openDb(':memory:');
  const ctx = context(at);
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish: recorder().publish });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const found = (await api.inject('/v1/search?q=4140+SE+Harrison+St%2C+Milwaukie')).json() as { id: string; addressMatch?: true }[];
  expect(found[0]).toMatchObject({ id: 'osm:way/10', addressMatch: true });
  expect(found.filter((s) => s.addressMatch)).toHaveLength(1);
});
