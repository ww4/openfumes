import { unitsIn, type Country, type PriceLine, type Report } from '@openfumes/protocol';
import { ABS_LIMITS_MILLS, applyReport, emptyState, MATCH_TOLERANCE_BY_COUNTRY, priceBand, RULES_VERSION, sameMills, stationState, type ScoringContext, type ScoringState } from './index.js';

// Two made-up stations, one on each side of the border.
const T = 1796850000;
const [A, B] = ['a', 'b'].map((k) => k.repeat(64)) as [string, string];
const [US, CA] = ['osm:node/1', 'osm:node/2'];
const place = { name: 'Example Gas', brand: null, lat: 45, lon: -74.7 };
const ctx: ScoringContext = {
  stations: new Map([
    [US, { ...place, id: US, region: 'PADD1A' }],
    [CA, { ...place, id: CA, lat: 45.1, region: 'CA-ON', country: 'CA' }],
  ]),
  reference: (region) => (region === 'PADD1A' ? 3000 : null),
  scorerPubkey: 'f'.repeat(64),
};

let nextId = 0;
const report = (pubkey: string, at: number, line: Partial<PriceLine> & { mills: number }, stationId = CA, units: Country = 'CA'): Report => ({
  id: String(++nextId).padStart(64, '0'), pubkey, createdAt: at, observedAt: at, stationId, geohash: 'zzzzzz', ...unitsIn(units),
  prices: [{ fuel: 'regular', payment: 'credit', ...line }],
});
function play(...reports: Report[]) {
  let state: ScoringState = emptyState();
  return reports.map((r) => {
    const result = applyReport(state, r, ctx);
    state = result.state;
    return { ...result, now: stationState(state, r.stationId) };
  });
}

test('the US numbers, and so the version of the rules, are what they were', () => {
  expect(RULES_VERSION).toBe('v2');
  expect(ABS_LIMITS_MILLS.US).toEqual([1000, 9990]);
  expect(MATCH_TOLERANCE_BY_COUNTRY.US).toBe(11);
});

test('a Canadian station takes Canadian prices, and its state says what they are in', () => {
  const [result] = play(report(A, T, { mills: 1599 }));
  expect(result).toMatchObject({ rejected: [], awards: [{ points: 30, reason: 'price_change' }] });
  expect(result!.now).toMatchObject({ currency: 'CAD', unit: 'l', prices: [{ mills: 1599 }] });
});

test('a report in the units of the other country is rejected on both sides, whatever the amount', () => {
  for (const [stationId, units, mills] of [[CA, 'US', 1599], [US, 'CA', 2999]] as const) {
    expect(play(report(A, T, { mills }, stationId, units))[0]).toMatchObject({ accepted: [], rejected: [{ reason: 'wrong_units' }], station: null });
  }
  expect(play(report(A, T, { mills: 1599 }, 'osm:node/3'))[0]!.rejected).toMatchObject([{ reason: 'unknown_station' }]);
});

test.each([[499, false], [500, true], [3500, true], [5000, true], [5001, false]])('without a reference price, %i a litre is accepted: %s', (mills, accepted) => {
  expect(play(report(A, T, { mills }))[0]!.accepted).toHaveLength(accepted ? 1 : 0);
  expect(priceBand(null, 'CA')).toEqual([500, 5000]);
});

test('two tenths of a cent is the same price per litre, and a cent is not', () => {
  expect([sameMills(1599, 1601, 'CA'), sameMills(1599, 1602, 'CA'), sameMills(1599, 1609, 'CA'), sameMills(2890, 2899, 'US')]).toEqual([true, false, false, true]);
  const second = (mills: number) => play(report(A, T, { mills: 1599 }), report(B, T + 60, { mills }))[1]!;
  expect(second(1601).now!.prices[0]).toMatchObject({ status: 'confirmed' });
  expect(second(1609)).toMatchObject({ awards: [{ reason: 'price_change' }], now: { prices: [{ mills: 1609, status: 'reported' }] } });
});

test('a pump that charges a cent a litre more than it shows is warned about', () => {
  const warned = (stationId: string, units: Country, paid: number, shown: number) =>
    play(report(A, T, { mills: paid, evidence: 'receipt', pumpMills: shown }, stationId, units))[0]!.now!.pumps.length;
  expect(warned(CA, 'CA', 1609, 1599)).toBe(1);
  expect(warned(CA, 'CA', 1600, 1599)).toBe(0);
  expect(warned(US, 'US', 2909, 2899)).toBe(0);
});
