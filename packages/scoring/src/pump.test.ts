import type { PriceLine, Report } from '@openfumes/protocol';
import { applyReport, emptyState, stationState, type ScoringContext, type ScoringState } from './index.js';

const T = 1796850000;
const MIN = 60;
const HOUR = 3600;
const DAY = 24 * HOUR;
const [A, B, C] = ['a', 'b', 'c'].map((k) => k.repeat(64)) as [string, string, string];
const ctx: ScoringContext = {
  stations: new Map([['osm:node/1', { id: 'osm:node/1', name: 'One', brand: null, lat: 38.5, lon: -89.8, region: 'PADD2' }]]),
  reference: () => 3000,
  scorerPubkey: 'f'.repeat(64),
};

let nextId = 0;
const report = (pubkey: string, observedAt: number, line: Partial<PriceLine> & { mills: number }, createdAt = observedAt): Report => ({
  id: String(++nextId).padStart(64, '0'), pubkey, createdAt, observedAt, stationId: 'osm:node/1', geohash: 'zzzzzz', currency: 'USD', unit: 'gal',
  prices: [{ fuel: 'regular', payment: 'credit', ...line }],
});
const photo = { evidence: 'photo' } as const;
const receipt = { evidence: 'receipt' } as const;

function play(...reports: Report[]) {
  let state: ScoringState = emptyState();
  const results = reports.map((r) => {
    const result = applyReport(state, r, ctx);
    state = result.state;
    return result;
  });
  const station = stationState(state, 'osm:node/1')!;
  return { results, price: station.prices[0]!, pumps: station.pumps };
}

const wrongPump = report(A, T, { mills: 3099, ...receipt, pumpMills: 3899 });

test('a receipt that differs from the pump sets the price and warns about the pump', () => {
  const { results, price, pumps } = play(wrongPump);
  expect(price).toMatchObject({ mills: 3099, evidence: 'receipt', status: 'reported' });
  expect(pumps).toEqual([{ fuel: 'regular', payment: 'credit', pumpMills: 3899, paidMills: 3099, observedAt: T, people: 1 }]);
  expect(results[0]!.station!.pumps).toHaveLength(1);
});

test('a photo of that pump does not bring the wrong price back', () => {
  const { price, pumps, results } = play(wrongPump, report(B, T + 5 * HOUR, { mills: 3899, ...photo }));
  expect(price.mills).toBe(3099);
  expect(pumps).toHaveLength(1);
  expect(results[1]!.awards).toEqual([]);
});

test('nor can that photo confirm the wrong price for someone who types it', () => {
  const { price } = play(wrongPump, report(B, T + HOUR, { mills: 3899, ...photo }), report(C, T + 2 * HOUR, { mills: 3899 }));
  expect(price).toMatchObject({ mills: 3899, status: 'reported' });
});

test('the same person can send the receipt minutes after the photo, and that warns too', () => {
  const { results, price, pumps } = play(report(A, T, { mills: 3899, ...photo }), report(A, T + 5 * MIN, { mills: 3099, ...receipt }));
  expect(results[1]!.rejected).toEqual([]);
  expect(price.mills).toBe(3099);
  expect(pumps).toMatchObject([{ pumpMills: 3899, paidMills: 3099 }]);
});

test('two receipts in a row are still too soon', () => {
  const { results } = play(wrongPump, report(A, T + 5 * MIN, { mills: 3199, ...receipt }));
  expect(results[1]!.rejected).toMatchObject([{ reason: 'throttled' }]);
});

test('a receipt wins over a photo taken just after it, whichever arrives first', () => {
  const [paid, seen] = [report(A, T, { mills: 3099, ...receipt }), report(B, T + 5 * MIN, { mills: 3899, ...photo })];
  expect(play(paid, seen).price.mills).toBe(3099);
  expect(play(seen, { ...paid, createdAt: T + 10 * MIN }).price.mills).toBe(3099);
  // Two people may have seen the price change, so nobody is warned.
  expect(play(paid, seen).pumps).toEqual([]);
});

test('a later photo is a new price', () => {
  const { price } = play(report(A, T, { mills: 3099, ...receipt }), report(B, T + 2 * HOUR, { mills: 3199, ...photo }));
  expect(price.mills).toBe(3199);
});

test('a second person with the same mismatch counts, and the same person again does not', () => {
  const again = { mills: 3099, ...receipt, pumpMills: 3899 };
  expect(play(wrongPump, report(B, T + HOUR, again)).pumps).toMatchObject([{ people: 2, observedAt: T + HOUR }]);
  expect(play(wrongPump, report(A, T + HOUR, again)).pumps).toMatchObject([{ people: 1 }]);
});

test.each<[string, Report]>([
  ['a photo shows the right price', report(B, T + 2 * HOUR, { mills: 3099, ...photo })],
  ['a photo shows a new price', report(B, T + 2 * HOUR, { mills: 3299, ...photo })],
  ['a receipt agrees with the pump', report(B, T + 2 * HOUR, { mills: 3199, ...receipt, pumpMills: 3199 })],
  ['the price becomes what the pump shows', report(B, T + 2 * HOUR, { mills: 3899 })],
  ['a receipt says what the pump shows', report(B, T + 2 * HOUR, { mills: 3899, ...receipt })],
  ['a week passes', report(B, T + 8 * DAY, { mills: 3199 })],
])('the warning ends when %s', (_name, next) => {
  expect(play(wrongPump, next).pumps).toEqual([]);
});

test('a typed price leaves the warning', () => {
  expect(play(wrongPump, report(B, T + 2 * HOUR, { mills: 3199 })).pumps).toHaveLength(1);
});

test('a pump price that cannot be right is ignored', () => {
  const { price, pumps } = play(report(A, T, { mills: 3099, ...receipt, pumpMills: 9999 }));
  expect(price.mills).toBe(3099);
  expect(pumps).toEqual([]);
});

describe('a sign counts for less', () => {
  const sign = { evidence: 'sign' } as const;

  test.each([['a pump photo', photo], ['a receipt', receipt]])('than %s around the same time, whichever arrives first', (_name, stronger) => {
    const [read, better] = [report(A, T + 5 * MIN, { mills: 3099, ...sign }), report(B, T, { mills: 3199, ...stronger })];
    expect(play(better, read).price.mills).toBe(3199);
    expect(play(read, { ...better, createdAt: T + 10 * MIN }).price.mills).toBe(3199);
  });
  test('but a later sign is a new price', () => {
    expect(play(report(B, T, { mills: 3199, ...photo }), report(A, T + 2 * HOUR, { mills: 3099, ...sign })).price).toMatchObject({ mills: 3099, evidence: 'sign' });
  });
  test('and it neither starts nor ends a warning about a pump', () => {
    expect(play(report(A, T, { mills: 3899, ...sign }), report(A, T + 5 * MIN, { mills: 3099, ...receipt })).pumps).toEqual([]);
    expect(play(wrongPump, report(B, T + 2 * HOUR, { mills: 3099, ...sign })).pumps).toHaveLength(1);
  });
  test('someone who passed the sign can still send the pump and the receipt right after', () => {
    const { results } = play(report(A, T, { mills: 3099, ...sign }), report(A, T + 5 * MIN, { mills: 3099, ...photo }), report(A, T + 10 * MIN, { mills: 3099, ...receipt }), report(A, T + 15 * MIN, { mills: 3099, ...sign }));
    expect(results.map((r) => r.rejected.length)).toEqual([0, 0, 0, 1]);
  });
});
