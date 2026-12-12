import { buildFacilitiesTemplate, type Facilities } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { block } from './blocked.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, recorder, reference, station } from './testing.js';

const ID = 'osm:node/1';
const says = (key: Uint8Array, facilities: Facilities, stationId = ID, at = NOW): Event =>
  JSON.parse(JSON.stringify(finalizeEvent(buildFacilitiesTemplate({ stationId, lat: 38.5267, lon: -89.8419, facilities, forOsm: true, createdAt: at }), key)));

function setup(db: Db = openDb(':memory:')) {
  const ctx = context([station(ID, undefined, undefined, { facilities: { trucks: false, atm: true } })]);
  const { published, publish } = recorder();
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish });
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const get = async (url: string) => (await api.inject(url)).json();
  const view = async (has = '') => (await get(`/v1/stations?bbox=-90,38,-89,39${has}`))[0];
  return { db, scorer, published, get, view };
}

test('two drivers can correct what OpenStreetMap says', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(says(keys.a, { trucks: true, def: true }))).toBe('processed');
  expect(await s.view()).toMatchObject({ facilities: { trucks: false, atm: true }, facilitySuggestions: [{ facility: 'trucks', has: true, by: getPublicKey(keys.a) }, { facility: 'def', has: true }] });
  expect(await s.view('&has=trucks')).toBeUndefined();
  await s.scorer.handleEvent(says(keys.b, { trucks: true, atm: true }));
  expect((await s.view('&has=trucks')).facilities).toEqual({ trucks: true, atm: true });
  expect(await s.get('/v1/station-facilities')).toEqual([{ stationId: ID, facility: 'trucks', has: true, people: 2, forOsm: 2, at: NOW, lat: 38.5267, lon: -89.8419 }]);
  expect(s.published).toEqual([]);
});

test('answers survive a restart, and blocked people no longer count', async () => {
  const s = setup();
  for (const key of [keys.a, keys.b]) await s.scorer.handleEvent(says(key, { def: true }));
  expect(await s.scorer.handleEvent(says(keys.a, { def: true }))).toBe('duplicate');
  expect((await setup(s.db).view()).facilities.def).toBe(true);
  block(s.db, [getPublicKey(keys.b)], []);
  expect(await setup(s.db).view()).toMatchObject({ facilities: { trucks: false, atm: true }, facilitySuggestions: [{ facility: 'def' }] });
});

test('refuses a station that is not in the list, and a wrong date', async () => {
  const { scorer } = setup();
  expect(await scorer.handleEvent(says(keys.a, { def: true }, 'osm:node/9'))).toBe('invalid');
  expect(await scorer.handleEvent(says(keys.a, { def: true }, ID, NOW - 3600))).toBe('dropped_clock');
});
