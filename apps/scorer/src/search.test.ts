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
  expect(ids('truck frankfort')).toEqual(['osm:node/1']);
  expect(ids('pilot')).toEqual([]); // not inside "Copilot"
  expect(ids('old truck')).toEqual([]); // gone
  expect(ids('truck pumps')).toEqual([]); // only part of another station
  // A name that starts with the words comes first nearby; past that, nearer first
  expect(ids('frankfort', [-84.87, 38.2])).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/7']);
  expect(ids('frankfort', [-94.1, 31.5])).toEqual(['osm:node/7', 'osm:node/1', 'osm:node/2']);
  expect(ids('frankfort truck', [-84.87, 38.2])).toEqual(['osm:node/1']);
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
