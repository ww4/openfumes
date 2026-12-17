import { buildMoveTemplate, buildStationNameTemplate, parsePoints, UNNAMED, type NameEvidence } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, noRouter, NOW, pledgeEvent, recorder, reference, reportEvent, station } from './testing.js';

const [A, B] = [keys.a, keys.b].map(getPublicKey) as [string, string];
const BLANK = 'osm:node/1';
const unnamed = { ...station(BLANK), name: UNNAMED };

const says = (key: Uint8Array, name: string, stationId = BLANK, at = NOW, evidence: NameEvidence = { from: 'sign' }): Event =>
  JSON.parse(JSON.stringify(finalizeEvent(buildStationNameTemplate({ stationId, lat: 38.5267, lon: -89.8419, name, evidence, forOsm: true, createdAt: at }), key)));

function setup(db: Db = openDb(':memory:'), first = unnamed) {
  const ctx = context([first, station('osm:node/2')]);
  const { published, publish } = recorder();
  const scorer = new Scorer({ db, ctx, now: () => NOW, publish });
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const get = async (url: string) => (await api.inject(url)).json();
  const view = async () => (await get('/v1/stations?bbox=-90,38,-89,39')).find((s: { id: string }) => s.id === BLANK);
  return { db, scorer, published, get, view, api };
}

test('a name shows at once as one driver\'s word, and counts once two agree', async () => {
  const s = setup();
  expect(await s.view()).toMatchObject({ name: UNNAMED, nameSource: null, nameSuggestions: [] });
  expect(await s.scorer.handleEvent(says(keys.a, 'Corner Fuel'))).toBe('processed');
  expect(await s.view()).toMatchObject({ name: 'Corner Fuel', nameSource: 'driver', nameSuggestions: [{ name: 'Corner Fuel', by: A, link: null }] });
  expect(s.published).toEqual([]);
  expect(await s.get('/v1/station-names')).toEqual([]);
  await s.scorer.handleEvent(says(keys.b, 'corner fuel'));
  expect(await s.view()).toMatchObject({ name: 'Corner Fuel', nameSource: 'drivers', nameSuggestions: [] });
  expect(await s.get('/v1/station-names')).toEqual([{ stationId: BLANK, name: 'Corner Fuel', people: 2, seen: 2, forOsm: 2, lat: 38.5267, lon: -89.8419 }]);

  const awards = s.published.map((t) => parsePoints(finalizeEvent(t, keys.c)));
  expect(awards.map((a) => a.ok && [a.value.pubkey, a.value.points, a.value.reason])).toEqual([[A, 15, 'station_name'], [B, 3, 'name_confirmation']]);
  expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ points: 15, accepted: 1, awards: [], nameAwards: [{ stationId: BLANK, points: 15, reason: 'station_name' }] });
});

test('a page given as evidence is passed on with the name', async () => {
  const s = setup();
  const evidence = { from: 'link' as const, url: 'https://maps.app.goo.gl/abc123' };
  await s.scorer.handleEvent(says(keys.a, 'Corner Fuel', BLANK, NOW, evidence));
  expect(await s.view()).toMatchObject({ nameSuggestions: [{ link: evidence.url }], nameLinks: [] });
  await s.scorer.handleEvent(says(keys.b, 'Corner Fuel'));
  expect(await s.view()).toMatchObject({ name: 'Corner Fuel', nameLinks: [evidence.url] });
  expect(await s.get('/v1/station-names')).toMatchObject([{ people: 2, seen: 1 }]);
});

test('the name is used for claims too', async () => {
  const s = setup();
  await s.scorer.handleEvent(says(keys.a, 'Corner Fuel'));
  await s.scorer.handleEvent(says(keys.b, 'Corner Fuel'));
  await s.scorer.handleEvent(pledgeEvent(keys.c, { at: NOW - 60 }));
  await s.scorer.handleEvent(reportEvent(keys.a));
  expect((await s.get(`/v1/claims?reporter=${A}`))[0].stationName).toBe('Corner Fuel');
});

test.each<[string, Event]>([
  ['a station that has a name', says(keys.a, 'Mine', 'osm:node/2')],
  ['a station that is not in the list', says(keys.a, 'Mine', 'osm:node/9')],
])('refuses to name %s', async (_name, event) => {
  const s = setup();
  expect(await s.scorer.handleEvent(event)).toBe('invalid');
});

test('refuses a wrong date and a repeated event', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(says(keys.a, 'Shell', BLANK, NOW - 5000))).toBe('dropped_clock');
  const event = says(keys.a, 'Shell');
  await s.scorer.handleEvent(event);
  expect(await s.scorer.handleEvent(event)).toBe('duplicate');
});

test('a replay gives the same names and points, with a move between two names', async () => {
  const s = setup();
  await s.scorer.handleEvent(reportEvent(keys.a));
  await s.scorer.handleEvent(says(keys.a, 'Shell'));
  for (const signedBy of ['from', 'to'] as const) {
    await s.scorer.handleEvent(finalizeEvent(buildMoveTemplate({ from: A, to: B, signedBy }, NOW), signedBy === 'from' ? keys.a : keys.b));
  }
  await s.scorer.handleEvent(says(keys.b, 'Shell')); // the same person by now
  expect(await s.view()).toMatchObject({ nameSource: 'driver', nameSuggestions: [{ name: 'Shell', by: B, link: null }] });
  await s.scorer.handleEvent(says(keys.c, 'Shell'));
  const again = setup(s.db);
  again.scorer.replay();
  expect(again.scorer.totals()).toEqual(s.scorer.totals());
  expect(again.scorer.totals().get(B)).toEqual({ points: 45, accepted: 2 });
  expect(await again.view()).toMatchObject({ name: 'Shell', nameSource: 'drivers' });
  expect(await again.get(`/v1/reporters/${B}`)).toMatchObject({ nameAwards: [{ points: 15 }] });
  expect(again.published).toEqual([]);
});

test('once OpenStreetMap has a name it is used, and the points stay', async () => {
  const s = setup();
  await s.scorer.handleEvent(says(keys.a, 'Corner Fuel'));
  await s.scorer.handleEvent(says(keys.b, 'Corner Fuel'));
  const later = setup(s.db, { ...unnamed, name: 'Corner Fuel & Deli' });
  later.scorer.replay();
  expect(await later.view()).toMatchObject({ name: 'Corner Fuel & Deli', nameSource: 'osm' });
  expect(later.scorer.totals().get(A)!.points).toBe(15);
  expect(await later.get('/v1/station-names')).toEqual([]);
});

test('the export has every name report, with the moves before it', async () => {
  const s = setup();
  const event = says(keys.a, 'Corner Fuel');
  await s.scorer.handleEvent(event);
  const { body } = await s.api.inject('/v1/export/names.ndjson');
  expect(JSON.parse(body)).toEqual({ afterMove: 0, event: JSON.parse(JSON.stringify(event)) });
});

test('while drivers disagree, the newest name shows', async () => {
  const s = setup();
  await s.scorer.handleEvent(says(keys.a, 'Shell'));
  await s.scorer.handleEvent(says(keys.b, 'Marathon'));
  expect(await s.view()).toMatchObject({ name: 'Marathon', nameSource: 'driver' });
  await s.scorer.handleEvent(says(keys.c, 'Shell'));
  expect(await s.view()).toMatchObject({ name: 'Shell', nameSource: 'drivers' });
});

test('the public map gets the name, but not who suggested it', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(says(keys.a, 'Corner Fuel'))).toBe('processed');
  const res = await s.api.inject({ url: '/v1/stations?bbox=-90,38,-89,39', headers: { 'x-openfumes-public': '1' } });
  const seen = res.json().find((x: { id: string }) => x.id === BLANK);
  expect(seen).toMatchObject({ name: 'Corner Fuel', nameSource: 'driver', nameSuggestions: [] });
  expect(res.body).not.toContain(A);
});
