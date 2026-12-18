import { parseMills, type Fuel } from '@openfumes/protocol';
import { ABS_MAX_MILLS, ABS_MIN_MILLS } from '@openfumes/scoring';
import { plain } from './layout.js';
import { fuelIn, OTHER } from './fuels.js';
import { readBox, readText, type Box, type Pixels, type Reader, type Reading, type TextPiece } from './ocr.js';
import { LOOKS } from './sign.js';

export interface PumpPrice {
  fuel: Fuel;
  mills: number;
  /** False when the display was hard to read */
  sure: boolean;
}

const SURE = 0.8;
/** How far a name may be from its price, in heights of the larger of the two */
const NEAR = 6;
/** How much taller than its price a name may be, in times */
const LARGEST = 3;
export const OCTANES: Record<string, Fuel | typeof OTHER> = { 87: 'regular', 88: 'unl88', 89: 'midgrade', 90: OTHER, 91: 'premium', 92: 'premium', 93: 'premium', 94: 'premium' };
/** In the mountain states regular is 85 or 86 octane, and 87 is the middle one */
const HIGH_OCTANES: typeof OCTANES = { ...OCTANES, 85: 'regular', 86: 'regular', 87: 'midgrade', 88: 'midgrade' };

/**
 * The price of each fuel on a photo of a pump. Every price goes with the nearest name of a fuel above, below or beside
 * it. A fuel that seems to have two prices is left out, because only a person can tell which is the right one.
 */
export function readPump(pieces: readonly TextPiece[]): PumpPrice[] {
  const texts = pieces.map((piece) => ({ piece, text: plain(piece.text) }));
  const octanes = texts.some(({ text }) => /^8[56]$/.test(text)) ? HIGH_OCTANES : OCTANES;
  const prices = texts.flatMap(({ piece, text }) => {
    const mills = priceIn(text);
    return mills === null ? [] : [{ piece, mills }];
  });
  const names = texts.flatMap(({ piece, text }) => {
    // The totals of a sale look like prices: 9.812 gallons, or $ 4.00. "Price per gallon" under a price is not one.
    const fuel = /^(THIS )?SALE\b|^GALLONS\b/i.test(text) ? OTHER : twoLines(piece, text, texts);
    return fuel ? [{ piece, fuel, weight: 1 }] : [];
  });
  // The words say more than the number on the button, which also stands further away.
  const numbers = texts.flatMap(({ piece, text }) => (octanes[text] ? [{ piece, fuel: octanes[text], weight: 3 }] : []));

  const found = new Map<Fuel, PumpPrice[]>();
  for (const { piece, mills } of prices) {
    let best: { fuel: Fuel | typeof OTHER; far: number } | null = null;
    for (const name of [...names, ...numbers]) {
      // A name goes with the display next to it. The totals of a sale at the top of a pump are far from every name.
      const apart = distance(piece, name.piece);
      if (apart > NEAR * Math.max(piece.height, name.piece.height)) continue;
      // A name many times the height of the price is painted on the pump, such as DIESEL across its front.
      if (name.piece.height > LARGEST * piece.height) continue;
      const far = apart * name.weight;
      if (far < (best?.far ?? Infinity)) best = { fuel: name.fuel, far };
    }
    if (!best || best.fuel === OTHER) continue;
    found.set(best.fuel, [...(found.get(best.fuel) ?? []), { fuel: best.fuel, mills, sure: piece.score >= SURE }]);
  }
  return [...found.values()].flatMap((options) => (options.every((o) => o.mills === options[0]!.mills) ? [options[0]!] : []));
}

/** The fuel a name says, with the line above it when that makes it another fuel: "Off Road" above "Diesel" */
function twoLines(piece: Box, text: string, texts: readonly { piece: Box; text: string }[]): Fuel | typeof OTHER | null {
  const alone = fuelIn(text);
  const above = lineAbove(piece, texts);
  if (!alone || !above || fuelIn(above) === alone) return alone;
  return fuelIn(`${above} ${text}`) ?? alone;
}

/** The words just above a piece, as when a name runs over two lines: "Off Road" above "Diesel". Empty when none. */
function lineAbove(piece: Box, texts: readonly { piece: Box; text: string }[]): string {
  const above = texts.find(({ piece: p, text }) => p !== piece && !/\d/.test(text) && Math.abs(p.x - piece.x) < Math.max(p.width, piece.width) / 2
    && p.height > 0.5 * piece.height && p.height < 2 * piece.height
    && piece.y - p.y > 0.3 * piece.height && piece.y - p.y - (p.height + piece.height) / 2 < 0.8 * piece.height);
  return above?.text ?? '';
}

/** A pump price is one digit of dollars and three of cents. Displays often lose their point, and the gaps between
 * the digits of a display can be read as spaces anywhere. */
export function priceIn(text: string): number | null {
  const match = /^\$?(\d)[.,:]?(\d\d)(\d)$/.exec(text.replace(/\s+/g, ''));
  const mills = match ? parseMills(`${match[1]}.${match[2]}${match[3]}`) : null;
  return mills !== null && mills >= ABS_MIN_MILLS && mills <= ABS_MAX_MILLS ? mills : null;
}

/** How far a name is from a price in the same column or the same row, or Infinity in neither. */
export function distance(price: Box, name: Box): number {
  // A photo taken at an angle has slanting rows and columns.
  const [dx, dy] = [name.x - price.x, name.y - price.y];
  const u = Math.abs(dx * Math.cos(price.angle) + dy * Math.sin(price.angle));
  const v = Math.abs(dy * Math.cos(price.angle) - dx * Math.sin(price.angle));
  const [besideBy, aboveBy] = [u - (price.width + name.width) / 2, v - (price.height + name.height) / 2];
  if (besideBy < 0) return Math.max(0, aboveBy);
  return aboveBy < -0.25 * price.height ? besideBy : Infinity;
}

/** Share of the readings of one display that must agree */
const ENOUGH = 0.5;
const MIN_READINGS = 3;
/** How far from the name or the button of a grade its display may be, in heights of that name or button */
const REACH_UP = 5;
const REACH_DOWN = 4;

/**
 * The prices on a photo of a pump, read in steps. Every display is read several ways and kept when the readings agree,
 * as one reading often loses or splits a digit. Then each grade whose name or button can be seen but that has no price
 * yet gets a closer look: the part of the photo above and below its name is enlarged and read again.
 */
export async function readPumpPhoto(photo: Pixels, first: readonly TextPiece[], reader: Reader): Promise<{ prices: PumpPrice[]; missing: number }> {
  let pieces = await settle(photo, first, reader);
  const tried = new Set<Fuel>();
  for (const grade of grades(pieces)) {
    // One closer look for each grade: a pump names diesel in several places.
    if (tried.has(grade.fuel) || readPump(pieces).some((p) => p.fuel === grade.fuel)) continue;
    tried.add(grade.fuel);
    const { piece } = grade;
    const width = Math.max(piece.width * 2, piece.height * 4);
    const [top, bottom] = [Math.max(0, piece.y - piece.height * REACH_UP), Math.min(photo.height, piece.y + piece.height * REACH_DOWN)];
    const [left, right] = [Math.max(0, piece.x - width / 2), Math.min(photo.width, piece.x + width / 2)];
    if (right - left < 8 || bottom - top < 8) continue;
    const closer = await readText(photo, reader, { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, angle: 0 });
    const found = await settle(photo, closer.filter((p) => digits(p.text) >= 3), reader);
    // What was read closer replaces what was read from afar in the same place.
    pieces = [...pieces.filter((p) => !found.some((f) => overlaps(f, p))), ...found];
  }
  // A price with no grade: its label may be too small to read from afar, such as "Off Road Diesel" above its display.
  for (const piece of pieces.filter((p) => priceIn(plain(p.text)) !== null)) {
    if (readPump(pieces).some((p) => p.mills === priceIn(plain(piece.text)))) continue;
    const [top, bottom] = [Math.max(0, piece.y - piece.height * REACH_UP), Math.min(photo.height, piece.y + piece.height * REACH_UP)];
    const [left, right] = [Math.max(0, piece.x - piece.width * 1.5), Math.min(photo.width, piece.x + piece.width * 1.5)];
    if (right - left < 8 || bottom - top < 8) continue;
    const closer = await readText(photo, reader, { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, angle: 0 });
    const names = closer.filter((p) => fuelIn(plain(p.text)) !== null && !pieces.some((q) => overlaps(p, q) && fuelIn(plain(q.text)) === fuelIn(plain(p.text))));
    pieces = [...pieces, ...names];
  }
  const prices = readPump(pieces);
  // Grades that can be seen on the pump, but whose price could not be read
  const missing = new Set(grades(pieces).map((g) => g.fuel).filter((fuel) => !prices.some((p) => p.fuel === fuel))).size;
  return { prices, missing };
}

/** The grades that a pump names, on words or buttons, each with where its name is. */
function grades(pieces: readonly TextPiece[]): { fuel: Fuel; piece: TextPiece }[] {
  const octanes = pieces.some((p) => /^8[56]$/.test(plain(p.text))) ? HIGH_OCTANES : OCTANES;
  return pieces.flatMap((piece) => {
    const text = plain(piece.text);
    const fuel = /^(THIS )?SALE\b|^GALLONS\b/i.test(text) ? null : (fuelIn(text) ?? octanes[text] ?? null);
    return fuel && fuel !== OTHER ? [{ fuel, piece }] : [];
  });
}

/** Read again every piece that may be a price, and give it the price that most readings agree on. */
async function settle(photo: Pixels, pieces: readonly TextPiece[], reader: Reader): Promise<TextPiece[]> {
  const out: TextPiece[] = [];
  for (const piece of pieces) {
    const count = digits(piece.text);
    if (count < 3 || count > 5) {
      out.push(piece);
      continue;
    }
    const readings: Reading[] = [];
    for (const [grow, softness] of LOOKS) {
      const extra = piece.height * (grow - 1);
      readings.push(await readBox(photo, { ...piece, width: piece.width + extra, height: piece.height + extra }, reader, softness));
      // The first readings all giving one price settle it: more would only agree.
      if (readings.length >= MIN_READINGS && allSay(readings)) break;
    }
    const agreed = vote(readings);
    if (agreed) out.push({ ...piece, text: (agreed.mills / 1000).toFixed(3), score: agreed.share });
    else out.push(piece);
  }
  return out;
}

/** Whether every reading gives the same price */
function allSay(readings: readonly Reading[]): boolean {
  const first = priceIn(plain(readings[0]!.text));
  return first !== null && readings.every((r) => priceIn(plain(r.text)) === first);
}

/** The price most readings give, with the share that give it, or null when too few agree. */
export function vote(readings: readonly Reading[]): { mills: number; share: number } | null {
  const tally = new Map<number, number>();
  for (const { text } of readings) {
    const mills = priceIn(plain(text));
    if (mills !== null) tally.set(mills, (tally.get(mills) ?? 0) + 1);
  }
  const [mills, count] = [...tally].sort((a, b) => b[1] - a[1])[0] ?? [0, 0];
  const share = count / readings.length;
  return count >= MIN_READINGS && share >= ENOUGH ? { mills, share } : null;
}

function digits(text: string): number {
  return (text.match(/\d/g) ?? []).length;
}

function overlaps(a: Box, b: Box): boolean {
  return Math.abs(a.x - b.x) < (a.width + b.width) / 2 && Math.abs(a.y - b.y) < (a.height + b.height) / 2;
}
