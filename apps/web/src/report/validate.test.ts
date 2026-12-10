import { formatPriceInput, validatePriceInput } from './validate.js';

const HIGH = 'That looks too high. Check the price.';
const LOW = 'That looks too low. Check the price.';
const FORMAT = 'Enter a price like 2.89.';

test.each([
  ['2', '2'],
  ['28', '2.8'],
  ['289', '2.89'],
  ['2.8', '2.8'],
  ['2.', '2'],
  ['2.89', '2.89'],
  ['2899', '2.89'], // the tenths are not typed, and typing them does no harm
  ['$2.899', '2.89'],
  ['abc', ''],
  ['', ''],
])('typing %j shows %j', (typed, shown) => expect(formatPriceInput(typed)).toBe(shown));

test.each([
  ['2.89', { ok: true, mills: 2899 }],
  ['3.00', { ok: true, mills: 3009 }],
  ['9.99', { ok: false, message: HIGH }],
  ['0.29', { ok: false, message: LOW }],
  ['2.8', { ok: false, message: FORMAT }],
  ['', { ok: false, message: FORMAT }],
])('%j', (text, expected) => expect(validatePriceInput(text, 3000)).toEqual(expected));

test('without a reference price, the fixed limits apply', () => {
  expect(validatePriceInput('9.98', null)).toEqual({ ok: true, mills: 9989 });
  expect(validatePriceInput('0.99', null)).toEqual({ ok: false, message: LOW });
});
