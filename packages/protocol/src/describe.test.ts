import { describePrice, fuelWord, pumpPrice } from './index.js';

test.each([[3219, '$3.21⁹'], [3210, '$3.21⁹'], [3009, '$3.00⁹'], [2999, '$2.99⁹'], [9989, '$9.98⁹']])('%i mills is %s', (mills, text) => {
  expect(pumpPrice(mills, 'US')).toBe(text);
});

test('names the fuel, and says when a price is for cash', () => {
  expect(describePrice({ fuel: 'regular', mills: 3219, payment: 'credit' }, 'US')).toBe('Regular $3.21⁹');
  expect(describePrice({ fuel: 'diesel', mills: 5099, payment: 'cash' }, 'US')).toBe('Diesel $5.09⁹ cash');
});

test.each([['premium', 'premium'], ['def', 'DEF'], ['e85', 'E85'], ['unl88', 'UNL88']] as const)('inside a sentence %s is %s', (fuel, word) => {
  expect(fuelWord(fuel)).toBe(word);
});
