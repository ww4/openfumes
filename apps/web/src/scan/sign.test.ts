import type { Reading, TextPiece } from './ocr.js';
import { agree, asDigits, besideEachOther, colorOf, pricesIn, understandSign, unnamedPair } from './sign.js';
import { wordsOn } from './understand.js';

const box = (x: number, y: number, width = 100, height = 40) => ({ x, y, width, height, angle: 0 });
const piece = (text: string, x: number, y: number, width = text.length * 14): TextPiece =>
  ({ ...box(x, y, width, 24), text, score: 1, along: [...text].map((_, i) => (i + 0.5) / text.length) });
const amount = (cents: number, x: number, y: number) => ({ box: box(x, y), mills: cents * 10 + 9, sure: true });
const read = (pieces: TextPiece[], ...amounts: ReturnType<typeof amount>[]) =>
  Object.fromEntries(understandSign(pieces, amounts).map((p) => [p.fuel + (p.payment === 'cash' ? ' cash' : ''), (p.mills - 9) / 10]));

test.each([
  ['3.099', [3099]], ['3.09%', [3099]], ['309', [3099]], ['3098', [3099]], ['484福', [4849]], ["281'", [2819]],
  ['4.7995.1995.599', [4799, 5199, 5599]], ['4.598 4.748', [4599, 4749]], ['5.295.4995.6495.89', [5299, 5499, 5649, 5899]],
  ['486-9912', []], ['15425', []], ['66', []], ['0.99', []],
])('%s has the prices %j', (text, mills) => {
  expect(pricesIn(text).map((p) => p.mills)).toEqual(mills);
});

describe('readings of one price', () => {
  const readings = (...texts: string[]): Reading[] => texts.map((text) => ({ text, score: 1, along: [...text].map((_, i) => (i + 0.5) / text.length) }));
  test('are sure when nearly all agree', () => {
    expect(agree(box(0, 0), readings('3.099', '3.09', '3.098', '309', '3.099', '3.09%', '8.099'))).toMatchObject([{ mills: 3099, sure: true }]);
  });
  test('are not sure when some differ', () => {
    expect(agree(box(0, 0), readings('3.099', '3.099', '3.099', '3.099', '8.099', '8.099', '8.099'))).toMatchObject([{ mills: 3099, sure: false }]);
  });
  test('are left out when they do not agree', () => {
    expect(agree(box(0, 0), readings('3.099', '8.099', '3.899', '3.099', '8.899', '3.699', '3.599'))).toEqual([]);
  });
  test('give each price its own place when there are several', () => {
    const found = agree(box(100, 0, 200), readings('4.598 4.748', '4.598 4.748', '4.598 4.748'));
    expect(found.map((a) => a.mills)).toEqual([4599, 4749]);
    expect(found[0]!.box.x).toBeLessThan(100);
    expect(found[1]!.box.x).toBeGreaterThan(100);
  });
});

test('names beside the prices', () => {
  expect(read([piece('Regular', 0, 0), piece('Plus', 0, 60), piece('V-Power', 0, 120), piece('Diesel', 0, 180)], amount(314, 150, 0), amount(359, 150, 60), amount(394, 150, 120), amount(378, 150, 180)))
    .toEqual({ regular: 314, midgrade: 359, premium: 394, diesel: 378 });
});

test('names above the prices', () => {
  expect(read([piece('REGULAR', 0, 0), piece('DIESEL', 0, 100)], amount(499, 0, 45), amount(689, 0, 145))).toEqual({ regular: 499, diesel: 689 });
});

test('a name on two lines', () => {
  expect(read([piece('Unleaded', 0, 0), piece('Unleaded', 0, 90), piece('plus', -20, 112)], amount(529, 150, 5), amount(549, 150, 100))).toEqual({ regular: 529, midgrade: 549 });
});

test('cash and credit in columns, also when the heading is wide', () => {
  expect(read([piece('Cash', 0, 0), piece('Self Serve Credit', 60, 0, 190), piece('Regular', 60, 40)], amount(459, 0, 85), amount(474, 115, 85))).toEqual({ 'regular cash': 459, regular: 474 });
});

test('a price whose own name was not read is not given the one of the price above it', () => {
  expect(read([piece('Regular', 0, 0)], amount(459, 0, 45), amount(599, 0, 100))).toEqual({ regular: 459 });
});

test('a single price without a name is regular, but not sure', () => {
  expect(understandSign([piece('Food Mart', 0, 0)], [amount(309, 0, 50)])).toEqual([{ fuel: 'regular', mills: 3099, payment: 'credit', sure: false }]);
  expect(understandSign([], [amount(309, 0, 50), amount(359, 0, 100)])).toEqual([]);
});

test('when better gasoline seems to cost less, none of it is sure', () => {
  const found = understandSign([piece('Regular', 0, 0), piece('Plus', 0, 60)], [amount(399, 150, 0), amount(339, 150, 60)]);
  expect(found.map((p) => p.sure)).toEqual([false, false]);
});

test('no plate or phone number is among the words', () => {
  expect(wordsOn(['Marathon', 'ABC 1234', '(502) 555-0100', 'Food Mart', '3.099'].map((t) => piece(t, 0, 0)))).toEqual(['Marathon', 'Food Mart']);
});

test('a price far above the others on a sign gets the likeliest digit that brings it near them, as a dim 4 reads as a 9', () => {
  const name = (text: string, y: number): TextPiece => ({ text, x: 100, y, width: 120, height: 30, angle: 0, score: 1, along: [] });
  const amount = (mills: number, y: number) => ({ box: { x: 100, y, width: 120, height: 60, angle: 0 }, mills, sure: true });
  expect(understandSign([name('REGULAR', 100), name('DIESEL', 250)], [amount(3099, 160), amount(9799, 310)])).toMatchObject([
    { fuel: 'regular', mills: 3099 }, { fuel: 'diesel', mills: 4799, sure: false },
  ]);
  expect(understandSign([name('REGULAR', 100), name('DIESEL', 250)], [amount(3099, 160), amount(4799, 310)]).map((p) => p.fuel)).toEqual(['regular', 'diesel']);
});

test('a lone digit just before three is read with them', () => {
  const p = (text: string, x: number, width: number, height: number): TextPiece => ({ text, x, y: 100, width, height, angle: 0, score: 1, along: [] });
  expect(besideEachOther([p('L', 40, 40, 50), p('799', 120, 100, 70)]).map(([a, b]) => a.text + b.text)).toEqual(['L799']);
  expect(besideEachOther([p('L', 40, 40, 50), p('799', 400, 100, 70)])).toEqual([]);
});

test('LED digits read as letters count as digits, when nothing else is there', () => {
  // A foggy night: the diesel price 5.84 9/10 was read as S848.
  expect(asDigits('S848')).toBe('5848');
  expect(pricesIn('S848').map((p) => p.mills)).toEqual([5849]);
  // From a moving car, 3.09 9/10 came out as E090
  expect(asDigits('E090')).toBe('3090');
  expect(asDigits('SHELL')).toBe('SHELL');
  expect(asDigits('B')).toBe('B');
});

test('two prices with names too small to read are regular above diesel, to check, only when the lower costs much more', () => {
  const amount = (mills: number, y: number) => ({ box: { x: 1100, y, width: 580, height: 290, angle: 0 }, mills, sure: true });
  expect(unnamedPair([amount(5849, 1530), amount(3429, 1215)])).toEqual([
    { fuel: 'regular', mills: 3429, payment: 'credit', sure: false }, { fuel: 'diesel', mills: 5849, payment: 'credit', sure: false },
  ]);
  // Premium is not far enough above regular to be taken for diesel
  expect(unnamedPair([amount(3429, 1215), amount(4199, 1530)])).toEqual([]);
  expect(unnamedPair([amount(3429, 1215)])).toEqual([]);
});

test('red is gasoline and green is diesel, where a sign lights its prices in both', () => {
  const amount = (mills: number, y: number, color: 'red' | 'green' | 'other') => ({ box: { x: 100, y, width: 200, height: 80, angle: 0 }, mills, sure: true, color });
  // Diesel on top, and only a little dearer: the colors settle what the prices cannot
  expect(unnamedPair([amount(3599, 100, 'green'), amount(3299, 220, 'red')]).map((p) => [p.fuel, p.mills])).toEqual([['regular', 3299], ['diesel', 3599]]);
  // One color: diesel only when much dearer
  expect(unnamedPair([amount(3299, 100, 'red'), amount(3599, 220, 'red')])).toEqual([]);
  expect(unnamedPair([amount(3299, 100, 'other'), amount(4799, 220, 'other')]).map((p) => p.fuel)).toEqual(['regular', 'diesel']);
});

test('the color of lit digits: red, teal-looking green, and neither for white or the blue around them', () => {
  const photo = (r: number, g: number, b: number) => ({ width: 40, height: 20, data: new Uint8Array(40 * 20 * 4).map((_, i) => [r, g, b, 255][i % 4]!) });
  const box = { x: 20, y: 10, width: 40, height: 20, angle: 0 };
  expect(colorOf(photo(240, 20, 40), box)).toBe('red');
  expect(colorOf(photo(0, 200, 120), box)).toBe('green');
  expect(colorOf(photo(240, 240, 240), box)).toBe('other');
  expect(colorOf(photo(40, 80, 240), box)).toBe('other');
  expect(colorOf(photo(240, 160, 0), box)).toBe('other'); // amber
});
