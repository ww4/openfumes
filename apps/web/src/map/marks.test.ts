import type { RouteStation } from '@openfumes/scorer/views';
import { stationMark } from './marks.js';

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
