import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildFacilitiesTemplate, buildReportTemplate, buildStationNameTemplate, KIND_STATION_PRICE, type Country, type PriceLine } from '@openfumes/protocol';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { RateBook } from './exchange.js';
import { Scorer } from './ingest.js';
import { osrmRouter } from './router.js';
import { loadStations, withChainStops, withPricePages } from './stations.js';
import { context, keys, NOW, pledgeEvent, recorder, reference, reportEvent, station } from './testing.js';
import type { ActivityView, ClaimView, PastReport, PledgeView, RouteView, StationView } from './views.js';

// Made-up stations on a road that crosses the border.
const [US, US2, CA, CA2] = ['osm:node/1', 'osm:node/2', 'osm:node/3', 'osm:node/4'];
const canadian = { country: 'CA', region: 'CA-ON' } as const;
const ctx = {
  ...context([
    station(US, 38.5, -89.9), station(US2, 38.5, -89.8),
    station(CA, 38.5, -89.2, canadian), station(CA2, 38.5, -89.1, { ...canadian, name: 'Gas station' }),
  ]),
  reference: ((region, fuel, at) => (region.startsWith('CA-') ? null : reference(region, fuel, at))) as typeof reference,
};
const [A, B] = [getPublicKey(keys.a), getPublicKey(keys.b)];
const BOX = 'bbox=-90,38,-89,39';
const BOTH = 'countries=US,CA';

const inCanada = (key: Uint8Array, stationId: string, mills: number, over: { at?: number; country?: Country; prices?: PriceLine[] } = {}): Event => {
  const { at = NOW, country = 'CA', prices = [{ fuel: 'regular' as const, mills, payment: 'credit' as const }] } = over;
  return JSON.parse(JSON.stringify(finalizeEvent(buildReportTemplate({ stationId, lat: 38.5, lon: -89.2, observedAt: at, createdAt: at, prices, country }), key))) as Event;
};

function setup(db = openDb(':memory:'), rates?: RateBook) {
  const { published, publish } = recorder();
  const scorer = new Scorer({ db, ctx, publish, now: () => NOW });
  const line = [[-90, 38.5], [-89, 38.5]];
  const api = buildApi({
    scorer, db, stations: ctx.stations, reference: ctx.reference, now: () => NOW, ...(rates && { rates }),
    truckQuestions: new Map([US, CA].map((id) => [id, { sources: ['name'], priority: 1 }])) as never,
    router: osrmRouter('https://router.example', async () => Response.json({ code: 'Ok', routes: [{ distance: 87000, duration: 3600, geometry: { coordinates: line } }] })),
  });
  const get = async <T>(url: string, body?: object) => (await api.inject(body ? { method: 'POST', url, payload: body } : url)).json<T>();
  return { db, scorer, api, get, published };
}

test('every way of asking for stations gives the US only, unless Canada is asked for', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { stationId: US }));
  await s.scorer.handleEvent(pledgeEvent(keys.a, { stationId: CA }));
  const trip = { from: [-90, 38.5], to: [-89, 38.5], fuel: 'regular' };
  const ways: [name: string, ask: (q: string) => Promise<StationView[]>, all: string[]][] = [
    ['map', (q) => s.get(`/v1/stations?${BOX}${q}`), [US, US2, CA, CA2]],
    ['route', async (q) => (await s.get<RouteView>(`/v1/route?x=1${q}`, trip)).stations, [US, US2, CA, CA2]],
    ['search', (q) => s.get(`/v1/search?q=station${q}`), [US, US2, CA, CA2]],
    ['watch list', (q) => s.get(`/v1/stations/by-id?x=1${q}`, { ids: [US, CA] }), [US, CA]],
    ['rewards', (q) => s.get(`/v1/bounties?x=1${q}`), [US, CA]],
    ['truck questions', (q) => s.get(`/v1/truck-questions?${BOX}${q}`), [US, CA]],
    ['pledges', async (q) => (await s.get<PledgeView[]>(`/v1/pledges?pledger=${A}${q}`)).flatMap((p) => p.station ?? []), [US, CA]],
  ];
  const canada = new Set<string | undefined>([CA, CA2]);
  for (const [name, ask, all] of ways) {
    const ids = async (q: string) => (await ask(q)).map((v) => v.id).sort();
    const inUs = all.filter((id) => !canada.has(id));
    expect([name, await ids(''), await ids('&countries=')]).toEqual([name, inUs, inUs]);
    expect([name, await ids('&countries=US')]).toEqual([name, inUs]);
    expect([name, await ids('&countries=CA')]).toEqual([name, all.filter((id) => canada.has(id))]);
    expect([name, await ids(`&${BOTH}`), await ids('&countries=US,CA,XX'), await ids('&countries=all')]).toEqual([name, all, all, all]);
    for (const v of await ask(`&${BOTH}`)) {
      expect(v).toMatchObject(canada.has(v.id) ? { country: 'CA', currency: 'CAD', unit: 'l', estimate: {} } : { country: 'US', currency: 'USD', unit: 'gal' });
    }
  }
  // Only the pledge is shown, not where it is.
  expect((await s.get<PledgeView[]>(`/v1/pledges?pledger=${A}`)).map((p) => p.station?.id ?? null).sort()).toEqual([null, US].sort());
});

test('search does not lose US stations to nearer ones in Canada that it leaves out', async () => {
  const many = context([station(US, 38.5, -89.9), ...Array.from({ length: 9 }, (_, i) => station(`osm:node/${100 + i}`, 38.5, -89.2, canadian))]);
  const db = openDb(':memory:');
  const scorer = new Scorer({ db, ctx: many, publish: recorder().publish, now: () => NOW });
  const api = buildApi({ scorer, db, stations: many.stations, reference, now: () => NOW, router: osrmRouter('https://router.example') });
  expect((await api.inject('/v1/search?q=station&near=-89.2,38.5')).json<StationView[]>().map((v) => v.id)).toEqual([US]);
});

test('a price there is stored, published and shown in Canadian dollars per litre, also after a restart', async () => {
  const s = setup();
  expect(await s.scorer.handleEvent(inCanada(keys.a, CA, 1599))).toBe('processed');
  const template = s.published.find((t) => t.kind === KIND_STATION_PRICE)!;
  expect(template.tags).toContainEqual(['currency', 'CAD']);
  expect(template.tags).toContainEqual(['unit', 'l']);
  const again = setup(s.db);
  again.scorer.replay();
  expect(again.scorer.station(CA)).toEqual(s.scorer.station(CA));
  const [view] = await again.get<StationView[]>(`/v1/stations?${BOX}&countries=CA`);
  expect(view).toMatchObject({ id: CA, currency: 'CAD', unit: 'l', prices: [{ mills: 1599 }] });
});

test('the cheapest on a route is the cheapest in each country, never one against the other', async () => {
  const s = setup();
  for (const e of [reportEvent(keys.a, { stationId: US, mills: 2999 }), reportEvent(keys.a, { stationId: US2, mills: 2899 }), inCanada(keys.a, CA, 1599), inCanada(keys.a, CA2, 1649)]) await s.scorer.handleEvent(e);
  const cheapest = async (q: string) => (await s.get<RouteView>(`/v1/route${q}`, { from: [-90, 38.5], to: [-89, 38.5], fuel: 'regular' })).stations.filter((v) => v.cheapest).map((v) => v.id);
  expect(await cheapest('')).toEqual([US2]);
  expect(await cheapest(`?${BOTH}`)).toEqual([US2, CA]);
});

test('what a person reported, and the export, leave out Canadian prices unless they are asked for', async () => {
  const s = setup();
  const sent = [reportEvent(keys.a, { stationId: US }), inCanada(keys.a, CA, 1599), inCanada(keys.a, CA2, 2899, { country: 'US' })];
  for (const e of sent) await s.scorer.handleEvent(e);
  const past = async (q: string) => (await s.get<PastReport[]>(`/v1/reporters/${A}/reports${q}`)).map((r) => [r.currency, r.unit, r.prices[0]!.mills, r.prices[0]!.rejected]);
  const inUs = [['USD', 'gal', 2899, null], ['USD', 'gal', 2899, 'wrong_units']];
  expect(await past('')).toEqual(expect.arrayContaining(inUs));
  expect(await past('')).toHaveLength(2);
  expect(await past(`?${BOTH}`)).toContainEqual(['CAD', 'l', 1599, null]);
  const exported = async (q: string) => (await s.api.inject(`/v1/export/reports.ndjson${q}`)).body.trim().split('\n').map((l) => (JSON.parse(l) as { event: Event }).event.id);
  expect(await exported('')).toEqual([sent[0]!.id, sent[2]!.id]);
  for (const q of [`?${BOTH}`, '?countries=all']) expect(await exported(q)).toEqual(sent.map((e) => e.id));
});

test('someone who owes for a Canadian price is told with any app, and what the price was with one that can show it', async () => {
  const s = setup();
  await s.scorer.handleEvent(pledgeEvent(keys.a, { stationId: CA, at: NOW - 60 }));
  await s.scorer.handleEvent(inCanada(keys.b, CA, 1599));
  const [old] = await s.get<ClaimView[]>(`/v1/claims?pledger=${A}`);
  const [now] = await s.get<ClaimView[]>(`/v1/claims?pledger=${A}&${BOTH}`);
  expect(old).toMatchObject({ reporter: B, sats: 500, stationId: CA });
  expect(old).not.toHaveProperty('price');
  expect(now!.price).toEqual({ fuel: 'regular', payment: 'credit', mills: 1599, currency: 'CAD', unit: 'l' });
});

test('a second person confirms the price behind a claim only when it is the same per litre', async () => {
  const confirmedBy = async (mills: number) => {
    const s = setup();
    // Someone established: reports on three days over more than a week
    for (const days of [10, 5, 2]) {
      const event = inCanada(keys.c, CA2, 1599, { at: NOW - days * 86_400 });
      await s.scorer.handleBacklog([event]);
    }
    await s.scorer.handleEvent(pledgeEvent(keys.a, { stationId: CA, at: NOW - 60 }));
    await s.scorer.handleEvent(inCanada(keys.b, CA, 1599));
    await s.scorer.handleEvent(inCanada(keys.c, CA, 1601, { at: NOW + 1, prices: [{ fuel: 'regular', mills, payment: 'credit' }] }));
    return (await s.get<ClaimView[]>(`/v1/claims?pledger=${A}`))[0]!.confirmedByEstablished;
  };
  expect(await confirmedBy(1601)).toBe(true);
  expect(await confirmedBy(1609)).toBe(false);
});

test('areas with recent prices are worked out apart for each set of countries', async () => {
  const s = setup();
  await s.scorer.handleEvent(inCanada(keys.a, CA, 1599));
  const cells = async (q: string) => (await s.get<ActivityView>(`/v1/activity${q}`)).cells.length;
  expect([await cells(''), await cells(`?${BOTH}`), await cells('?countries=CA,US'), await cells('')]).toEqual([0, 1, 1, 0]);
});

test('names and facilities for OpenStreetMap are listed for the US only, unless asked', async () => {
  const s = setup();
  s.scorer.confirmedNames = () => [US, CA].map((stationId) => ({ stationId, name: 'Corner Fuel', people: 2, seen: 2, forOsm: 2 })) as never;
  const ids = async (q: string) => (await s.get<{ stationId: string }[]>(`/v1/station-names${q}`)).map((n) => n.stationId);
  expect(await ids('')).toEqual([US]);
  expect(await ids(`?${BOTH}`)).toEqual([US, CA]);
});

test('a station list with a country that has no units here is refused', () => {
  const path = join(mkdtempSync(join(tmpdir(), 'stations-')), 'stations.ndjson');
  const write = (country?: string) => writeFileSync(path, `${JSON.stringify({ ...station(US), country })}\n`);
  write();
  expect(loadStations(path).size).toBe(1);
  write('CA');
  expect(loadStations(path).get(US)?.country).toBe('CA');
  write('XX');
  expect(() => loadStations(path)).toThrow('osm:node/1 is in XX');
});

test('with an exchange rate a route has one cheapest station, on whichever side it is', async () => {
  const day = new Date(NOW * 1000).toISOString().slice(0, 10);
  const cheapest = async (mills: number, date = day) => {
    const db = openDb(':memory:');
    const rates = new RateBook(db, () => NOW);
    rates.save({ usdCad: 1.4, date });
    const s = setup(db, rates);
    // 1.099 a litre is about US $2.97 a gallon at this rate, and 0.999 about $2.70
    for (const e of [reportEvent(keys.a, { stationId: US, mills: 2899 }), inCanada(keys.a, CA, mills)]) await s.scorer.handleEvent(e);
    const { stations } = await s.get<RouteView>(`/v1/route?${BOTH}`, { from: [-90, 38.5], to: [-89, 38.5], fuel: 'regular' });
    return stations.filter((v) => v.cheapest).map((v) => v.id);
  };
  expect(await cheapest(1099)).toEqual([US]);
  expect(await cheapest(999)).toEqual([CA]);
  expect(await cheapest(999, '2020-01-01')).toEqual([US, CA]); // far too old to compare with
});

test('the rate is given to apps, or null when there is no recent one', async () => {
  expect(await setup().get('/v1/exchange-rate')).toEqual({ rate: null });
  const db = openDb(':memory:');
  const rates = new RateBook(db, () => NOW);
  const rate = { usdCad: 1.4, date: new Date(NOW * 1000).toISOString().slice(0, 10) };
  rates.save(rate);
  expect(await setup(db, rates).get('/v1/exchange-rate')).toEqual({ rate });
});

test('drivers can name a Canadian station and say what it has, and none of it is offered to OpenStreetMap', async () => {
  const s = setup();
  const sign = (key: Uint8Array, template: Parameters<typeof finalizeEvent>[0]) => s.scorer.handleEvent(JSON.parse(JSON.stringify(finalizeEvent(template, key))) as Event);
  const at = { stationId: CA2, lat: 38.5, lon: -89.1, createdAt: NOW };
  for (const key of [keys.a, keys.b]) {
    expect(await sign(key, buildStationNameTemplate({ ...at, name: 'Corner Fuel', evidence: { from: 'sign' }, forOsm: true }))).toBe('processed');
    expect(await sign(key, buildFacilitiesTemplate({ ...at, facilities: { trucks: true, showers: false }, forOsm: true }))).toBe('processed');
  }
  const [view] = (await s.get<StationView[]>(`/v1/stations?${BOX}&countries=CA&has=trucks`));
  expect(view).toMatchObject({ id: CA2, name: 'Corner Fuel', nameSource: 'drivers', facilities: { trucks: true, showers: false }, trucksFrom: 'drivers' });
  // The admin page asks for these without naming countries (infra/beta/osm.mjs), and checks the country again by itself.
  for (const path of ['station-names', 'station-facilities', 'station-overruled']) expect(await s.get(`/v1/${path}`)).toEqual([]);
  expect(await s.get(`/v1/station-names?${BOTH}`)).toMatchObject([{ stationId: CA2, forOsm: 2, country: 'CA' }]);
  expect(await s.get(`/v1/station-facilities?${BOTH}`)).toMatchObject([{ country: 'CA' }, { country: 'CA' }]);
});

test("an American chain's store list never touches a Canadian station, however near", () => {
  const dir = mkdtempSync(join(tmpdir(), 'stations-'));
  const write = (name: string, rows: object[]) => { writeFileSync(join(dir, name), rows.map((r) => `${JSON.stringify(r)}\n`).join('')); return join(dir, name); };
  const near = new Map([station(US, 45, -74.7), station(CA, 45.0005, -74.7, { ...canadian, name: "Love's" })].map((s) => [s.id, s]));
  const place = { lat: 45.0005, lon: -74.7, ref: '1' };
  const stops = withChainStops(near, write('stops.ndjson', [{ ...place, list: 'loves_us', chain: "Love's", name: "Love's", brand: "Love's", region: 'PADD1B' }]));
  expect(stops.get(CA)).toEqual(near.get(CA));
  expect(stops.get(US)?.chain?.chain).toBe("Love's");
  const pages = withPricePages(near, write('pages.ndjson', [{ ...place, list: 'sams_club', url: 'https://www.samsclub.com/club/1' }]));
  expect(pages.get(CA)).toEqual(near.get(CA));
  expect([...pages.keys()].sort()).toEqual([US, CA]);
});
