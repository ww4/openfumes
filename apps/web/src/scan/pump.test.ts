import type { TextPiece } from './ocr.js';
import { boxesIn, decode, turnedLikeTheRest } from './ocr.js';
import { photoNote } from './photoNote.js';
import { readPump } from './pump.js';

const piece = (text: string, x: number, y: number, score = 1): TextPiece => ({ text, x, y, width: text.length * 12, height: 24, angle: 0, score, along: [] });
const read = (...pieces: TextPiece[]) => Object.fromEntries(readPump(pieces).map((p) => [p.fuel, p.mills]));

test('names beside the prices work as well as names above them', () => {
  expect(read(piece('REGULAR', 100, 100), piece('3.099', 250, 100), piece('DIESEL', 100, 200), piece('3.959', 250, 200))).toEqual({ regular: 3099, diesel: 3959 });
});

test('the numbers on the buttons are enough, and 87 is the middle one where regular is 85', () => {
  expect(read(piece('3.099', 100, 100), piece('87', 100, 200), piece('3.499', 300, 100), piece('89', 300, 200))).toEqual({ regular: 3099, midgrade: 3499 });
  expect(read(piece('3.099', 100, 100), piece('85', 100, 200), piece('3.499', 300, 100), piece('87', 300, 200))).toEqual({ regular: 3099, midgrade: 3499 });
});

test('a lost decimal point is put back', () => {
  expect(read(piece('UNLEADED', 100, 100), piece('3099', 100, 150))).toEqual({ regular: 3099 });
});

test('cash and credit prices for one fuel are left to the driver', () => {
  expect(read(piece('REGULAR', 100, 100), piece('3.099', 100, 150), piece('3.199', 100, 200))).toEqual({});
});

test('the gallons and the total of a sale are not prices', () => {
  expect(read(piece('GALLONS', 100, 100), piece('9.812', 100, 150), piece('THIS SALE', 300, 100), piece('$4.00', 300, 150), piece('REGULAR', 500, 100), piece('3.099', 500, 150))).toEqual({ regular: 3099 });
});

test('the totals of a sale at the top of the pump are far from the name of the fuel', () => {
  // A diesel pump seen through a windscreen: the sale shows 39.01 and 8.129 gallons, and no word "gallons" could be read.
  const big = (text: string, x: number, y: number): TextPiece => ({ ...piece(text, x, y), height: 87 });
  expect(read(big('39.0', 1924, 661), big('8.129', 1931, 743), piece('4.799', 1866, 1779), piece('DIESED', 1872, 1830))).toEqual({ diesel: 4799 });
});

test('"price per gallon" printed under a price does not take it away from its grade', () => {
  expect(read(piece('PREMIUM', 2799, 997), piece('5.099', 2751, 1080), piece('GALLON', 2695, 1110))).toEqual({ premium: 5099 });
});

test('a display can be read with a gap in it', () => {
  expect(read(piece('UNLEADED', 100, 100), piece('3.8 99', 100, 150))).toEqual({ regular: 3899 });
});

test('"Off Road" above "Diesel" is one name, and DIESEL painted across the pump is no price\'s name', () => {
  // A two-grade diesel pump, as the reader saw it: each label above its display, and a big DIESEL lower down.
  const at = (text: string, x: number, y: number, width: number, height: number): TextPiece => ({ text, x, y, width, height, angle: 0, score: 1, along: [] });
  expect(read(
    at('Diesel', 1207, 1206, 70, 39), at('Off Road', 1425, 1179, 80, 37), at('Diesel', 1424, 1195, 50, 21),
    at('4.799', 1210, 1296, 66, 35), at('4.699', 1421, 1297, 69, 36),
    at('DIESEL', 1208, 1418, 62, 32), at('DIESEL', 1262, 1910, 713, 136),
  )).toEqual({ diesel: 4799, taxfree_diesel: 4699 });
});

test('a hard display is marked', () => {
  expect(readPump([piece('DIESEL', 100, 100), piece('3.959', 100, 150, 0.5)])).toEqual([{ fuel: 'diesel', mills: 3959, sure: false }]);
});

test('finds each patch of text, grown to its edges', () => {
  const map = new Float32Array(100 * 40);
  for (let y = 10; y < 18; y++) for (let x = 20; x < 60; x++) map[y * 100 + x] = 0.9;
  const [box, ...rest] = boxesIn(map, 100, 40);
  expect(rest).toEqual([]);
  expect(box).toMatchObject({ x: 40, y: 14, angle: 0 });
  expect(box!.width).toBeGreaterThan(40);
});

test('repeats are one character unless something is between them', () => {
  const steps = [1, 1, 0, 1, 2].flatMap((best) => [0, 1, 2].map((c) => (c === best ? 0.9 : 0)));
  expect(decode(new Float32Array(steps), 5, 3, 'ab')).toEqual({ text: 'aab', score: expect.closeTo(0.9), along: [0.1, 0.7, 0.9].map((n) => expect.closeTo(n)) });
});

test('DEF is told from the diesel beside it', () => {
  expect(read(piece('DIESEL', 100, 100), piece('3.959', 100, 150), piece('DIESEL EXHAUST FLUID', 500, 100), piece('4.299', 500, 150))).toEqual({ diesel: 3959, def: 4299 });
});

test('a price in a photo taken at a slant is turned like the names around it, so no corner digit is cut off', () => {
  // A sign photographed about 20 degrees off level: the long name is turned, the price box came out upright.
  const name = { x: 921, y: 1117, width: 635, height: 91, angle: 0.35 };
  const price = { x: 848, y: 1332, width: 643, height: 476, angle: 0 };
  const [, turned] = turnedLikeTheRest([name, price]);
  expect(turned!.angle).toBeCloseTo(0.35);
  // The upright box is what the turned one fills
  const [cos, sin] = [Math.cos(0.35), Math.sin(0.35)];
  expect(turned!.width * cos + turned!.height * sin).toBeCloseTo(643);
  expect(turned!.width * sin + turned!.height * cos).toBeCloseTo(476);
  // A level photo is left alone
  expect(turnedLikeTheRest([{ ...name, angle: 0.02 }, price])[1]).toEqual(price);
});
