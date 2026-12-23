import type { RouteStation } from '@openfumes/scorer/views';
import { stationMark, stationMarks } from './marks.js';

const stop = (cheapest: boolean, freshness: 'fresh' | 'aging' | 'expired' = 'fresh'): RouteStation => ({
  id: 'osm:node/1', name: 'Corner Fuel', nameSource: 'osm', nameSuggestions: [], nameLinks: [], brand: null, lat: 38.5, lon: -89.8,
  prices: [{ fuel: 'regular', payment: 'credit', mills: 2989, observedAt: 1796850000, status: 'reported', freshness, evidence: null }],
  pumps: [], estimate: {}, potSats: 0, verifiedSats: 0, pledgeCount: 0, alongM: 0, offsetM: 0, cheapest,
});

test('only the cheapest on a route stands out, and an old price still shows its age', () => {
  expect(stationMark(stop(true), 'regular').state).toBe('cheapest');
  expect(stationMark(stop(false), 'regular').state).toBe('fresh');
  expect(stationMark(stop(true, 'aging'), 'regular').state).toBe('aging');
  expect(stationMark(stop(true, 'expired'), 'regular').state).toBe('none');
  const { alongM: _a, offsetM: _o, cheapest: _c, ...onMap } = stop(true);
  expect(stationMark(onMap, 'regular').state).toBe('fresh');
});

test('a truck stop that only a chain has is flagged under its name', () => {
  expect(stationMark({ ...stop(false), prices: [], unconfirmed: true }, 'regular')).toMatchObject({ unconfirmed: true, flag: '\nUnconfirmed' });
  expect(stationMark(stop(false), 'regular')).toMatchObject({ unconfirmed: false, flag: '' });
});

const priced = (id: number, mills: number | null, country?: 'CA') => ({
  ...stop(false), id: `osm:node/${id}`, ...(country && { country }), prices: mills === null ? [] : [{ ...stop(false).prices[0]!, mills }],
});

test('a Canadian price is on the map in cents, with nothing raised', () => {
  expect(stationMark(priced(1, 1599, 'CA'), 'regular')).toMatchObject({ price: '159.9¢', tenths: '' });
  expect(stationMark(priced(1, null, 'CA'), 'regular')).toMatchObject({ price: '- - -', tenths: '' });
  expect(stationMark(priced(1, 2989), 'regular')).toMatchObject({ price: '$2.98', tenths: '9' });
});

test('across the border, neither country goes first on the map for having smaller numbers', () => {
  const us = [priced(1, 3099), priced(2, 2899), priced(3, null)];
  expect(stationMarks(us, 'regular')).toEqual(us.map((s) => stationMark(s, 'regular')));
  const marks = stationMarks([...us, priced(4, 1649, 'CA'), priced(5, 1599, 'CA'), priced(6, 1599, 'CA')], 'regular');
  expect(marks.map((m) => m.order)).toEqual([1, 0, 1e6, 1, 0, 0]);
});

test('with an exchange rate, labels on both sides go by what a price is worth', () => {
  const marks = stationMarks([priced(1, 2899), priced(2, 3099), priced(3, 1099, 'CA'), priced(4, 999, 'CA')], 'regular', { usdCad: 1.4, date: '2026-12-22' });
  expect([...marks].sort((a, b) => a.order - b.order).map((m) => m.id)).toEqual(['osm:node/4', 'osm:node/1', 'osm:node/3', 'osm:node/2']);
  expect(stationMark(priced(5, 4999, 'CA'), 'regular').price).toBe('499.9¢');
});

test('an official price is on the map like any other', () => {
  const { prices: _, ...rest } = priced(1, null, 'CA');
  const official = { source: "Régie de l'énergie", date: '2026-12-23', observedAt: 1796850000, freshness: 'aging' as const, prices: [{ fuel: 'regular' as const, mills: 1419 }] };
  expect(stationMark({ ...rest, prices: [], official }, 'regular')).toMatchObject({ price: '141.9¢', state: 'aging', order: 1419 });
  expect(stationMark({ ...rest, prices: [], official }, 'diesel')).toMatchObject({ price: '- - -', state: 'none' });
});
