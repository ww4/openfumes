import type { PriceView, StationView } from '@openfumes/scorer/views';
import { bestPrice, officialTime, shownPrices } from './prices.js';

const SEVEN = Date.parse('2026-12-23T12:00:00Z') / 1000;
const driver = (over: Partial<PriceView>): PriceView => ({ fuel: 'regular', payment: 'credit', mills: 1599, observedAt: SEVEN + 3600, status: 'reported', freshness: 'fresh', evidence: null, ...over });
const official: NonNullable<StationView['official']> = { source: "Régie de l'énergie", date: '2026-12-23', observedAt: SEVEN, freshness: 'fresh', prices: [{ fuel: 'regular', mills: 1419 }, { fuel: 'premium', mills: 1689 }] };
const station = (prices: PriceView[], over: Partial<StationView> = {}) => ({ prices, official, ...over }) as StationView;

test('the newer of a driver\'s price and the official one is shown, fuel by fuel', () => {
  expect(bestPrice(station([]), 'regular')).toMatchObject({ mills: 1419, official: { source: "Régie de l'énergie", date: '2026-12-23' } });
  expect(bestPrice(station([driver({})]), 'regular')).toEqual(driver({}));
  expect(bestPrice(station([driver({})]), 'premium')).toMatchObject({ mills: 1689 });
  expect(bestPrice(station([driver({ observedAt: SEVEN - 60, status: 'confirmed' })]), 'regular')).toMatchObject({ mills: 1419, status: 'reported' });
  expect(bestPrice(station([]), 'diesel')).toBeUndefined();
});

test('without official prices nothing changes', () => {
  const prices = [driver({})];
  expect(shownPrices({ prices })).toBe(prices);
});

test.each([
  ['2026-12-23T17:00:00Z', '7:00 this morning'],
  ['2026-12-24T04:30:00Z', '7:00 this morning'], // still the 23rd there
  ['2026-12-24T06:00:00Z', '7:00 yesterday morning'],
  ['2026-12-26T17:00:00Z', '7:00 AM on December 23'],
])('at %s the prices of the 23rd are of %s', (now, text) => expect(officialTime('2026-12-23', Date.parse(now) / 1000)).toBe(text));
