import { getPublicKey } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { osrmRouter, RouterBusy } from './router.js';
import { context, keys, noRouter, NOW, recorder, reference, reportEvent, SCORER_PUBKEY, station } from './testing.js';
import type { ActivityView, RouteStation, RouteView, StationView } from './views.js';

const stations = [
  station('osm:node/1', 38.5, -89.9),
  station('osm:node/2', 38.5, -89.7),
  station('osm:node/3', 38.5, -89.5),
  station('osm:node/4', 45, -100),
];
const line = [[-90, 38.5], [-89, 38.5]];

function setup(fetchFn?: typeof fetch, ctx = context(stations)) {
  const db = openDb(':memory:');
  let time = NOW;
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => time });
  const api = buildApi({
    scorer, db, stations: ctx.stations, reference, now: () => time,
    router: osrmRouter('https://router.example', fetchFn ?? (async () => Response.json({ code: 'Ok', routes: [{ distance: 87000, duration: 3600, geometry: { coordinates: line } }] }))),
  });
  return { db, scorer, api, setTime: (t: number) => { time = t; } };
}
const BOX = '/v1/stations?bbox=-90,38,-89,39';
const route = (body: object = {}) => ({
  method: 'POST' as const, url: '/v1/route', payload: { from: [-90, 38.5], to: [-89, 38.5], fuel: 'regular', ...body },
});

test('a station without reports has estimates for every fuel', async () => {
  const { api } = setup();
  const res = await api.inject(BOX);
  expect(res.headers['access-control-allow-origin']).toBe('*');
  const views = res.json<StationView[]>();
  expect(views.map((v) => v.id).sort()).toEqual(['osm:node/1', 'osm:node/2', 'osm:node/3']);
  expect(views[0]).toEqual({
    id: expect.any(String), name: expect.any(String), brand: null, lat: 38.5, lon: expect.any(Number),
    prices: [], pumps: [], estimate: { regular: 3000, midgrade: 3400, premium: 3800, diesel: 4000 },
    potSats: 0, verifiedSats: 0, pledgeCount: 0, nameSource: 'osm', nameSuggestions: [], nameLinks: [],
    country: 'US', currency: 'USD', unit: 'gal',
  });
});

test('a report replaces the estimate until it expires', async () => {
  const { api, scorer, setTime } = setup();
  await scorer.handleEvent(reportEvent(keys.a));
  const view = async () => (await api.inject(BOX)).json<StationView[]>().find((v) => v.id === 'osm:node/1')!;
  expect((await view()).prices).toEqual([
    { fuel: 'regular', payment: 'credit', mills: 2899, observedAt: NOW, status: 'reported', freshness: 'fresh', evidence: null },
  ]);
  expect((await view()).estimate).toEqual({ midgrade: 3400, premium: 3800, diesel: 4000 });
  setTime(NOW + 14 * 86_400);
  expect((await view()).prices[0]?.freshness).toBe('expired');
  expect((await view()).estimate.regular).toBe(3000);
});

test('a pump that charged something else is warned about for a week', async () => {
  const { api, scorer, setTime } = setup();
  await scorer.handleEvent(reportEvent(keys.a, { prices: [{ fuel: 'regular', mills: 3099, payment: 'credit', evidence: 'receipt', pumpMills: 3899 }] }));
  const view = async () => (await api.inject(BOX)).json<StationView[]>().find((v) => v.id === 'osm:node/1')!;
  expect(await view()).toMatchObject({
    prices: [{ mills: 3099, evidence: 'receipt' }],
    pumps: [{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: NOW, people: 1 }],
  });
  setTime(NOW + 7 * 86_400);
  expect((await view()).pumps).toEqual([]);
});

test('E85 is reported and shown like any fuel', async () => {
  const { api, scorer } = setup();
  await scorer.handleEvent(reportEvent(keys.a, { prices: [{ fuel: 'e85', mills: 2299, payment: 'credit' }] }));
  const view = (await api.inject(BOX)).json<StationView[]>().find((v) => v.id === 'osm:node/1')!;
  expect(view.prices.map((p) => [p.fuel, p.mills])).toEqual([['e85', 2299]]);
});

test.each([
  ['/v1/stations', 'bbox'],
  ['/v1/stations?bbox=1,2,3', 'bbox'],
  ['/v1/stations?bbox=-90,38,-89,x', 'bbox'],
  ['/v1/stations?bbox=-89,38,-90,39', 'bbox'],
  ['/v1/stations?bbox=-93,38,-89,39', 'Zoom in'],
  ['/v1/stations?bbox=-90,35,-89,39', 'Zoom in'],
])('%s is refused', async (url, message) => {
  const res = await setup().api.inject(url);
  expect(res.statusCode).toBe(400);
  expect(res.json().message).toContain(message);
});

test('an area with more than 500 stations returns 500: reported ones, then those nearest the middle', async () => {
  const db = openDb(':memory:');
  const ctx = context(Array.from({ length: 900 }, (_, i) => station(`osm:node/${i + 1}`, 38.5 + i / 10_000, -89.5)));
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW });
  await scorer.handleEvent(reportEvent(keys.a, { stationId: 'osm:node/777' }));
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW });
  const views = (await api.inject(BOX)).json<StationView[]>();
  expect(views).toHaveLength(500);
  expect(views[0]?.id).toBe('osm:node/777');
  // The box is centred on 38.5, where the list starts.
  expect(views.some((v) => v.id === 'osm:node/1')).toBe(true);
  expect(views.some((v) => v.id === 'osm:node/900')).toBe(false);
});

describe('route', () => {
  test('lists stations in driving order and marks the cheapest recent credit price', async () => {
    const { api, scorer } = setup();
    await scorer.handleEvent(reportEvent(keys.a, { stationId: 'osm:node/1', mills: 2999 }));
    await scorer.handleEvent(reportEvent(keys.a, { stationId: 'osm:node/2', mills: 2899 }));
    await scorer.handleEvent(
      reportEvent(keys.a, { stationId: 'osm:node/3', prices: [{ fuel: 'regular', mills: 2799, payment: 'cash' }] }),
    );
    const body = (await api.inject(route())).json<{ distanceM: number; durationS: number; line: unknown; stations: RouteStation[] }>();
    expect(body).toMatchObject({ distanceM: 87000, durationS: 3600, line });
    expect(body.stations.map((s) => [s.id, s.cheapest])).toEqual([
      ['osm:node/1', false],
      ['osm:node/2', true],
      ['osm:node/3', false],
    ]);
  });

  test('marks exactly one of two equal prices', async () => {
    const { api, scorer } = setup();
    for (const stationId of ['osm:node/1', 'osm:node/2']) await scorer.handleEvent(reportEvent(keys.a, { stationId }));
    const { stations } = (await api.inject(route())).json<{ stations: RouteStation[] }>();
    expect(stations.filter((s) => s.cheapest)).toHaveLength(1);
  });

  test('a stale price is never the cheapest', async () => {
    const { api, scorer, setTime } = setup();
    await scorer.handleEvent(reportEvent(keys.a));
    setTime(NOW + 72 * 3600);
    const { stations } = (await api.inject(route())).json<{ stations: RouteStation[] }>();
    expect(stations.some((s) => s.cheapest)).toBe(false);
  });

  test.each([{ fuel: 'jet_a' }, { from: [0] }, { to: [-89, 91] }, { to: undefined }, { from: ['a', 'b'] }])(
    'refuses %j',
    async (body) => expect((await setup().api.inject(route(body))).statusCode).toBe(400),
  );

  test('reports a missing route and a broken router differently', async () => {
    const none = setup(async () => Response.json({ code: 'NoRoute' }, { status: 400 }));
    expect((await none.api.inject(route())).statusCode).toBe(404);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const down = setup(async () => { throw new Error('refused'); });
    expect((await down.api.inject(route())).statusCode).toBe(502);
    log.mockRestore();
    const busy = setup();
    const db = openDb(':memory:');
    const limited = buildApi({ scorer: busy.scorer, db, stations: new Map(), reference, now: () => NOW, router: { credit: null, find: async () => { throw new RouterBusy('quota'); } } });
    expect((await limited.inject(route())).statusCode).toBe(503);
  });

  test('browsers may send JSON from another origin', async () => {
    const res = await setup().api.inject({
      method: 'OPTIONS', url: '/v1/route',
      headers: { origin: 'https://app.example', 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type' },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('*');
  });
});

describe('reporters', () => {
  test('points, accepted reports and newest awards', async () => {
    const { api, scorer } = setup();
    await scorer.handleEvent(reportEvent(keys.a));
    await scorer.handleEvent(reportEvent(keys.b));
    const body = (await api.inject(`/v1/reporters/${getPublicKey(keys.a)}`)).json();
    expect(body).toMatchObject({ points: 35, accepted: 1 });
    expect(body.awards.map((a: { reason: string }) => a.reason)).toEqual(['confirmed_bonus', 'price_change']);
    expect((await api.inject('/v1/leaderboard')).json()).toEqual([
      { pubkey: getPublicKey(keys.a), points: 35, accepted: 1 },
      { pubkey: getPublicKey(keys.b), points: 3, accepted: 1 },
    ]);
  });

  test('a key with no reports has zero points, and a malformed key is refused', async () => {
    const { api } = setup();
    expect((await api.inject(`/v1/reporters/${'0'.repeat(64)}`)).json()).toEqual({ movedTo: null, days: 0, points: 0, accepted: 0, awards: [], nameAwards: [], chargeAwards: [] });
    expect((await api.inject('/v1/reporters/npub1x')).statusCode).toBe(400);
  });
});

test('a person can look back at what they reported, with what did not count', async () => {
  const { api, scorer, setTime } = setup();
  setTime(NOW - 7200);
  await scorer.handleEvent(reportEvent(keys.a, { at: NOW - 7200 }));
  await scorer.handleEvent(reportEvent(keys.b, { at: NOW - 7100 }));
  setTime(NOW);
  await scorer.handleEvent(reportEvent(keys.a, { stationId: 'osm:node/2', prices: [{ fuel: 'regular', mills: 2999, payment: 'cash' }, { fuel: 'diesel', mills: 9000, payment: 'credit' }] }));
  const past = async (key: Uint8Array) => (await api.inject(`/v1/reporters/${getPublicKey(key)}/reports`)).json();
  expect(await past(keys.a)).toEqual([
    {
      id: expect.any(String), observedAt: NOW, place: 'Station osm:node/2', points: 30, charge: null, currency: 'USD', unit: 'gal',
      prices: [{ fuel: 'regular', payment: 'cash', mills: 2999, rejected: null }, { fuel: 'diesel', payment: 'credit', mills: 9000, rejected: 'out_of_band' }],
    },
    // 30 for the price, and 5 when someone else confirmed it
    { id: expect.any(String), observedAt: NOW - 7200, place: 'Station osm:node/1', points: 35, charge: null, currency: 'USD', unit: 'gal', prices: [{ fuel: 'regular', payment: 'credit', mills: 2899, rejected: null }] },
  ]);
  expect(await past(keys.c)).toEqual([]);
  expect((await api.inject('/v1/reporters/npub1x/reports')).statusCode).toBe(400);
});

test('names are looked up only for people who take part', async () => {
  const db = openDb(':memory:');
  const ctx = context(stations);
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW });
  const nameOf = vi.fn(async () => 'joe');
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW, nameOf });
  const url = `/v1/people/${getPublicKey(keys.a)}`;
  expect((await api.inject(url)).json()).toEqual({ name: null });
  expect(nameOf).not.toHaveBeenCalled();
  await scorer.handleEvent(reportEvent(keys.a));
  expect((await api.inject(url)).json()).toEqual({ name: 'joe' });
  expect((await api.inject('/v1/people/npub1x')).statusCode).toBe(400);
});

test('health counts stored reports', async () => {
  const { api, scorer } = setup();
  expect((await api.inject('/v1/health')).json()).toEqual({ ok: true, reports: 0, lastReportAt: null });
  await scorer.handleEvent(reportEvent(keys.a));
  expect((await api.inject('/v1/health')).json()).toEqual({ ok: true, reports: 1, lastReportAt: NOW });
});

test('exports let someone else replay the scoring', async () => {
  const { api, db, scorer } = setup();
  const events = [reportEvent(keys.a), reportEvent(keys.b)];
  for (const e of events) await scorer.handleEvent(e);
  const res = await api.inject('/v1/export/reports.ndjson');
  expect(res.headers['content-type']).toContain('application/x-ndjson');
  expect(res.body.trim().split('\n').map((l) => JSON.parse(l))).toEqual(
    JSON.parse(JSON.stringify(events)).map((event: object, i: number) => ({ seq: i + 1, event })),
  );
  db.prepare("INSERT INTO reference VALUES ('PADD2', 'regular', 100, 3000)").run();
  expect((await api.inject('/v1/export/references.ndjson')).json()).toEqual({ region: 'PADD2', fuel: 'regular', validFrom: 100, mills: 3000 });
});

test('says which key a pledge has to name', async () => {
  const { api } = setup();
  expect((await api.inject('/v1/scorer')).json()).toEqual({ pubkey: SCORER_PUBKEY, rules: 'v2' });
});

test('health says when the disk is nearly full', async () => {
  const db = openDb(':memory:');
  const ctx = context(stations);
  const scorer = new Scorer({ db, ctx, publish: recorder().publish, now: () => NOW });
  let free = 0.15;
  const api = buildApi({ scorer, db, stations: ctx.stations, reference, router: noRouter, now: () => NOW, diskFree: () => free });
  expect((await api.inject('/v1/health')).json()).toEqual({ ok: true, reports: 0, lastReportAt: null });
  free = 0.14;
  const res = await api.inject('/v1/health');
  expect(res.statusCode).toBe(503);
  expect(res.json()).toMatchObject({ ok: false, problem: 'The disk is nearly full' });
});

test('truck mode needs room for trucks and diesel, and nothing else', async () => {
  const ctx = context([
    station('osm:node/1', 38.5, -89.9, { facilities: { trucks: true } }), // diesel not known, so it counts as sold
    station('osm:node/2', 38.5, -89.7, { facilities: { trucks: true, diesel: false } }),
    station('osm:node/3', 38.5, -89.5, { facilities: { trucks: true, diesel: true, def: false, showers: false } }),
    station('osm:node/4', 38.5, -89.3, { facilities: { diesel: true, def: true } }),
  ]);
  const { api } = setup(undefined, ctx);
  const ids = (await api.inject(`${BOX}&has=trucks`)).json<StationView[]>().map((v) => v.id).sort();
  expect(ids).toEqual(['osm:node/1', 'osm:node/3']);
  const along = (await api.inject(route({ has: ['trucks'] }))).json<RouteView>();
  expect(along.stations.map((s) => s.id)).toEqual(['osm:node/1', 'osm:node/3']);
});

test('finds the stations that have what a driver needs', async () => {
  const ctx = context([
    station('osm:node/1', 38.5, -89.9, { facilities: { trucks: true, def: true } }),
    station('osm:node/2', 38.5, -89.7, { facilities: { trucks: true, showers: false }, truckPumps: { lat: 38.501, lon: -89.7 }, clearanceIn: 174 }),
    station('osm:node/3', 38.5, -89.5, { facilities: { trucks: false } }),
    station('osm:node/4', 38.5, -89.3),
  ]);
  const { api } = setup(undefined, ctx);
  const ids = async (has: string) => (await api.inject(`${BOX}&has=${has}`)).json<StationView[]>().map((v) => v.id).sort();
  expect(await ids('trucks')).toEqual(['osm:node/1', 'osm:node/2']);
  expect(await ids('trucks,def')).toEqual(['osm:node/1']);
  expect((await api.inject(`${BOX}&has=helipad`)).statusCode).toBe(400);
  const along = (await api.inject(route({ has: ['trucks'] }))).json<RouteView>();
  expect(along.stations.map((s) => s.id)).toEqual(['osm:node/1', 'osm:node/2']);
  expect(along.stations[1]).toMatchObject({ facilities: { trucks: true, showers: false }, truckPumps: { lat: 38.501 }, clearanceIn: 174 });
});

test('pumps that belong to another station appear only when someone has reported on exactly those', async () => {
  const ctx = context([station('osm:node/1', 38.5, -89.9), station('osm:node/2', 38.5, -89.901, { partOf: 'osm:node/1' })]);
  const { api, scorer } = setup(undefined, ctx);
  const ids = async () => (await api.inject(BOX)).json<StationView[]>().map((v) => v.id).sort();
  expect(await ids()).toEqual(['osm:node/1']);
  await scorer.handleEvent(reportEvent(keys.a, { stationId: 'osm:node/2' }));
  expect(await ids()).toEqual(['osm:node/1', 'osm:node/2']);
});

test('activity shows the areas where stations have recent prices', async () => {
  const { api, scorer } = setup();
  expect((await api.inject('/v1/activity')).json()).toEqual({ days: 90, cells: [] });
  await scorer.handleEvent(reportEvent(keys.a));
  await scorer.handleEvent(reportEvent(keys.b, { stationId: 'osm:node/4' }));
  const res = await api.inject('/v1/activity');
  // Worked out once for everyone, so the answer can lag by a few minutes.
  expect(res.json<ActivityView>().cells).toEqual([]);
  expect(res.headers['cache-control']).toBe('public, max-age=300');
});

test('activity counts stations, and leaves out who reported', async () => {
  const { api, scorer } = setup();
  await scorer.handleEvent(reportEvent(keys.a));
  await scorer.handleEvent(reportEvent(keys.b, { stationId: 'osm:node/4' }));
  const res = await api.inject('/v1/activity');
  const view = res.json<ActivityView>();
  expect(view.days).toBe(90);
  expect(view.cells).toHaveLength(2);
  expect(view.cells.map((c) => c.shade)).toEqual([3, 3]);
  expect(res.body).not.toContain(getPublicKey(keys.a));
  expect(res.body).not.toContain(String(NOW));
});
