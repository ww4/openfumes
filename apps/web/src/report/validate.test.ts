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
])('typing %j shows %j', (typed, shown) => expect(formatPriceInput(typed, 'US')).toBe(shown));

test.each([
  ['2.89', { ok: true, mills: 2899 }],
  ['3.00', { ok: true, mills: 3009 }],
  ['9.99', { ok: false, message: HIGH }],
  ['0.29', { ok: false, message: LOW }],
  ['2.8', { ok: false, message: FORMAT }],
  ['', { ok: false, message: FORMAT }],
])('%j', (text, expected) => expect(validatePriceInput(text, 3000, 'US')).toEqual(expected));

test('without a reference price, the fixed limits apply', () => {
  expect(validatePriceInput('9.98', null, 'US')).toEqual({ ok: true, mills: 9989 });
  expect(validatePriceInput('0.99', null, 'US')).toEqual({ ok: false, message: LOW });
});

test.each([
  ['1', '1'], ['15', '15'], ['159', '159'], ['1599', '159.9'], ['159.9', '159.9'], ['15999', '159.9'], ['1.599', '159.9'],
  ['899', '89.9'], ['0.899', '89.9'], ['2', '2'], ['2059', '205.9'], ['', ''],
  ['350', '350'], ['3509', '350.9'], ['4999', '499.9'], ['5', '5'], ['500', '50.0'], ['5000', '500.0'], ['8999', '899.9'],
])('in Canada typing %j shows %j', (typed, shown) => expect(formatPriceInput(typed, 'CA')).toBe(shown));

const DIGITS = 'Enter every digit on the sign, like 159.9.';
test.each([
  ['159.9', { ok: true, mills: 1599 }],
  ['160.0', { ok: true, mills: 1600 }],
  ['89.9', { ok: true, mills: 899 }],
  ['159', { ok: false, message: DIGITS }],
  ['', { ok: false, message: DIGITS }],
  ['350.1', { ok: true, mills: 3501 }],
  ['499.9', { ok: true, mills: 4999 }],
  ['500.0', { ok: true, mills: 5000 }],
  ['500.1', { ok: false, message: HIGH }],
  ['49.9', { ok: false, message: LOW }],
])('in Canada %j', (text, expected) => expect(validatePriceInput(text, null, 'CA')).toEqual(expected));
