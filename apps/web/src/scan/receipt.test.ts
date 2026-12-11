import { readReceipt, sameStreet, whenPrinted } from './receipt.js';
import { upClose } from './understand.js';
import { whenSeen } from './when.js';

const receipt = [
  '1200 OAK STREET', 'PRAIRIE FUELS', 'SPRINGFIELD, IL', '62701', '12/08/2026 123456789', '07:41:30 AM', 'XXXXXXXXXXXX9876', 'MasterCard',
  'INVOICE 5555', 'AUTH 04321Z', 'REF 5555', 'PUMP# 1', 'REGULAR 12.500G', 'PRICE/GAL $3.099', 'FUEL TOTAL $ 38.74', 'TOTAL = $ 38.74', 'CREDIT $ 38.74', 'AID: A0000000041010', 'TC 0123456789ABCDEF',
];
const swap = (from: string, to: string) => receipt.map((l) => l.replace(from, to));

test('only what is needed leaves a receipt', () => {
  const found = JSON.stringify(readReceipt(receipt));
  for (const secret of ['9876', '5555', '04321', '123456789', '0123456789ABCDEF', 'A0000', '12.500', '12500', '38.74', '3874', 'MasterCard']) expect(found).not.toContain(secret);
});

test('a zero with a dot in it that was read as an 8 is put right by the total', () => {
  expect(readReceipt(swap('$3.099', '$3.899'))).toMatchObject({ mills: 3099, adds: true });
});

test('a price that does not add up is marked', () => {
  expect(readReceipt(swap('$3.099', '$3.199'))).toMatchObject({ mills: 3199, adds: false });
});

test.each<[string, string[], object]>([
  ['another layout', ['SHELL', '500 MAIN ST', 'SPRINGFIELD IL 62701', '12/09/26 17:45', 'Pump Gallons Price', '04 10.000 $ 3.459', 'PRODUCT: DIESEL', 'Fuel Sale $ 34.59', 'VISA'], { fuel: 'diesel', mills: 3459, adds: true, name: 'Shell', street: '500 MAIN ST', payment: 'credit' }],
  ['the price on the line below', ['WELCOME TO', 'MARATHON', '12-09-2026 5:45 PM', 'UNLEADED PLUS', 'GALLONS', '10.000', 'PRICE/GAL', '3.459', 'TOTAL 34.59', 'CASH'], { fuel: 'midgrade', mills: 3459, adds: true, name: 'Marathon', payment: 'cash' }],
  ['a discount', [...receipt, 'REWARDS SAVED $0.10/GAL'], { discount: true }],
  ['DEF', swap('REGULAR', 'DEF BULK'), { fuel: 'def', mills: 3099 }],
  ['diesel and DEF together', [...swap('REGULAR', 'DIESEL'), 'DEF 5.000G', 'PRICE/GAL $4.299'], { fuel: null }],
  ['ethanol-free', swap('REGULAR', 'REC 90'), { fuel: 'ethanol_free' }],
  ['kerosene', swap('REGULAR', 'KEROSENE'), { fuel: 'kerosene' }],
  ['off-road diesel', swap('REGULAR', 'OFF ROAD DIESEL'), { fuel: 'taxfree_diesel' }],
  ['a propane tank exchange, which is not per gallon', swap('REGULAR', 'PROPANE EXCHANGE'), { fuel: null }],
  ['a fuel that is not tracked', swap('REGULAR', 'RACING'), { fuel: null }],
  ['diesel and off-road diesel together', [...swap('REGULAR', 'DIESEL'), 'DYED DIESEL 5.000G', 'PRICE/GAL $3.299'], { fuel: null }],
])('reads %s', (_name, lines, expected) => {
  expect(readReceipt(lines)).toMatchObject(expected);
});

test('a receipt for other things is not one for fuel', () => {
  expect(readReceipt(['CORNER MART', '12/08/2026 07:41 AM', 'COFFEE 1.99', 'TOTAL 1.99'])).toBeNull();
});

const at = (h: number, m: number) => Date.UTC(2026, 11, 10, h, m) / 1000;

test.each([
  ['a receipt from a while ago', at(8, 0), at(8, 0)],
  ['a clock a few minutes ahead', at(9, 25), at(9, 20)],
  ['a clock still on summer time', at(10, 13), at(9, 13)],
  ['a clock that cannot be right', at(15, 0), null],
])('%s', (_name, printed, expected) => {
  expect(whenPrinted(printed, at(9, 20), 0)).toBe(expected);
  // In New York, five hours behind
  expect(whenPrinted(printed, at(9, 20) + 5 * 3600, 300)).toBe(expected && expected + 5 * 3600);
});

describe('how old a photo may be', () => {
  const now = at(9, 20);
  const pump = (takenAt: number | null) => whenSeen({ kind: 'pump', prices: [], takenAt }, now);
  test('it counts from when it was taken', () => {
    expect(pump(now - 7200)).toEqual({ at: now - 7200 });
    expect(pump(null)).toEqual({ at: now });
    expect(pump(now + 999)).toEqual({ at: now });
  });
  test('after a day it is no use', () => {
    expect(pump(now - 86_400)).toEqual({ problem: expect.stringContaining('more than a day old') });
  });
  test('a receipt without a readable date is no use', () => {
    const scanned = upClose(swap('12/08/2026', '12/0').map((text, i) => ({ text, x: 100, y: i * 50, width: 300, height: 30, angle: 0, score: 1, along: [] })), null);
    expect(scanned).toMatchObject({ kind: 'receipt', receipt: { printed: null } });
    if (scanned?.kind === 'receipt') expect(whenSeen(scanned, now)).toEqual({ problem: expect.stringContaining('could not be read') });
  });
});

test.each([
  ['1200 OAK STREET', 'Oak Street, Springfield', true],
  ['1200 OAK STREET', '12 Cherry Lane, Springfield', false],
  ['500 N MAIN ST', 'North Main Street, Springfield', true],
  ['500 HWY', 'Main Street, Springfield', null],
])('%s and %s: same street is %s', (street, address, expected) => {
  expect(sameStreet(street, address)).toBe(expected);
});
