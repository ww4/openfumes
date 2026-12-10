import { formatMills, parseMills } from './money.js';

test.each([
  ['2.899', 2899],
  ['2.9', 2900],
  ['3', 3000],
  ['0.05', 50],
  ['2.8999', null], // more than three decimals
  ['-1.00', null],
  ['+1.00', null],
  ['abc', null],
  ['', null],
  ['2.', null],
  ['.5', null],
  ['1e3', null],
  [' 2.899', null],
  ['2.899\n', null],
  ['99999999999999999999', null],
])('parseMills(%j) is %j', (text, mills) => {
  expect(parseMills(text)).toBe(mills);
});

test.each([
  [2899, '2.899'],
  [3000, '3.000'],
  [50, '0.050'],
  [12345, '12.345'],
])('formatMills(%j) is %j', (mills, text) => {
  expect(formatMills(mills)).toBe(text);
  expect(parseMills(text)).toBe(mills);
});
