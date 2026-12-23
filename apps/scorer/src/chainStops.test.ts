import { buildFacilitiesTemplate, type Facilities } from '@openfumes/protocol';
import { addChainStops, type ChainStop, type Station } from '@openfumes/scoring';
import { finalizeEvent, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, recorder, reference, station } from './testing.js';

// Three stations near each other: a truck stop OpenStreetMap says nothing about trucks at, one it says no at, and a stop
// that only Love's list has.
const SILENT = 'osm:node/1';
const SAYS_NO = 'osm:node/2';
const NEW = 'atp:loves_us/382';
const stop = (lat: number, lon: number, ref: string): ChainStop => ({ list: 'loves_us', ref, chain: "Love's", name: "Love's Travel Stop", brand: "Love's", lat, lon, region: 'PADD2', url: `https://www.loves.com/${ref}` });

function setup() {
  const list: Station[] = [station(SILENT, 38.5, -89.5), station(SAYS_NO, 38.6, -89.6, { facilities: { trucks: false } })];
  const { stations } = addChainStops(new Map(list.map((s) => [s.id, s])), [stop(38.5, -89.5, '1'), stop(38.6, -89.6, '2'), stop(38.7, -89.7, '382')]);
  const ctx = context([...stations.values()]);
  const db = openDb(':memory:');
  const { publish } = recorder();
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish });
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const get = async (url: string) => (await api.inject(url)).json();
  const view = async (id: string, has = '') => ((await get(`/v1/stations?bbox=-90,38,-89,39${has}`)) as { id: string }[]).find((s) => s.id === id);
  const says = (key: Uint8Array, stationId: string, facilities: Facilities): Promise<string> =>
    scorer.handleEvent(JSON.parse(JSON.stringify(finalizeEvent(buildFacilitiesTemplate({ stationId, lat: 38.7, lon: -89.7, facilities, forOsm: true, createdAt: NOW }), key))) as Event);
  return { get, view, says };
}

test("a chain's list marks a truck stop where OpenStreetMap says nothing, and says so", async () => {
  const s = setup();
  expect(await s.view(SILENT, '&has=trucks')).toMatchObject({ facilities: { trucks: true }, trucksFrom: 'chain', chain: { name: "Love's", url: 'https://www.loves.com/1' } });
  expect(await s.view(SILENT)).not.toHaveProperty('unconfirmed');
});

test('where OpenStreetMap says no, that stands', async () => {
  const s = setup();
  expect(await s.view(SAYS_NO, '&has=trucks')).toBeUndefined();
  expect(await s.view(SAYS_NO)).toMatchObject({ facilities: { trucks: false }, trucksFrom: 'osm' });
});

test('a stop that only the list has is an unconfirmed truck stop that takes reports', async () => {
  const s = setup();
  expect(await s.view(NEW, '&has=trucks')).toMatchObject({ name: "Love's Travel Stop", nameSource: 'chain', unconfirmed: true, trucksFrom: 'chain', facilities: { trucks: true } });
  expect(await s.says(keys.a, NEW, { trucks: true })).toBe('processed');
});

test('once two drivers confirm a new stop it is no longer unconfirmed, and it waits for a person to add it to the map', async () => {
  const s = setup();
  await s.says(keys.a, NEW, { trucks: true });
  await s.says(keys.b, NEW, { trucks: true });
  const view = await s.view(NEW);
  expect(view).toMatchObject({ trucksFrom: 'drivers', facilities: { trucks: true } });
  expect(view).not.toHaveProperty('unconfirmed');
  expect(await s.get('/v1/station-facilities')).toEqual([
    { stationId: NEW, facility: 'trucks', has: true, people: 2, forOsm: 2, at: NOW, lat: 38.7, lon: -89.7, name: "Love's Travel Stop", chain: "Love's", url: 'https://www.loves.com/382' },
  ]);
});

test('confirming the trucks at a station that OpenStreetMap has offers hgv=yes as usual', async () => {
  const s = setup();
  await s.says(keys.a, SILENT, { trucks: true });
  await s.says(keys.b, SILENT, { trucks: true });
  expect(await s.view(SILENT)).toMatchObject({ trucksFrom: 'drivers' });
  expect(await s.get('/v1/station-facilities')).toEqual([expect.objectContaining({ stationId: SILENT, facility: 'trucks', has: true })]);
});

test('a new stop that drivers say has no room for trucks leaves the map', async () => {
  const s = setup();
  await s.says(keys.a, NEW, { trucks: false });
  await s.says(keys.b, NEW, { trucks: false });
  expect(await s.view(NEW)).toBeUndefined();
});

test("the page with a store's prices is a link in the station's answer, and nothing in the prices or the export", async () => {
  const url = 'https://www.loves.com/locations/il/town/loves-travel-stop-town-9';
  const { stations } = addChainStops(new Map([[SILENT, station(SILENT, 38.5, -89.5)]]), [{ ...stop(38.5, -89.5, '9'), url }]);
  const db = openDb(':memory:');
  const scorer = new Scorer({ db, ctx: context([...stations.values()]), now: () => NOW, publish: recorder().publish });
  scorer.replay();
  const api = buildApi({ scorer, db, stations, reference, router: noRouter, now: () => NOW });
  const [view] = (await api.inject('/v1/stations?bbox=-90,38,-89,39')).json() as unknown[];
  expect(view).toMatchObject({ prices: [], pricePage: { chain: "Love's", site: 'loves.com', url } });
  expect((await api.inject('/v1/export/reports.ndjson')).body).toBe('');
});
