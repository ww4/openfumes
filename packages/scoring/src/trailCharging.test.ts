import { unitsIn, type ChargeReport, type Report } from '@openfumes/protocol';
import { applyChargeReport, applyMove, applyReport, CHARGE_LIMITS_FROM, currentCosts, emptyState, isAtLimit, totals, V3_FROM, type ScoringContext, type ScoringState, type Station } from './index.js';

const T = V3_FROM + 5 * 86_400;
const [HOUR, DAY] = [3600, 86_400];
const [A, B] = ['a', 'b'].map((k) => k.repeat(64)) as [string, string];
const DEGREE_M = (6_371_009 * Math.PI) / 180;
const at = (metresNorth: number) => ({ lat: 30 + metresNorth / DEGREE_M, lon: -90 });
/** Stations and chargers in one row, 50 m apart */
const stations = new Map(Array.from({ length: 160 }, (_, i) => [`osm:node/${i}`, { id: `osm:node/${i}`, name: '', brand: null, ...at(i * 50), region: 'PADD3' } as Station]));
const ctx: ScoringContext = { stations: stations as ScoringContext['stations'], reference: () => 3000, scorerPubkey: 'f'.repeat(64) };

let nextId = 0;
type Step = (state: ScoringState) => { state: ScoringState; held: string | null; points: number; rejected: unknown };
const sum = (awards: { points: number }[]) => awards.reduce((n, a) => n + a.points, 0);
const gas = (pubkey: string, i: number, sentAt: number, seenAt = sentAt): Step => (state) => {
  const report = { id: `g${++nextId}`, pubkey, createdAt: sentAt, observedAt: seenAt, stationId: `osm:node/${i}`, geohash: 'zzzzzz', ...unitsIn('US'), prices: [{ fuel: 'regular', mills: 2899, payment: 'credit' }] } as Report;
  const { awards, ...result } = applyReport(state, report, ctx);
  return { ...result, points: sum(awards), rejected: result.rejected[0] ?? null };
};
const charge = (pubkey: string, i: number, sentAt: number, seenAt = sentAt, metresNorth = i * 50, over: Partial<ChargeReport> = {}): Step => (state) => {
  const report: ChargeReport = { id: `c${++nextId}`, pubkey, createdAt: sentAt, observedAt: seenAt, chargerId: `afdc:${i}`, speed: 'fast', geohash: 'zzzzzz', cost: { unit: 'kwh', mills: 480, session: 0 }, ...over };
  const { awards, ...result } = applyChargeReport(state, report, at(metresNorth));
  return { ...result, points: sum(awards) };
};
function play(steps: Step[], from = emptyState()) {
  let state = from;
  const results = steps.map((step) => {
    const result = step(state);
    state = result.state;
    return result;
  });
  return { state, results, last: results.at(-1)! };
}
const many = (kind: typeof gas | typeof charge, count: number, start = T, first = 0) => Array.from({ length: count }, (_, i) => kind(A, first + i, start + i));

test('the 100th charger earns and the 101st does not, though its price shows', () => {
  const { results, state } = play(many(charge, 101));
  expect(results[99]).toMatchObject({ held: null, points: 30 });
  expect(results[100]).toMatchObject({ held: 'too_many', points: 0, rejected: null });
  expect(currentCosts(state, 'afdc:100')).toMatchObject([{ cost: { mills: 480 }, status: 'reported' }]);
  expect(totals(state).get(A)).toEqual({ points: 3000, accepted: 101 });
});

test('stations and chargers count together, whichever comes last', () => {
  const { state } = play([...many(gas, 60), ...many(charge, 40, T + 100)]);
  expect(isAtLimit(state, A, T + 200)).toBe(true);
  for (const next of [gas(A, 70, T + 200), charge(A, 70, T + 200)]) expect(play([next], state).last).toMatchObject({ held: 'too_many', points: 0 });
  // Places already among them still earn, and so does everything once the first is a day old.
  expect(play([charge(A, 5, T + HOUR, T + HOUR, 250, { cost: { unit: 'kwh', mills: 520, session: 0 } })], state).last).toMatchObject({ held: null, points: 10 });
  expect(play([charge(A, 70, T + DAY - 1)], state).last.held).toBe('too_many');
  expect(play([charge(A, 70, T + DAY)], state).last.held).toBeNull();
  const almost = play([...many(gas, 60), ...many(charge, 39, T + 100)]).state;
  expect(isAtLimit(almost, A, T + 200)).toBe(false);
  expect(play([charge(A, 70, T + 200)], almost).last.held).toBeNull();
});

test.each([0, HOUR])('a jump between a station and a charger is caught at 10 miles and 100 miles an hour, %i seconds apart', (seconds) => {
  const reach = Math.floor(16_093 + 44.704 * seconds);
  for (const [metres, held] of [[reach, null], [reach + 2, 'too_far']] as const) {
    expect(play([gas(A, 0, T), charge(A, 1, T + seconds, T + seconds, metres)]).last).toMatchObject({ held, points: held ? 0 : 30 });
    expect(play([charge(A, 1, T, T, metres), gas(A, 0, T + seconds)]).last).toMatchObject({ held, points: held ? 0 : 30 });
  }
});

test('a held charging price confirms another, who gets the bonus, and is not paid later itself', () => {
  const full = play(many(gas, 100)).state;
  const confirms = play([charge(B, 120, T + 200), charge(A, 120, T + 300)], full);
  expect(confirms.last).toMatchObject({ held: 'too_many', points: 5 });
  expect([A, B].map((k) => totals(confirms.state).get(k)!.points)).toEqual([3000, 35]);
  expect(currentCosts(confirms.state, 'afdc:120')[0]!.status).toBe('confirmed');
  const confirmed = play([charge(A, 121, T + 200), charge(B, 121, T + 300)], full);
  expect([A, B].map((k) => totals(confirmed.state).get(k)!.points)).toEqual([3000, 3]);
});

test('the keys of one person count together', () => {
  const apart = play([...many(gas, 60), ...Array.from({ length: 40 }, (_, i) => charge(B, i, T + 100 + i))]).state;
  expect(play([charge(B, 70, T + 200)], apart).last.held).toBeNull();
  expect(play([charge(A, 70, T + 200)], applyMove(apart, A, B)!).last.held).toBe('too_many');
});

test('rejected reports do not count, and nothing is held back before the start', () => {
  const free = { cost: { unit: 'kwh', mills: 90_000, session: 0 } } as const;
  const rejected = Array.from({ length: 100 }, (_, i) => charge(A, i, T + i, T + i, i * 50, free));
  expect(play([...rejected, charge(A, 120, T + 200)]).last).toMatchObject({ held: null, points: 30 });
  const before = play([...many(gas, 60, CHARGE_LIMITS_FROM - 300), ...many(charge, 60, CHARGE_LIMITS_FROM - 200), charge(A, 120, CHARGE_LIMITS_FROM - 1)]);
  expect(before.results.every((r) => r.held === null)).toBe(true);
  expect(play([charge(A, 121, CHARGE_LIMITS_FROM)], before.state).last.held).toBe('too_many');
  expect(CHARGE_LIMITS_FROM).toBe(V3_FROM);
});

test('with a later start for chargers, everything until then is as under v3, and what follows is v4', async () => {
  const late = V3_FROM + 40 * DAY;
  vi.resetModules();
  vi.doMock('./constants.js', async (original) => {
    const real = await original<typeof import('./constants.js')>();
    return { ...real, CHARGE_LIMITS_FROM: late };
  });
  const s = await import('./index.js');
  const { holdBack, isFull } = await import('./trail.js');
  const stop = (i: number, createdAt: number, charger: boolean) => ({ place: charger ? `afdc:${i}` : `osm:node/${i}`, ...(charger && { charger: true as const }), at: at(i * 50), observedAt: createdAt, createdAt }) as Parameters<typeof holdBack>[1];
  const chargers = Array.from({ length: 100 }, (_, i) => stop(i, late - 200 + i, true));
  expect([stop(120, late - 1, true), stop(120, late - 1, false)].map((r) => holdBack(chargers, r))).toEqual([null, null]);
  expect([stop(120, late, true), stop(120, late, false)].map((r) => holdBack(chargers, r))).toEqual(['too_many', 'too_many']);
  expect([late - 1, late].map((time) => isFull(chargers, time))).toEqual([false, true]);
  expect(s.currentCosts(s.emptyState(), 'afdc:1')).toEqual([]);
  vi.doUnmock('./constants.js');
  vi.resetModules();
});
