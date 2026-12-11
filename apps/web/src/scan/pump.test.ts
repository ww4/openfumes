import type { TextPiece } from './ocr.js';
import { boxesIn, decode } from './ocr.js';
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
