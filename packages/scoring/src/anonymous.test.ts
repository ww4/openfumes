import type { Report } from '@openfumes/protocol';
import { applyReport, emptyState, stationState, totals, type ScoringContext, type ScoringState } from './index.js';

const T = 1796850000;
const HOUR = 3600;
const [A, B] = ['a', 'b'].map((k) => k.repeat(64)) as [string, string];
const ctx: ScoringContext = {
  stations: new Map([['osm:node/1', { id: 'osm:node/1', name: 'One', brand: null, lat: 38.5267, lon: -89.8419, region: 'PADD2' }]]),
  reference: () => 3000,
  scorerPubkey: 'f'.repeat(64),
};
let next = 0;
const report = (pubkey: string, mills: number, at: number, over: Partial<Report> = {}): Report => ({
  id: String(++next).padStart(64, '0'), pubkey, createdAt: at, observedAt: at, stationId: 'osm:node/1', geohash: 'zzzzzz', currency: 'USD', unit: 'gal',
  prices: [{ fuel: 'regular', mills, payment: 'credit' }], ...over,
});
/** Each one is signed with a key of its own. */
const anonymous = (mills: number, at: number, over: Partial<Report> = {}): Report =>
  report(String(++next).padStart(64, 'c'), mills, at, { pass: { keyId: '', salt: '', signature: '' }, ...over });

function play(...reports: Report[]) {
  let state: ScoringState = emptyState();
  const results = reports.map((r) => {
    const result = applyReport(state, r, ctx);
    state = result.state;
    return result;
  });
  return { state, last: results.at(-1)!, awards: results.flatMap((r) => r.awards), price: stationState(state, 'osm:node/1')?.prices[0], pump: stationState(state, 'osm:node/1')?.pumps[0] };
}

test('an anonymous report sets the price, and earns nothing for anyone', () => {
  const { price, awards, state } = play(anonymous(2899, T));
  expect(price).toMatchObject({ mills: 2899, status: 'reported', anonymous: true });
  expect(awards).toEqual([]);
  expect(totals(state).size).toBe(0);
});

test('a pass is good for one report, whatever came of it', () => {
  const first = anonymous(99999, T);
  const { last, price } = play(first, { ...anonymous(2899, T + HOUR), pubkey: first.pubkey });
  expect(last.rejected).toMatchObject([{ reason: 'pass_used' }]);
  expect(price).toBeUndefined();
});

test.each([
  ['two anonymous reports', [anonymous(2899, T), anonymous(2899, T + HOUR)], 'reported'],
  ['one person, by name and anonymously', [report(A, 2899, T), anonymous(2899, T + HOUR)], 'reported'],
  ['the other way around', [anonymous(2899, T), report(A, 2899, T + HOUR)], 'reported'],
  ['two people by name, with an anonymous one between', [report(A, 2899, T), anonymous(2899, T + HOUR), report(B, 2899, T + 2 * HOUR)], 'confirmed'],
  ['two people by name, then an anonymous one', [report(A, 2899, T), report(B, 2899, T + HOUR), anonymous(2899, T + 2 * HOUR)], 'confirmed'],
])('%s', (_name, reports, status) => {
  expect(play(...reports).price!.status).toBe(status);
});

test('nobody earns the bonus for a price that started anonymously', () => {
  const { awards } = play(anonymous(2899, T), report(A, 2899, T + HOUR), report(B, 2899, T + 2 * HOUR));
  expect(awards.map((a) => a.reason)).toEqual(['confirmation', 'confirmation']);
});

describe('against a price two people agree on', () => {
  const agreed = [report(A, 2899, T), report(B, 2899, T + HOUR)];

  test('an anonymous report does not replace it while it is fresh, also with a receipt', () => {
    expect(play(...agreed, anonymous(1899, T + 2 * HOUR)).price).toMatchObject({ mills: 2899, status: 'confirmed' });
    const receipt = anonymous(1899, T + 1.5 * HOUR, { prices: [{ fuel: 'regular', mills: 1899, payment: 'credit', evidence: 'receipt' }] });
    expect(play(...agreed, receipt).price).toMatchObject({ mills: 2899, status: 'confirmed' });
  });

  test('a person by name does, and so does an anonymous report a day later', () => {
    expect(play(...agreed, report('d'.repeat(64), 3099, T + 2 * HOUR)).price).toMatchObject({ mills: 3099 });
    expect(play(...agreed, anonymous(3099, T + 26 * HOUR)).price).toMatchObject({ mills: 3099, status: 'reported' });
  });
});

test('an anonymous report starts no warning about a pump, and ends none', () => {
  const wrongPump: Partial<Report> = { prices: [{ fuel: 'regular', mills: 2899, payment: 'credit', evidence: 'receipt', pumpMills: 3899 }] };
  expect(play(anonymous(2899, T, wrongPump)).pump).toBeUndefined();
  const photo: Partial<Report> = { prices: [{ fuel: 'regular', mills: 2899, payment: 'credit', evidence: 'photo' }] };
  expect(play(report(A, 2899, T, wrongPump), anonymous(2899, T + 2 * HOUR, photo)).pump).toMatchObject({ pumpMills: 3899 });
  expect(play(report(A, 2899, T, wrongPump), report(B, 2899, T + 2 * HOUR, photo)).pump).toBeUndefined();
});
