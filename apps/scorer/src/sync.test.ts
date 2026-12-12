import { buildFacilitiesTemplate, type Facilities, type StationId } from '@openfumes/protocol';
import type { Station } from '@openfumes/scoring';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { moveStations, renamesOf } from './stations.js';
import { context, keys, noRouter, NOW, pledgeEvent, recorder, reference, reportEvent, station } from './testing.js';

// What happens when the nightly update brings a new station list.

const says = (key: Uint8Array, facilities: Facilities, at = NOW, stationId: StationId = 'osm:node/1'): Event =>
  JSON.parse(JSON.stringify(finalizeEvent(buildFacilitiesTemplate({ stationId, lat: 38.5267, lon: -89.8419, facilities, forOsm: true, createdAt: at }), key)));

/** A scorer started on this list, with what an earlier one stored in `db` */
function start(stations: Station[], db: Db = openDb(':memory:'), now = NOW) {
  const ctx = context(stations);
  const renamed = renamesOf(ctx.stations);
  moveStations(db, renamed);
  const scorer = new Scorer({ db, ctx, now: () => now, publish: recorder().publish, renamed });
  scorer.replay();
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => now });
  const get = async (url: string) => (await api.inject(url)).json();
  return { db, scorer, get, view: async () => (await get('/v1/stations?bbox=-90,38,-89,39')) as { id: string; facilities: Facilities }[] };
}

test('the newer word counts: drivers over an older map, a later mapper over drivers', async () => {
  const first = start([station('osm:node/1', undefined, undefined, { facilities: { showers: false } })]);
  for (const key of [keys.a, keys.b]) await first.scorer.handleEvent(says(key, { showers: true }));
  expect((await first.view())[0]!.facilities).toEqual({ showers: true });

  // A mapper took the tag away a day later.
  const later = start([station('osm:node/1', undefined, undefined, { facilities: {}, changed: { showers: NOW + 86_400 } })], first.db, NOW + 2 * 86_400);
  expect((await later.view())[0]!.facilities ?? {}).toEqual({});
  expect(await later.get('/v1/station-facilities')).toEqual([]);
  expect(await later.get('/v1/station-overruled')).toMatchObject([{ stationId: 'osm:node/1', facility: 'showers', drivers: true, osm: null, driversAt: NOW, osmAt: NOW + 86_400 }]);

  // Drivers saw showers again after that.
  await later.scorer.handleEvent(says(keys.c, { showers: true }, NOW + 2 * 86_400));
  expect((await later.view())[0]!.facilities).toEqual({ showers: true });
  expect(await later.get('/v1/station-overruled')).toEqual([]);
});

test('a redrawn station keeps its prices, points and pledges', async () => {
  const first = start([station('osm:node/1')]);
  expect(await first.scorer.handleEvent(pledgeEvent(keys.c))).toBe('processed');
  expect(await first.scorer.handleEvent(reportEvent(keys.a))).toBe('processed');
  const points = first.scorer.totals().get(getPublicKey(keys.a));
  expect(points?.accepted).toBe(1);

  const redrawn = start([station('osm:way/2', undefined, undefined, { was: ['osm:node/1'] })], first.db, NOW + 60);
  expect((await redrawn.view()).map((s) => s.id)).toEqual(['osm:way/2']);
  expect(redrawn.scorer.station('osm:way/2')?.prices).toHaveLength(1);
  expect(redrawn.scorer.totals().get(getPublicKey(keys.a))).toEqual(points);
  expect(redrawn.scorer.pledges.openAt('osm:way/2', NOW + 60)).toHaveLength(1);
  // An app that has not loaded the new list yet still reaches the station.
  expect(await redrawn.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }))).toBe('processed');
  expect(redrawn.scorer.station('osm:way/2')?.prices).toHaveLength(1);
});

test('a station that is gone is hidden and takes nothing new, but what was said still counts', async () => {
  const first = start([station('osm:node/1')]);
  await first.scorer.handleEvent(reportEvent(keys.a));
  const before = first.scorer.totals();

  const gone = start([station('osm:node/1', undefined, undefined, { gone: NOW + 30 })], first.db, NOW + 60);
  expect(await gone.view()).toEqual([]);
  expect(gone.scorer.totals()).toEqual(before);
  expect(await gone.scorer.handleEvent(reportEvent(keys.b, { at: NOW + 60 }))).toBe('invalid');
  expect(await gone.scorer.handleEvent(says(keys.b, { atm: true }, NOW + 60))).toBe('invalid');
  expect(await gone.scorer.handleEvent(pledgeEvent(keys.c, { at: NOW + 60 }))).toBe('invalid');
});
