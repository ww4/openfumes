import { knownAddress, normalizeStreet, parseAddress, sameAddress } from './address.js';

const known = knownAddress('4140 Southeast Harrison Street, Milwaukie')!;
const matches = (typed: string, k = known) => { const t = parseAddress(typed); return t !== null && sameAddress(t, k); };

test.each([
  '4140 SE Harrison St, Milwaukie, OR 97222',
  '4140 Southeast Harrison Street',
  '4140 se harrison st.',
  '4140 S.E. Harrison St., Milwaukie OR',
  '4140 SE Harrison St Milwaukie OR 97222',
  '4140 SE Harrison St Milwaukie',
  '4140 SE Harrison St Suite 2, Milwaukie',
  '4140 SE Harrison St #2',
])('matches %s', (typed) => expect(matches(typed)).toBe(true));

test.each([
  ['a wrong house number', '4142 SE Harrison St, Milwaukie'],
  ['the next street over', '4140 SE Harrison Ave, Milwaukie'],
  ['another direction', '4140 NE Harrison St, Milwaukie'],
  ['a town that says otherwise', '4140 SE Harrison St, Portland, OR'],
  ['a town that says otherwise, without commas', '4140 SE Harrison St Portland OR'],
  ['no house number', 'SE Harrison St, Milwaukie'],
  ['a number alone', '4140'],
])('does not match %s', (_why, typed) => expect(matches(typed)).toBe(false));

test('numbered roads are one road however they are written', () => {
  const us = knownAddress('5500 US Highway 127, Frankfort')!;
  for (const typed of ['5500 US 127', '5500 US-127, Frankfort', '5500 U.S. Route 127', '5500 US Hwy 127 Frankfort KY 40601']) expect(matches(typed, us)).toBe(true);
  const state = knownAddress('100 State Route 9, Somewhere')!;
  for (const typed of ['100 SR 9', '100 State Rte 9', '100 Route 9']) expect(matches(typed, state)).toBe(true);
  expect(normalizeStreet('I-75')).toBe('interstate 75');
  expect(normalizeStreet('Charlie Smith Sr. Hwy')).toBe(normalizeStreet('Charlie Smith Senior Highway'));
});

test('reads the town after a comma, leaving out the state and ZIP code', () => {
  expect(parseAddress('12 Main St, Saint Louis, MO 63101')).toEqual({ number: '12', street: 'main street', town: 'st louis' });
  expect(parseAddress('12 Main St, KY 40601')).toEqual({ number: '12', street: 'main street', town: null });
  expect(parseAddress('Exit 9 Travel Plaza')).toBeNull();
});

test('a Canadian address matches with or without its province and postal code', () => {
  const station = knownAddress('100 King Street West, Toronto')!;
  for (const typed of ['100 King St W, Toronto ON M5X 1A9', '100 King St W, Toronto, Ontario M5X1A9', '100 King St W, M5X 1A9', '100 King St W, ON M5X 1A9', '100 King St W Toronto ON M5X 1A9', '100 King St W, Ontario']) {
    expect(matches(typed, station), typed).toBe(true);
  }
  expect(matches('100 King St W, Hamilton ON L8P 1A1', station)).toBe(false);
});
