import { likelyInstead, lookalikes } from './lookalike.js';

test('a dark segment turns a 9 into a 4 before anything else', () => {
  expect(lookalikes(9799)[0]).toBe(4799);
  expect(likelyInstead(9799, (m) => m < 1.8 * 3099)).toBe(4799);
});

test('the raised 9 of a sign is not changed', () => {
  expect(lookalikes(3099, 3).every((m) => m % 10 === 9)).toBe(true);
});

test('nothing fits, nothing is offered', () => {
  expect(likelyInstead(3099, () => false)).toBeNull();
});

test('a look-alike is still a price', () => {
  // 8.489 with its 8 read differently is not 0.489
  expect(lookalikes(8489, 3).every((m) => m >= 1000)).toBe(true);
});
