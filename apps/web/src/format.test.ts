import { formatAge, formatClearance, formatDistance, formatDuration, formatMiles, formatPrice, formatSats } from './format.js';

const MIN = 60, HR = 3600, NOW = 1796850000;
test.each([
  [4 * MIN + 59, 'just now'],
  [-30, 'just now'],
  [5 * MIN, '5 min ago'],
  [59 * MIN, '59 min ago'],
  [60 * MIN, '1 hr ago'],
  [47 * HR, '47 hr ago'],
  [48 * HR, '2 days ago'],
])('%i seconds is %j', (age, text) => expect(formatAge(NOW - age, NOW)).toBe(text));

test('US pump prices end in nine tenths, whatever was reported', () => {
  expect(formatPrice(2899, 'US')).toBe('$2.899');
  expect(formatPrice(3210, 'US')).toBe('$3.219');
  expect(formatPrice(3000, 'US')).toBe('$3.009');
});

test('sats', () => {
  expect(formatSats(1500)).toBe('1,500 sats');
  expect(formatSats(1)).toBe('1 sat');
});

test('distances and times', () => {
  expect(formatMiles(8530)).toBe('5.3 mi');
  expect(formatMiles(85902)).toBe('53 mi');
  expect(formatDuration(3989)).toBe('1 hr 6 min');
});

test('in Canada prices are in cents, distances in kilometres and heights in metres', () => {
  expect([formatPrice(1599, 'CA'), formatPrice(1600, 'CA'), formatPrice(899, 'CA')]).toEqual(['159.9', '160.0', '89.9']);
  expect([formatDistance(8530, 'CA'), formatDistance(85902, 'CA'), formatDistance(8530, 'US')]).toEqual(['8.5 km', '86 km', '5.3 mi']);
  expect([formatClearance(174, 'US'), formatClearance(174, 'CA')]).toEqual(['14′ 6″', '4.4 m']);
});
