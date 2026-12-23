import type { Fuel, Report } from '@openfumes/protocol';
import { judgeLine, type Rejection, type ScoringContext } from './index.js';

const T = 1796850000;
const ctx: ScoringContext = {
  stations: new Map([
    ['osm:node/1', { id: 'osm:node/1', name: 'One', brand: null, lat: 38.5, lon: -89.8, region: 'PADD2' }],
  ]),
  reference: (region, fuel) => (region === 'PADD2' && fuel === 'regular' ? 3000 : null),
  scorerPubkey: 'f'.repeat(64),
};

interface Case {
  mills?: number;
  fuel?: Fuel;
  observedAt?: number;
  stationId?: string;
  lastAcceptedAt?: number;
}

function judge({ mills = 2899, fuel = 'regular', observedAt = T - 60, stationId = 'osm:node/1', lastAcceptedAt }: Case) {
  const line = { fuel, mills, payment: 'credit' as const };
  const report: Report = {
    id: 'a'.repeat(64), pubkey: 'b'.repeat(64), createdAt: T, stationId, geohash: 'dngy5k', observedAt, currency: 'USD', unit: 'gal', prices: [line],
  };
  return judgeLine(report, line, ctx, lastAcceptedAt ?? null);
}

test.each<[string, Case, Rejection | null]>([
  ['good line', {}, null],
  ['unknown station', { stationId: 'osm:node/2' }, 'unknown_station'],
  ['future', { observedAt: T + 601 }, 'future'],
  ['edge of skew', { observedAt: T + 600 }, null],
  ['too old', { observedAt: T - 86401 }, 'too_old'],
  ['edge of age', { observedAt: T - 86400 }, null],
  ['too low', { mills: 1499 }, 'out_of_band'],
  ['low edge', { mills: 1500 }, null],
  ['too high', { mills: 4801 }, 'out_of_band'],
  ['high edge', { mills: 4800 }, null],
  ['mistyped', { mills: 28990 }, 'out_of_band'],
  ['no reference, in range', { fuel: 'diesel', mills: 3459 }, null],
  ['no reference, too low', { fuel: 'diesel', mills: 999 }, 'out_of_band'],
  ['no reference, too high', { fuel: 'diesel', mills: 9991 }, 'out_of_band'],
  ['throttled', { lastAcceptedAt: T - 1799 }, 'throttled'],
  ['throttle expired', { lastAcceptedAt: T - 1800 }, null],
  ['the first reason in spec order wins', { stationId: 'osm:node/2', observedAt: T + 601, mills: 1 }, 'unknown_station'],
])('%s', (_name, input, expected) => {
  expect(judge(input)).toBe(expected);
});

test('band edges are exact for reference prices that do not multiply evenly in floating point', () => {
  for (let ref = 2000; ref < 6000; ref += 5) {
    const at = (mills: number) =>
      judgeLine(
        { id: '', pubkey: '', createdAt: T, stationId: 'osm:node/1', geohash: '', observedAt: T, currency: 'USD', unit: 'gal', prices: [] },
        { fuel: 'regular', mills, payment: 'credit' },
        { ...ctx, reference: () => ref },
        null,
      );
    const high = (ref * 16) / 10; // exact: ref is a multiple of 5
    expect([ref, at(high), at(high + 1)]).toEqual([ref, null, 'out_of_band']);
  }
});
