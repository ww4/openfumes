import { unitsIn, type Report } from '@openfumes/protocol';
import { applyMove, applyReport, emptyState, isAtLimit, lastEarnedAt, stationState, totals, V3_FROM, type ScoringContext, type ScoringState, type Station } from './index.js';

const T = V3_FROM + 5 * 86_400;
const [HOUR, DAY] = [3600, 86_400];
const [A, B, C] = ['a', 'b', 'c'].map((k) => k.repeat(64)) as [string, string, string];
/** Metres in a degree of latitude, with the earth's radius used in trail.ts */
const DEGREE_M = (6_371_009 * Math.PI) / 180;
const MILE_M = 1609.344;

const stations = new Map<string, Station>();
const place = (id: string, metresNorth: number) => stations.set(id, { id, name: id, brand: null, lat: 30 + metresNorth / DEGREE_M, lon: -90, region: 'PADD3' } as Station);
/** A row of stations close enough together to never be too far */
for (let i = 0; i < 160; i++) place(`osm:node/${i}`, i * 50);
const ctx: ScoringContext = { stations: stations as ScoringContext['stations'], reference: () => 3000, scorerPubkey: 'f'.repeat(64) };

let nextId = 0;
function report(pubkey: string, station: number | string, sentAt: number, over: Partial<Report> = {}): Report {
  return {
    id: String(++nextId).padStart(64, '0'), pubkey, createdAt: sentAt, observedAt: sentAt, stationId: (typeof station === 'number' ? `osm:node/${station}` : station) as Report['stationId'],
    geohash: 'zzzzzz', ...unitsIn('US'), prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }], ...over,
  };
}
function play(reports: Report[], from: ScoringState = emptyState()) {
  let state = from;
  const results = reports.map((r) => {
    const result = applyReport(state, r, ctx);
    state = result.state;
    return result;
  });
  return { state, results, last: results.at(-1)! };
}
const row = (count: number, from = 0, start = T, pubkey = A) => Array.from({ length: count }, (_, i) => report(pubkey, from + i, start + i));
const points = (state: ScoringState, key = A) => totals(state).get(key)?.points ?? 0;

describe('stations in a day', () => {
  test('the 100th different station earns, and the 101st does not, though its price counts', () => {
    const { results, state } = play(row(101));
    expect(results[99]).toMatchObject({ held: null, awards: [{ points: 30 }] });
    expect(results[100]).toMatchObject({ held: 'too_many', awards: [], rejected: [], accepted: [{ mills: 2899 }] });
    expect(results[100]!.station?.prices[0]).toMatchObject({ mills: 2899, status: 'reported' });
    expect(totals(state).get(A)).toEqual({ points: 3000, accepted: 101 });
  });

  test('another report at one of the 100 still earns, and at a station past them it does not', () => {
    const { state } = play(row(101));
    const cheaper = { prices: [{ fuel: 'regular', mills: 2799, payment: 'credit' }] } satisfies Partial<Report>;
    expect(play([report(A, 5, T + HOUR, cheaper)], state).last).toMatchObject({ held: null, awards: [{ points: 10 }] });
    expect(play([report(A, 100, T + HOUR, cheaper)], state).last).toMatchObject({ held: 'too_many', awards: [] });
  });

  test('it starts again when the first of them was sent 24 hours ago, to the second', () => {
    const { state } = play(row(100));
    expect(play([report(A, 120, T + DAY - 1)], state).last.held).toBe('too_many');
    expect(play([report(A, 120, T + DAY)], state).last.held).toBeNull();
    expect([T + 98, T + 99, T + DAY - 1, T + DAY].map((at) => isAtLimit(state, A, at))).toEqual([true, true, true, false]);
    expect(isAtLimit(play(row(99)).state, A, T + 99)).toBe(false);
  });

  test('saying that the prices were seen the day before does not get around it', () => {
    const early = row(150).map((r, i) => ({ ...r, observedAt: r.createdAt - DAY + 1 + (i % 2) * 40_000 }));
    expect(play(early).results.filter((r) => r.held === null)).toHaveLength(100);
    // Nor does sending them with dates that go back a second each time
    const backwards = Array.from({ length: 150 }, (_, i) => report(A, i, T - i));
    expect(play(backwards).results.filter((r) => r.held === null)).toHaveLength(100);
  });

  test('all keys of one person count together, and other people do not', () => {
    const both = play([...row(60), ...row(60, 60, T + 60, B)]).state;
    expect(play([report(B, 130, T + 200)], both).last.held).toBeNull();
    const joined = applyMove(both, A, B)!;
    expect(isAtLimit(joined, A, T + 200)).toBe(true);
    for (const key of [A, B]) expect(play([report(key, 130, T + 200)], joined).last.held).toBe('too_many');
    expect(play([report(C, 130, T + 200)], joined).last.held).toBeNull();
  });

  test('reports that were rejected or anonymous do not count', () => {
    const rejected = row(100).map((r) => ({ ...r, prices: [{ fuel: 'regular' as const, mills: 9000, payment: 'credit' as const }] }));
    expect(play([...rejected, report(A, 130, T + 200)]).last.held).toBeNull();
    const pass = { keyId: 'k', salt: 's', signature: 'x' };
    const { state, results } = play(row(100).map((r, i) => ({ ...r, pubkey: String(i).padStart(64, '0'), pass })));
    expect(results.every((r) => r.held === null)).toBe(true);
    expect(state.trails.size).toBe(0);
  });
});

describe('the distance between two reports', () => {
  /** The farthest whole metre someone can get to in this time */
  const reach = (seconds: number) => Math.floor(16_093 + 44.704 * seconds);
  test.each([0, 60, HOUR, 10 * HOUR])('up to 10 miles and 100 miles an hour, %i seconds apart', (seconds) => {
    place('osm:way/1', reach(seconds));
    place('osm:way/2', reach(seconds) + 2);
    expect(play([report(A, 0, T), report(A, 'osm:way/1', T + seconds)]).last).toMatchObject({ held: null, awards: [{ points: 30 }] });
    expect(play([report(A, 0, T), report(A, 'osm:way/2', T + seconds)]).last).toMatchObject({ held: 'too_far', awards: [], accepted: [{ mills: 2899 }] });
  });

  test('goes by when prices were seen, so a day offline sent at once is fine in any order', () => {
    const stops = [0, 1, 2, 3, 4].map((h) => {
      place(`osm:way/1${h}`, h * 60 * MILE_M);
      return report(A, `osm:way/1${h}`, T + 5 * HOUR, { observedAt: T + h * HOUR });
    });
    for (const order of [[0, 1, 2, 3, 4], [4, 3, 2, 1, 0], [2, 0, 4, 1, 3]]) {
      expect(play(order.map((i) => stops[i]!)).results.map((r) => r.held)).toEqual([null, null, null, null, null]);
    }
  });

  test('a made-up time that fits one report but not another does not get around it', () => {
    place('osm:way/20', 900 * MILE_M);
    place('osm:way/21', 1800 * MILE_M);
    // Half way at a time long ago fits both ends, but the ends do not fit each other.
    const [start, middle, end] = [report(A, 0, T), report(A, 'osm:way/20', T, { observedAt: T - 10 * HOUR }), report(A, 'osm:way/21', T)];
    expect(play([start, middle, end]).results.map((r) => r.held)).toEqual([null, null, 'too_far']);
  });

  test('small steps at one moment do not add up', () => {
    const steps = Array.from({ length: 5 }, (_, i) => { place(`osm:way/3${i}`, i * 9 * MILE_M); return report(A, `osm:way/3${i}`, T); });
    expect(play(steps).results.map((r) => r.held)).toEqual([null, null, 'too_far', 'too_far', 'too_far']);
  });

  test('one far report does not clear the way for the next one there, nor get in the way back home', () => {
    place('osm:way/40', 1000 * MILE_M);
    place('osm:way/41', 1001 * MILE_M);
    expect(play([report(A, 0, T), report(A, 'osm:way/40', T + 60), report(A, 'osm:way/41', T + 120), report(A, 1, T + 180)]).results.map((r) => r.held))
      .toEqual([null, 'too_far', 'too_far', null]);
  });
});

test('up to the start of v3 nothing is held back, and what came before it counts from then on', () => {
  const { state, results } = play([...row(110, 0, V3_FROM - 200), report(A, 120, V3_FROM - 1)]);
  expect(results.every((r) => r.held === null)).toBe(true);
  expect(isAtLimit(state, A, V3_FROM - 1)).toBe(false);
  expect(play([report(A, 121, V3_FROM)], state).last.held).toBe('too_many');
});

describe('a price that was held back', () => {
  const full = play(row(100)).state;
  const H = T + HOUR;

  test("confirms another person's, who gets the bonus, and earns nothing for it", () => {
    const { state, last } = play([report(B, 130, H), report(A, 130, H + 60)], full);
    expect(last).toMatchObject({ held: 'too_many', awards: [{ pubkey: B, reason: 'confirmed_bonus', points: 5 }] });
    expect(last.station?.prices[0]?.status).toBe('confirmed');
    expect([points(state), points(state, B)]).toEqual([3000, 35]);
    // It was not a paid confirmation, so it does not use up the one in 12 hours.
    const later = play([report(A, 130, T + DAY + 60)], state).last;
    expect(later).toMatchObject({ held: null, awards: [] });
  });

  test('can be confirmed, without a bonus for it later', () => {
    const { state, last } = play([report(A, 130, H), report(B, 130, H + 60)], full);
    expect(last.awards).toMatchObject([{ pubkey: B, reason: 'confirmation', points: 3 }]);
    expect(last.station?.prices[0]?.status).toBe('confirmed');
    expect(points(state)).toBe(3000);
  });

  test('is not when somebody last earned something at the station', () => {
    const first = play([report(B, 130, T)], full);
    const earned = { at: T, reportId: first.state.tracks.first() && lastEarnedAt(first.state, 'osm:node/130')!.reportId };
    const held = play([report(A, 130, H), report(A, 130, H + 2 * HOUR)], first.state);
    expect(stationState(held.state, 'osm:node/130')?.prices[0]?.observedAt).toBe(H + 2 * HOUR);
    expect(lastEarnedAt(held.state, 'osm:node/130')).toEqual(earned);
    // One that could earn but was seen earlier than the current price counts too, and so does a new current one.
    const late = report(C, 130, H + 3 * HOUR, { observedAt: H });
    const after = play([late], held.state).state;
    expect(lastEarnedAt(after, 'osm:node/130')).toEqual({ at: late.createdAt, reportId: late.id });
    const newest = report(C, 130, H + 4 * HOUR);
    expect(lastEarnedAt(play([newest], after).state, 'osm:node/130')).toEqual({ at: newest.createdAt, reportId: newest.id });
    // Nobody ever earned anything here.
    expect(lastEarnedAt(play([report(A, 131, H)], full).state, 'osm:node/131')).toBeNull();
  });

  test('a replay gives the same results', () => {
    const reports = [...row(120), report(B, 110, H), report(A, 110, H + 60), report(A, 3, H + 90)];
    expect(play(reports).results).toEqual(play(reports).results);
  });

  test('says nothing of it in what is published', () => {
    const { state } = play([report(A, 130, H)], full);
    expect(JSON.stringify(stationState(state, 'osm:node/130'))).not.toContain('held');
  });
});
