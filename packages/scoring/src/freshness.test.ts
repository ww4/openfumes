import { freshness } from './index.js';

const N = 1796850000;

test.each([
  [-60, 'fresh'],
  [0, 'fresh'],
  [86_399, 'fresh'],
  [86_400, 'aging'],
  [259_199, 'aging'],
  [259_200, 'stale'],
  [1_209_599, 'stale'],
  [1_209_600, 'expired'],
])('a price %i seconds old is %s', (age, label) => {
  expect(freshness(N - age, N)).toBe(label);
});
