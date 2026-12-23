import { buildBountyListTemplate, buildReportTemplate, KIND_CLAIM, KIND_STATION_PRICE, parseClaim, type StationId } from '@openfumes/protocol';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { buildApi } from './api.js';
import { openDb } from './db.js';
import { Scorer } from './ingest.js';
import { compareDays, fetchDay, followOfficial, nextLook, OfficialBook, parseDay, quebecDate, quebecTime } from './official.js';
import { osrmRouter } from './router.js';
import { context, keys, pledgeEvent, station } from './testing.js';
import type { RouteView, StationView } from './views.js';

const DAY = 86_400;
const URL_ = 'https://prices.example/datastore_search?resource_id=x';
/** Made-up stations. The first two are at the places of ours, the rest far from any. */
const rows = (date: string, over: Record<number, object> = {}, count = 1600) => Array.from({ length: count }, (_, i) => ({
  _id: i, gas_station_id: i + 1, date_releve: date, mois: date.slice(0, 7), nom_station: `1000-${i} Québec inc.`, banniere: 'Esso', adresse: `${i + 1} rue Exemple, Exempleville`,
  code_postal: 'H0H 0H0', region: 'Montréal', latitude: i < 2 ? 45.5 + i * 0.1 : 50 + i * 0.002, longitude: -73.6, prix_regulier: 141.9, prix_super: 168.9, prix_diesel: 199.9, ...over[i],
}));
type Rows = ReturnType<typeof rows>;
/** Answers like the data portal: the newest day, and one day's rows */
const portal = (days: Record<string, Rows>, asked: URL[] = []) => async (input: Parameters<typeof fetch>[0]) => {
  const url = new URL(String(input));
  asked.push(url);
  const filters = url.searchParams.get('filters');
  const records = filters ? (days[(JSON.parse(filters) as { date_releve: string }).date_releve] ?? []) : Object.keys(days).sort().reverse().slice(0, 1).map((date_releve) => ({ date_releve }));
  return Response.json({ success: true, result: { records, total: records.length } });
};

describe('the clock in Quebec', () => {
  test.each([
    ['2026-12-23', '2026-12-23T12:00:00Z'], // winter
    ['2026-07-01', '2026-07-01T11:00:00Z'], // summer
    ['2027-03-14', '2027-03-14T11:00:00Z'], // the morning the clocks go forward
    ['2026-11-01', '2026-11-01T12:00:00Z'], // and back
  ])('7 in the morning of %s is %s', (date, utc) => expect(quebecTime(date, 7)).toBe(Date.parse(utc) / 1000));

  test('the date is the one there', () => {
    expect(quebecDate(Date.parse('2026-12-24T04:59:00Z') / 1000)).toBe('2026-12-23');
    expect(quebecDate(Date.parse('2026-12-24T05:00:00Z') / 1000)).toBe('2026-12-24');
  });
});

describe('reading a day', () => {
  test('takes three fuels in thousandths of a dollar, with super as premium', () => {
    const [first] = parseDay(rows('2026-12-23', { 0: { prix_diesel: null, banniere: null } }), '2026-12-23');
    expect(first).toEqual({ ref: '1', name: '1000-0 Québec inc.', brand: null, address: '1 rue Exemple, Exempleville', lat: 45.5, lon: -73.6, prices: { regular: 1419, premium: 1689 } });
  });

  test('leaves out a price or a place that cannot be right, and keeps the rest', () => {
    const [first] = parseDay(rows('2026-12-23', { 0: { prix_regulier: 14.19, latitude: 0 } }), '2026-12-23');
    expect(first).toMatchObject({ lat: null, lon: null, prices: { premium: 1689, diesel: 1999 } });
  });

  test.each<[string, Rows | object[]]>([
    ['too few stations', rows('2026-12-23', {}, 900)],
    ['too many', rows('2026-12-23', {}, 5001)],
    ['a station twice', rows('2026-12-23', { 5: { gas_station_id: 1 } })],
    ['another day among them', rows('2026-12-23', { 5: { date_releve: '2026-12-22' } })],
    ['prices in dollars', rows('2026-12-23').map((r) => ({ ...r, prix_regulier: 1.419, prix_super: 1.689, prix_diesel: 1.999 }))],
    ['a column that was renamed', rows('2026-12-23').map(({ prix_super: _, ...r }) => r)],
    ['nothing', []],
  ])('refuses a day with %s', (_name, bad) => expect(() => parseDay(bad as Rows, '2026-12-23')).toThrow());

  test('refuses a day too unlike the last, unless the last is long ago', () => {
    const day = (date: string, over: object = {}, count?: number) => ({ date, stations: parseDay(rows(date, {}, count).map((r) => ({ ...r, ...over })), date) });
    expect(() => compareDays(day('2026-12-24', { prix_regulier: 160.9 }), day('2026-12-23'))).not.toThrow();
    expect(() => compareDays(day('2026-12-24', { prix_regulier: 241.9 }), day('2026-12-23'))).toThrow('usual price of regular');
    expect(() => compareDays(day('2026-12-24', { prix_diesel: null }), day('2026-12-23'))).toThrow('diesel');
    expect(() => compareDays(day('2026-12-24', {}, 1500), day('2026-12-23', {}, 2500))).toThrow('1500 stations');
    expect(() => compareDays(day('2027-01-04', { prix_regulier: 241.9 }), day('2026-12-23'))).not.toThrow();
  });
});

describe('asking', () => {
  const days = { '2026-12-22': rows('2026-12-22'), '2026-12-23': rows('2026-12-23') };

  test('asks for the newest date, and only then for that one day', async () => {
    const asked: URL[] = [];
    const day = await fetchDay(URL_, '2026-12-22', '2026-12-23', portal(days, asked));
    expect(day).toMatchObject({ date: '2026-12-23' });
    expect(day!.stations).toHaveLength(1600);
    expect(asked.map((u) => [u.searchParams.get('resource_id'), u.searchParams.get('limit'), u.searchParams.get('filters')])).toEqual([['x', '1', null], ['x', '5001', '{"date_releve":"2026-12-23"}']]);
    asked.length = 0;
    expect(await fetchDay(URL_, '2026-12-23', '2026-12-23', portal(days, asked))).toBeNull();
    expect(asked).toHaveLength(1);
  });

  test('says who asks', async () => {
    const fetchFn = vi.fn(portal(days));
    await fetchDay(URL_, null, '2026-12-23', fetchFn as typeof fetch);
    for (const [, init] of fetchFn.mock.calls as unknown as [unknown, RequestInit][]) expect(init.headers).toEqual({ 'user-agent': 'OpenFumes (https://openfumes.org)' });
  });

  test('refuses an error, half an answer and a day that has not come', async () => {
    await expect(fetchDay(URL_, null, '2026-12-23', async () => new Response('', { status: 503 }))).rejects.toThrow('503');
    await expect(fetchDay(URL_, null, '2026-12-23', async () => Response.json({ success: false }))).rejects.toThrow('no records');
    await expect(fetchDay(URL_, null, '2026-12-21', portal(days))).rejects.toThrow('newest day');
    const half = async (url: Parameters<typeof fetch>[0]) => { const { result } = (await (await portal(days)(url)).json()) as { result: { records: object[]; total: number } }; return Response.json({ success: true, result: { records: result.records.slice(0, 1), total: result.total } }); };
    await expect(fetchDay(URL_, null, '2026-12-23', half)).rejects.toThrow('1 of 1600');
  });

  test('looks at 8:10 there, then less and less often until the day has come, and then not before the next', () => {
    const at = (time: string) => quebecTime('2026-12-23', 0) + Number(time.split(':')[0]) * 3600 + Number(time.split(':')[1]) * 60;
    expect(nextLook(at('03:00'), '2026-12-22', 1)).toBe(5 * 3600 + 600);
    expect([1, 2, 3, 4, 5, 9].map((tries) => nextLook(at('08:15'), '2026-12-22', tries) / 60)).toEqual([30, 60, 120, 240, 240, 240]);
    expect(nextLook(at('09:00'), '2026-12-23', 1)).toBe(23 * 3600 + 600);
    expect(nextLook(at('03:00'), null, 1)).toBe(1800);
  });
});

const NOON = quebecTime('2026-12-23', 12);
const CREDIT = 'credit' as const;
const [QC, QC2, ON] = ['osm:node/1', 'osm:node/2', 'osm:node/3'];
const ourKey = generateSecretKey();

function setup() {
  const place = { country: 'CA', region: 'CA-QC', name: 'Esso', brand: 'Esso' } as const;
  const stations = [station(QC, 45.5, -73.6, place), station(QC2, 45.6, -73.6, place), station(ON, 45.55, -73.6, { ...place, name: 'Example Gas', brand: null })];
  const ctx = { ...context(stations), reference: () => null, scorerPubkey: getPublicKey(ourKey) };
  let time = NOON;
  const db = openDb(':memory:');
  const now = () => time;
  const start = () => {
    const published: Event[] = [];
    const official = new OfficialBook(db, ctx.stations, now);
    const scorer = new Scorer({ db, ctx, now, officialSince: (id, at) => official.countsFrom(id, at), publish: async (t) => void published.push(finalizeEvent(t, ourKey)) });
    scorer.replay();
    const line = [[-73.6, 45.4], [-73.6, 45.7]];
    const api = buildApi({
      scorer, db, official, stations: ctx.stations, reference: ctx.reference, now,
      router: osrmRouter('https://router.example', async () => Response.json({ code: 'Ok', routes: [{ distance: 33000, duration: 1800, geometry: { coordinates: line } }] })),
    });
    const get = async <T>(url: string, body?: object) => (await api.inject(body ? { method: 'POST', url, payload: body } : url)).json<T>();
    const view = async (id: string) => (await get<StationView[]>('/v1/stations?bbox=-74,45,-73,46&countries=CA')).find((v) => v.id === id)!;
    const claims = () => published.filter((e) => e.kind === KIND_CLAIM).map((e) => { const c = parseClaim(e); if (!c.ok) throw new Error(c.error); return c.value; });
    return { official, scorer, api, get, view, published, claims };
  };
  const save = (book: OfficialBook, date: string, over: Record<number, object> = {}) => book.save(date, parseDay(rows(date, over), date));
  return { db, ctx, save, start, setTime: (t: number) => { time = t; } };
}
const report = (key: Uint8Array, at: number, mills: number, stationId: StationId = QC): Event =>
  JSON.parse(JSON.stringify(finalizeEvent(buildReportTemplate({ stationId, lat: 45.5, lon: -73.6, observedAt: at, createdAt: at, country: 'CA', prices: [{ fuel: 'regular', mills, payment: CREDIT }] }), key))) as Event;

test('official prices are given beside the reports, with whose they are and of when, and outlive a restart', async () => {
  const s = setup();
  const a = s.start();
  expect(await a.view(QC)).not.toHaveProperty('official');
  s.save(a.official, '2026-12-23');
  for (const server of [a, s.start()]) {
    expect(await server.view(QC)).toMatchObject({
      prices: [],
      official: { source: "Régie de l'énergie", date: '2026-12-23', observedAt: quebecTime('2026-12-23', 7), freshness: 'fresh', prices: [{ fuel: 'regular', mills: 1419 }, { fuel: 'premium', mills: 1689 }, { fuel: 'diesel', mills: 1999 }] },
    });
    expect(await server.view(ON)).not.toHaveProperty('official');
    expect(await server.get('/v1/health')).toMatchObject({ officialPrices: '2026-12-23' });
  }
  s.setTime(NOON + 2 * DAY);
  expect((await a.view(QC)).official!.freshness).toBe('aging');
  s.setTime(NOON + 15 * DAY);
  expect(await a.view(QC)).not.toHaveProperty('official');
});

test('they are never signed, exported or counted, and neither confirm nor reject what a driver says', async () => {
  const s = setup();
  const a = s.start();
  s.save(a.official, '2026-12-23');
  expect(a.published).toEqual([]);
  expect(a.scorer.station(QC)).toBeNull();
  expect(await a.scorer.handleEvent(report(keys.a, NOON, 1419))).toBe('processed');
  const view = await a.view(QC);
  expect(view.prices).toMatchObject([{ mills: 1419, status: 'reported' }]); // the same as the official one, and still one driver's word
  expect(await a.get(`/v1/reporters/${getPublicKey(keys.a)}`)).toMatchObject({ points: 30, accepted: 1 });
  const signed = a.published.find((e) => e.kind === KIND_STATION_PRICE)!;
  expect(signed.tags.filter((t) => t[0] === 'price')).toHaveLength(1);
  expect(await a.scorer.handleEvent(report(keys.b, NOON, 4500))).toBe('processed'); // far from it, and not turned away for that
  expect((await a.get<{ prices: { rejected: string | null }[] }[]>(`/v1/reporters/${getPublicKey(keys.b)}/reports?countries=all`))[0]!.prices[0]!.rejected).toBeNull();
  for (const path of ['reports', 'names', 'facilities', 'references', 'moves', 'charging']) {
    const { body } = await a.api.inject(`/v1/export/${path}.ndjson?countries=all`);
    for (const trace of ['1689', '168.9', '1.689', 'Régie']) expect(body).not.toContain(trace);
  }
});

test('the cheapest on a route goes by the newer price of each station', async () => {
  const s = setup();
  const a = s.start();
  s.save(a.official, '2026-12-23', { 1: { prix_regulier: 139.9 } });
  const cheapest = async () => (await a.get<RouteView>('/v1/route?countries=CA', { from: [-73.6, 45.4], to: [-73.6, 45.7], fuel: 'regular' })).stations.filter((v) => v.cheapest).map((v) => v.id);
  expect(await cheapest()).toEqual([QC2]);
  await a.scorer.handleEvent(report(keys.a, NOON, 1599, QC2)); // it has gone up since the morning
  expect(await cheapest()).toEqual([QC]);
});

describe('rewards from watch lists', () => {
  const list = (over: { since?: number; afterS?: number } = {}) => finalizeEvent(buildBountyListTemplate({
    d: 'commute', createdAt: NOON, scorer: getPublicKey(ourKey), stations: [QC, ON], startSats: 21, dailySats: 10, maxSats: 210, afterS: over.afterS ?? DAY, capSats: 5000, since: over.since ?? NOON - 5 * DAY,
  }), keys.a);
  const offered = async (a: ReturnType<ReturnType<typeof setup>['start']>) => [(await a.view(QC)).autoSats ?? 0, (await a.view(ON)).autoSats ?? 0];

  test('none is offered where there is an official price of the day, and a report there wins none', async () => {
    const s = setup();
    const a = s.start();
    s.save(a.official, '2026-12-23');
    await a.scorer.handleEvent(list());
    expect(await offered(a)).toEqual([0, 71]);
    await a.scorer.handleEvent(report(keys.b, NOON, 1599));
    expect(a.claims()).toEqual([]);
    await a.scorer.handleEvent(report(keys.b, NOON, 1599, ON));
    expect(a.claims()).toMatchObject([{ stationId: ON, sats: 71 }]);
  });

  test('from one official day to the next there is no gap, and once they stop, the reward starts from its beginning', async () => {
    const s = setup();
    const a = s.start();
    s.save(a.official, '2026-12-23');
    await a.scorer.handleEvent(list());
    s.setTime(quebecTime('2026-12-24', 8, 15));
    expect((await offered(a))[0]).toBe(0);
    s.save(a.official, '2026-12-24');
    s.setTime(quebecTime('2026-12-24', 15));
    expect((await offered(a))[0]).toBe(0);
    s.setTime(quebecTime('2026-12-27', 10));
    expect((await offered(a))[0]).toBe(41);
  });

  test('the same report at the same time finds the same reward, whatever official prices came later or were turned off', async () => {
    const s = setup();
    const a = s.start();
    const known = (at: number) => a.official.countsFrom(QC, at);
    s.setTime(quebecTime('2026-12-22', 8, 15));
    s.save(a.official, '2026-12-22');
    const [day1, day2] = [quebecTime('2026-12-22', 9), quebecTime('2026-12-23', 11)];
    const before = [day1 - 1, day1, day1 + 100].map(known);
    expect(before).toEqual([null, day1, day1]);
    s.setTime(day2); // the next day came two hours late, so it counts from then
    s.save(a.official, '2026-12-23');
    expect([day1 - 1, day1, day2 - 1, day2, day2 + 9 * DAY].map(known)).toEqual([null, day1, day1, day2, day2]);
    // A day when this station is not on the list, and one when it is again
    for (const [date, over] of [['2026-12-24', { 0: { latitude: null } }], ['2026-12-25', {}]] as const) { s.setTime(quebecTime(date, 9)); s.save(a.official, date, over); }
    expect(known(quebecTime('2026-12-24', 20))).toBe(day2);
    expect(known(quebecTime('2026-12-25', 20))).toBe(quebecTime('2026-12-25', 9));
    a.official.clear();
    expect(a.official.date).toBeNull();
    expect(a.official.at(QC)).toBeNull();
    expect(s.db.prepare('SELECT count(*) FROM official_prices').pluck().get()).toBe(0);
    expect([day1 - 1, day1, day2 - 1, day2].map(known)).toEqual([null, day1, day1, day2]);
  });

  test('turning them off and on again within a day adds nothing twice', () => {
    const s = setup();
    const a = s.start();
    s.save(a.official, '2026-12-23');
    a.official.clear();
    s.save(a.official, '2026-12-23');
    expect(s.db.prepare('SELECT count(*) FROM official_runs').pluck().get()).toBe(2);
    expect(a.official.at(QC)?.prices).toHaveLength(3);
  });

  test('a pledge someone makes by hand is won as ever, and a claim stays when official prices come', async () => {
    const s = setup();
    const a = s.start();
    await a.scorer.handleEvent(list());
    s.save(a.official, '2026-12-23');
    await a.scorer.handleEvent(pledgeEvent(keys.a, { stationId: QC, at: NOON - 60, sats: 500, scorer: getPublicKey(ourKey) }));
    expect((await a.view(QC)).potSats).toBe(500);
    await a.scorer.handleEvent(report(keys.b, NOON, 1599));
    expect(a.claims()).toMatchObject([{ stationId: QC, sats: 500 }]);
    const claims = async (server: typeof a) => server.get(`/v1/claims?pledger=${getPublicKey(keys.a)}&countries=all`);
    const was = await claims(a);
    s.setTime(quebecTime('2026-12-24', 9));
    s.save(a.official, '2026-12-24');
    expect(await claims(s.start())).toMatchObject((was as object[]).map(({ ...c }) => ({ id: (c as { id: string }).id, sats: 500, status: 'unpaid' })));
  });
});

test('a bad day or no answer keeps the last good one, and the next look still comes', async () => {
  vi.useFakeTimers();
  try {
    const s = setup();
    const a = s.start();
    s.save(a.official, '2026-12-22');
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    let answer: typeof fetch = portal({ '2026-12-23': rows('2026-12-23', {}, 12) }) as typeof fetch;
    const stop = followOfficial(a.official, URL_, () => NOON, ((...args: Parameters<typeof fetch>) => answer(...args)) as typeof fetch);
    await vi.advanceTimersByTimeAsync(1000);
    expect(a.official.date).toBe('2026-12-22');
    expect(errors).toHaveBeenCalledWith(expect.stringContaining('keeping those of 2026-12-22'), 'it has 12 stations');
    answer = async () => { throw new TypeError('no network'); };
    await vi.advanceTimersByTimeAsync(36 * 60_000);
    expect(errors).toHaveBeenCalledTimes(2);
    answer = portal({ '2026-12-23': rows('2026-12-23') }) as typeof fetch;
    await vi.advanceTimersByTimeAsync(66 * 60_000);
    expect(a.official.date).toBe('2026-12-23');
    stop();
    expect(vi.getTimerCount()).toBe(0);
    errors.mockRestore();
  } finally {
    vi.useRealTimers();
  }
});
