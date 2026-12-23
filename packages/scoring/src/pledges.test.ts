import type { Pledge, PriceLine, Report } from '@openfumes/protocol';
import { judgePledge, matchPledges, type ScoringContext } from './index.js';

const T = 1796850000;
const DAY = 86_400;
const ctx: ScoringContext = {
  stations: new Map([['osm:node/1', { id: 'osm:node/1', name: 'One', brand: null, lat: 38.5, lon: -89.8, region: 'PADD2' }]]),
  reference: () => null,
  scorerPubkey: 'f'.repeat(64),
};
const pledge = (over: Partial<Pledge> = {}): Pledge => ({
  id: 'p1', pubkey: 'pledger', createdAt: T, stationId: 'osm:node/1', geohash: 'dngejx', scorer: 'f'.repeat(64), fuel: null, sats: 500,
  expiresAt: T + 7 * DAY, note: '', ...over,
});
const regular: PriceLine = { fuel: 'regular', mills: 2899, payment: 'credit' };
const report = (over: Partial<Report> = {}): Report => ({
  id: 'r1', pubkey: 'reporter', createdAt: T + 60, stationId: 'osm:node/1', geohash: 'dngejx', observedAt: T + 60, currency: 'USD', unit: 'gal', prices: [regular], ...over,
});

test.each<[string, Partial<Pledge>, string | null]>([
  ['20 sats', { sats: 20 }, 'amount'],
  ['21 sats', { sats: 21 }, null],
  ['50,000 sats', { sats: 50_000 }, null],
  ['50,001 sats', { sats: 50_001 }, 'amount'],
  ['30 days', { expiresAt: T + 30 * DAY }, null],
  ['30 days and a second', { expiresAt: T + 30 * DAY + 1 }, 'lifetime'],
  ['an expiry that is already past', { expiresAt: T }, 'lifetime'],
  ['another scorer', { scorer: 'e'.repeat(64) }, 'other_scorer'],
  ['an unknown station', { stationId: 'osm:node/2' }, 'unknown_station'],
])('a pledge with %s', (_name, over, expected) => expect(judgePledge(pledge(over), ctx)).toBe(expected));

test('the first matching report wins the pledge', () => {
  expect(matchPledges([pledge()], report(), [regular])).toEqual([
    { pledgeId: 'p1', reportId: 'r1', pledger: 'pledger', reporter: 'reporter', stationId: 'osm:node/1', sats: 500 },
  ]);
});

test('one report can win several pledges', () => {
  expect(matchPledges([pledge(), pledge({ id: 'p2', fuel: 'regular' })], report(), [regular]).map((c) => c.pledgeId)).toEqual(['p1', 'p2']);
});

test.each<[string, Pledge, Report, PriceLine[]]>([
  ['the pledger’s own report', pledge(), report({ pubkey: 'pledger' }), [regular]],
  ['a price seen before the pledge', pledge(), report({ observedAt: T }), [regular]],
  ['a price seen at expiry', pledge(), report({ observedAt: T + 7 * DAY }), [regular]],
  ['another station', pledge({ stationId: 'osm:node/3' }), report(), [regular]],
  ['another fuel', pledge({ fuel: 'diesel' }), report(), [regular]],
  ['a report with no accepted price', pledge(), report(), []],
  ['the price of DEF, which is not a fuel', pledge(), report(), [{ ...regular, fuel: 'def' }]],
])('is not won by %s', (_name, p, r, accepted) => expect(matchPledges([p], r, accepted)).toEqual([]));
