import { buildChargeReportTemplate, buildMoveTemplate, parsePoints, type ChargeCost, type Charger, type Speed } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb, type Db } from './db.js';
import { Scorer } from './ingest.js';
import { context, keys, NOW, noRouter, recorder, reference, station } from './testing.js';
import type { ChargerView } from './views.js';

const [A, B] = [keys.a, keys.b].map(getPublicKey) as [string, string];
const charger: Charger = {
  id: 'afdc:1', name: 'City Garage', network: null, address: '', lat: 38.5, lon: -89.8, hours: null, customersOnly: false, teslaOnly: false, price: null,
  ports: [{ plug: 'ccs', kw: 350, fast: true, count: 2 }],
};
const COST: ChargeCost = { unit: 'kwh', mills: 480, session: 0 };

const says = (key: Uint8Array, over: { chargerId?: string; speed?: Speed; cost?: ChargeCost; at?: number } = {}): Event => {
  const { chargerId = charger.id, speed = 'fast', cost = COST, at = NOW } = over;
  const template = buildChargeReportTemplate({ chargerId, speed, cost, lat: 38.5, lon: -89.8, observedAt: at, createdAt: at, chargerName: 'City Garage' });
  return JSON.parse(JSON.stringify(finalizeEvent(template, key)));
};

function setup(db: Db = openDb(':memory:'), chargers = new Map([[charger.id, charger]])) {
  let time = NOW;
  const ctx = context([station('osm:node/1')]);
  const { published, publish } = recorder();
  const scorer = new Scorer({ db, ctx, chargers, now: () => time, publish });
  const api = buildApi({ scorer, db, stations: ctx.stations, chargers, reference, router: noRouter, now: () => time });
  const get = async (url: string) => (await api.inject(url)).json();
  const view = async () => ((await get('/v1/chargers?bbox=-90,38,-89,39')) as ChargerView[])[0]!;
  return { db, scorer, published, get, view, setTime: (t: number) => { time = t; } };
}

test("a driver's price shows on the charger, is confirmed by another, and both earn points", async () => {
  const s = setup();
  expect((await s.view()).reported).toEqual([]);
  expect(await s.scorer.handleEvent(says(keys.a))).toBe('processed');
  expect((await s.view()).reported).toEqual([{ speed: 'fast', cost: COST, observedAt: NOW, status: 'reported', freshness: 'fresh' }]);
  await s.scorer.handleEvent(says(keys.b));
  expect((await s.view()).reported[0]!.status).toBe('confirmed');
  const awards = s.published.map((t) => parsePoints(finalizeEvent(t, keys.c)));
  expect(awards.map((a) => a.ok && [a.value.pubkey, a.value.points, 'chargerId' in a.value && a.value.chargerId])).toEqual([[A, 30, 'afdc:1'], [B, 3, 'afdc:1'], [A, 5, 'afdc:1']]);
  expect(await s.get(`/v1/reporters/${A}`)).toMatchObject({ points: 35, accepted: 1, awards: [], chargeAwards: [{ reason: 'confirmed_bonus' }, { reason: 'price_change' }] });
  s.setTime(NOW + 91 * 86_400);
  expect((await s.view()).reported[0]!.freshness).toBe('expired');
});

test.each<[string, Event, string]>([
  ['a charger that is not in the list', says(keys.a, { chargerId: 'afdc:9' }), 'invalid'],
  ['a speed the charger does not have', says(keys.a, { speed: 'slow' }), 'invalid'],
  ['an absurd price', says(keys.a, { cost: { unit: 'kwh', mills: 48_000, session: 0 } }), 'invalid'],
  ['a wrong date', says(keys.a, { at: NOW - 5000 }), 'dropped_clock'],
])('refuses %s, and keeps nothing', async (_name, event, outcome) => {
  const s = setup();
  expect(await s.scorer.handleEvent(event)).toBe(outcome);
  expect(await s.get('/v1/leaderboard')).toEqual([]);
});

test('a replay gives the same prices and points, with a move in between, even once the charger is gone', async () => {
  const s = setup();
  const first = says(keys.a);
  await s.scorer.handleEvent(first);
  expect(await s.scorer.handleEvent(first)).toBe('duplicate');
  for (const signedBy of ['from', 'to'] as const) {
    await s.scorer.handleEvent(finalizeEvent(buildMoveTemplate({ from: A, to: B, signedBy }, NOW), signedBy === 'from' ? keys.a : keys.b));
  }
  s.setTime(NOW + 3600);
  await s.scorer.handleEvent(says(keys.b, { at: NOW + 3600 })); // the same person by now
  expect((await s.view()).reported[0]!.status).toBe('reported');
  await s.scorer.handleEvent(says(keys.c, { at: NOW + 3600 }));

  const again = setup(s.db);
  again.scorer.replay();
  expect(again.scorer.totals()).toEqual(s.scorer.totals());
  expect(again.scorer.totals().get(B)).toEqual({ points: 35, accepted: 2 });
  expect(again.scorer.costs(charger.id)).toEqual(s.scorer.costs(charger.id));
  expect(again.published).toEqual([]);
  const gone = setup(s.db, new Map());
  gone.scorer.replay();
  expect(gone.scorer.totals()).toEqual(s.scorer.totals());
});
