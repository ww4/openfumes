import { PARTS, STATE_REGION } from './regions.js';

test('covers the 50 states and DC', () => {
  expect(Object.keys(STATE_REGION)).toHaveLength(51);
});

test.each([
  ['KY', 'PADD2'],
  ['MA', 'PADD1A'],
  ['NY', 'PADD1B'],
  ['DC', 'PADD1B'],
  ['FL', 'PADD1C'],
  ['TX', 'PADD3'],
  ['CO', 'PADD4'],
  ['CA', 'PADD5'],
])('%s is in %s', (state, region) => {
  expect(STATE_REGION[state]).toBe(region);
});

test('no Canadian province has the region of an American price', () => {
  expect(Object.keys(PARTS.CA)).toHaveLength(13);
  expect(Object.values(PARTS.CA).every((region) => /^CA-[A-Z]{2}$/.test(region))).toBe(true);
  expect(PARTS.US['US-CA']).toBe('PADD5');
});
