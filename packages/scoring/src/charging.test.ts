import type { ChargeCost, ChargeReport } from '@openfumes/protocol';
import { applyChargeReport, applyMove, chargeFreshness, currentCosts, emptyState, totals } from './index.js';

const NOW = 1796850000;
const DAY = 86_400;
const kwh = (mills: number, session = 0): ChargeCost => ({ unit: 'kwh', mills, session });
let n = 0;
const report = (pubkey: string, cost: ChargeCost, at = NOW, over: Partial<ChargeReport> = {}): ChargeReport =>
  ({ id: `r${++n}`, pubkey, cost, createdAt: at, observedAt: at, chargerId: 'afdc:1', speed: 'fast', geohash: 'dngy5k', ...over });

function play(...reports: ChargeReport[]) {
  let state = emptyState();
  const steps = reports.map((r) => {
    const result = applyChargeReport(state, r);
    state = result.state;
    return result.rejected ?? result.awards.map((a) => [a.pubkey, a.points, a.reason]);
  });
  return { state, steps, costs: currentCosts(state, 'afdc:1') };
}

test('a first report, a confirmation and a change earn what they do for gas', () => {
  const { steps, costs, state } = play(report('a', kwh(480)), report('b', kwh(480), NOW + 60), report('c', kwh(520), NOW + 8 * DAY));
  expect(steps).toEqual([
    [['a', 30, 'price_change']],
    [['b', 3, 'confirmation'], ['a', 5, 'confirmed_bonus']],
    [['c', 20, 'price_change']], // the old price was over a week old
  ]);
  expect(costs).toEqual([{ speed: 'fast', cost: kwh(520), observedAt: NOW + 8 * DAY, reporter: 'c', status: 'reported' }]);
  expect(totals(state).get('a')).toEqual({ points: 35, accepted: 1 });
});

test('fast and slow chargers at one site have their own prices', () => {
  const { costs } = play(report('a', kwh(480)), report('a', { unit: 'free' }, NOW + 1, { speed: 'slow' }));
  expect(costs.map((c) => [c.speed, c.cost.unit])).toEqual([['fast', 'kwh'], ['slow', 'free']]);
});

test.each<[string, ChargeCost, ChargeCost, boolean]>([
  ['half a cent apart', kwh(480), kwh(485), true],
  ['a cent apart', kwh(480), kwh(490), false],
  ['per minute instead of per kWh', kwh(480), { unit: 'minute', mills: 480, session: 0 }, false],
  ['with a session fee', kwh(480), kwh(480, 1000), false],
  ['both free', { unit: 'free' }, { unit: 'free' }, true],
  ['free and not', { unit: 'free' }, kwh(480), false],
])('prices %s', (_name, first, second, same) => {
  expect(play(report('a', first), report('b', second, NOW + 60)).costs[0]!.status).toBe(same ? 'confirmed' : 'reported');
});

test.each<[string, ChargeReport, string]>([
  ['too high', report('b', kwh(2001)), 'out_of_band'],
  ['too low', report('b', { unit: 'hour', mills: 99, session: 0 }), 'out_of_band'],
  ['with an absurd fee', report('b', kwh(480, 20_001)), 'out_of_band'],
  ['from the future', report('b', kwh(480), NOW, { observedAt: NOW + 601 }), 'future'],
  ['seen too long ago', report('b', kwh(480), NOW, { observedAt: NOW - DAY - 1 }), 'too_old'],
  ['from the same key again at once', report('a', kwh(500), NOW + 60), 'throttled'],
])('a price %s changes nothing', (_name, bad, reason) => {
  const { steps, costs } = play(report('a', kwh(480)), bad);
  expect(steps[1]).toBe(reason);
  expect(costs[0]!.cost).toEqual(kwh(480));
});

test('two keys of one person cannot confirm each other, and share the limit', () => {
  const { state } = play(report('a', kwh(480)));
  const moved = applyMove(state, 'a', 'b')!;
  expect(applyChargeReport(moved, report('b', kwh(480), NOW + 60)).rejected).toBe('throttled');
  const later = applyChargeReport(moved, report('b', kwh(480), NOW + 7200));
  expect(later.awards).toEqual([]);
  expect(currentCosts(later.state, 'afdc:1')[0]).toMatchObject({ status: 'reported', reporter: 'b' });
});

test('a charging price stays good for longer than a gas price', () => {
  expect([6, 8, 31, 91].map((days) => chargeFreshness(NOW, NOW + days * DAY))).toEqual(['fresh', 'aging', 'stale', 'expired']);
});
