import type { Fuel, Payment } from '@openfumes/protocol';
import { ABS_MAX_MILLS, ABS_MIN_MILLS } from '@openfumes/scoring';
import { fuelIn, OTHER } from './fuels.js';
import { likelyInstead } from './lookalike.js';
import { readBox, readText, whole, type Box, type Pixels, type Reader, type Reading, type TextPiece } from './ocr.js';

export interface SignPrice {
  fuel: Fuel;
  mills: number;
  payment: Payment;
  /** False when the readings did not all agree, or the sign does not name the fuel */
  sure: boolean;
}

/** One price on a sign, before it is known what it is for */
interface Amount {
  box: Box;
  mills: number;
  sure: boolean;
}

/** The ways each price is read: how much is cut off or added around it, and how much it is blurred. */
export const LOOKS: [grow: number, softness: number][] = [[1, 1], [1.12, 1], [0.92, 1], [1, 3], [1.12, 3], [1, 5], [1.06, 6]];
/** Share of the readings that must agree to show a price, and to call it sure */
const ENOUGH = 0.5;
const SURE = 0.8;
const MIN_READINGS = 3;
const SMALL = 480;

/**
 * Prices on a sign, with where they are in the text. The raised 9 after a price comes out as almost anything, so
 * whatever single character follows the cents is dropped. Several prices side by side can be read as one text.
 */
export function pricesIn(read: string): { mills: number; from: number; to: number }[] {
  const text = asDigits(read);
  const found: { mills: number; from: number; to: number }[] = [];
  const add = (digits: string, from: number, to: number) => {
    const mills = Number(digits) * 10 + 9;
    if (mills >= ABS_MIN_MILLS && mills <= ABS_MAX_MILLS) found.push({ mills, from, to });
  };
  for (const m of text.matchAll(/(\d) ?[.,·] ?(\d\d)(?:\d(?![.,·]))?/g)) add(m[1]! + m[2]!, m.index, m.index + m[0].length);
  // Many signs have no point. Then the price must be all there is, or any house number would do.
  const alone = /^\D?(\d{3})(?:[.,]?\d|[^\d.,·]{1,2})?$/u.exec(text.trim());
  if (found.length === 0 && alone) add(alone[1]!, 0, text.length);
  return found;
}

/** LED digits read as letters, such as S848 for 5.849, when nothing but digits and such letters is there */
export function asDigits(text: string): string {
  if (!/^[\dSOBIlDE.,·\s]+$/.test(text) || (text.match(/\d/g) ?? []).length < 2) return text;
  return text.replace(/[SOBIlDE]/g, (c) => ({ S: '5', O: '0', D: '0', B: '8', I: '1', l: '1', E: '3' })[c]!);
}

/** Read the prices on a photo of a station's sign. */
export async function readSign(photo: Pixels, first: readonly TextPiece[], reader: Reader): Promise<{ prices: SignPrice[]; pieces: readonly TextPiece[] }> {
  const part = around(photo, first);
  const looks: (() => Promise<readonly TextPiece[]>)[] = [
    ...(part ? [() => readText(photo, reader, part)] : []),
    async () => first,
    // From close by, the dots of an LED display are not seen as text until the photo is smaller.
    ...(part || first.some((p) => fuelIn(p.text)) ? [() => readText(photo, reader, part ?? whole(photo), SMALL)] : []),
  ];
  let names: readonly TextPiece[] = first;
  let most: { pieces: readonly TextPiece[]; amounts: Amount[] } = { pieces: first, amounts: [] };
  for (const look of looks) {
    const pieces = await look();
    if (pieces.some((p) => fuelIn(p.text))) names = pieces;
    const amounts = await amountsOn(photo, pieces, reader);
    const prices = understandSign(pieces.some((p) => fuelIn(p.text)) ? pieces : names, amounts);
    if (prices.length > 0) return { prices, pieces };
    if (amounts.length > most.amounts.length) most = { pieces, amounts };
  }
  // Prices were read but not what they are for: the names above them can be small. Look closer just above each.
  if (most.amounts.length < 2) return { prices: [], pieces: first };
  // Two prices lit red and green say which is gasoline and which is diesel, with no need to read their names.
  const colored = most.amounts.map((a) => ({ ...a, color: colorOf(photo, a.box) }));
  const byColor = new Set(colored.map((a) => a.color));
  if (colored.length === 2 && byColor.has('red') && byColor.has('green')) return { prices: unnamedPair(colored), pieces: first };
  const labels: TextPiece[] = [];
  for (const { box } of most.amounts) {
    const [left, right, top, bottom] = [box.x - box.width / 2, box.x + box.width / 2, box.y - box.height / 2, box.y + box.height / 2];
    // A name is above its price, often reaching into the top of the box around it, or before it in the same row.
    const places = [
      edges(photo, left - box.width * 1.2, right + box.width * 0.2, top - box.height * 0.6, top + box.height * 0.2),
      edges(photo, left - box.width * 1.5, left + box.width * 0.1, top, bottom),
    ];
    for (const place of places) if (place) labels.push(...(await readText(photo, reader, place)).filter((p) => fuelIn(p.text) !== null));
  }
  const pieces = [...most.pieces, ...labels];
  const prices = understandSign(pieces, most.amounts);
  if (prices.length > 0) return { prices, pieces };
  return { prices: unnamedPair(colored), pieces: first };
}

/** Diesel costs at least this many times regular, on a sign with two prices and no names or colors to tell them apart */
const DIESEL_OVER = 1.4;

export type Color = 'red' | 'green' | 'other';

/**
 * Two prices one above the other, with names too small to read: most such signs show regular, then diesel. In the US,
 * a sign that lights them in two colors shows gasoline in red and diesel in green, which settles it. In one color, they
 * are taken only when the lower costs much more, as diesel does. Always for the driver to check.
 */
export function unnamedPair(amounts: readonly (Amount & { color?: Color })[]): SignPrice[] {
  if (amounts.length !== 2) return [];
  const [top, below] = [...amounts].sort((a, b) => a.box.y - b.box.y) as [Amount & { color?: Color }, Amount & { color?: Color }];
  if (below.box.y - top.box.y < 0.5 * top.box.height) return [];
  const price = (fuel: Fuel, { mills }: Amount): SignPrice => ({ fuel, mills, payment: 'credit', sure: false });
  const colors = [top.color, below.color];
  if (colors.includes('red') && colors.includes('green')) {
    const [gas, diesel] = top.color === 'red' ? [top, below] : [below, top];
    return [price('regular', gas), price('diesel', diesel)];
  }
  if (below.mills < DIESEL_OVER * top.mills) return [];
  return [price('regular', top), price('diesel', below)];
}

/**
 * The color of the lit digits in a box: red, green, or neither, such as white, amber or a sign that cannot tell. Green
 * LEDs often come out teal in a photo, and the blue of a sign's face around them counts for neither.
 */
export function colorOf(photo: Pixels, box: Box): Color {
  let [red, green] = [0, 0];
  // The middle of the box only: its edges can reach into the row above or below, in another color.
  const [left, top] = [Math.max(0, Math.floor(box.x - box.width * 0.4)), Math.max(0, Math.floor(box.y - box.height * 0.3))];
  const [right, bottom] = [Math.min(photo.width, Math.ceil(box.x + box.width * 0.4)), Math.min(photo.height, Math.ceil(box.y + box.height * 0.3))];
  const step = Math.max(1, Math.floor(Math.min(right - left, bottom - top) / 60));
  for (let y = top; y < bottom; y += step) {
    for (let x = left; x < right; x += step) {
      const at = (y * photo.width + x) * 4;
      const [r, g, b] = [photo.data[at]!, photo.data[at + 1]!, photo.data[at + 2]!];
      const [high, low] = [Math.max(r, g, b), Math.min(r, g, b)];
      if (high < 100 || (high - low) / high < 0.35) continue; // dark, or near gray
      const hue = hueOf(r, g, b, high, low);
      if (hue >= 330 || hue <= 25) red++;
      else if (hue >= 90 && hue <= 175) green++;
    }
  }
  if (red + green < 15) return 'other';
  return red > 0.75 * (red + green) ? 'red' : green > 0.75 * (red + green) ? 'green' : 'other';
}

/** Hue in degrees, red at 0 */
function hueOf(r: number, g: number, b: number, high: number, low: number): number {
  const spread = high - low || 1;
  const hue = high === r ? ((g - b) / spread) % 6 : high === g ? (b - r) / spread + 2 : (r - g) / spread + 4;
  return (hue * 60 + 360) % 360;
}

/** The part of the photo between these edges, cut to the photo, or null when too little is left */
function edges(photo: Pixels, left: number, right: number, top: number, bottom: number): Box | null {
  const [l, r, t, b] = [Math.max(0, left), Math.min(photo.width, right), Math.max(0, top), Math.min(photo.height, bottom)];
  return r - l >= 8 && b - t >= 8 ? { x: (l + r) / 2, y: (t + b) / 2, width: r - l, height: b - t, angle: 0 } : null;
}

/** The part of the photo with the sign in it: around the names of fuels, and anything like a price. */
function around(photo: Pixels, pieces: readonly TextPiece[]): Box | null {
  const named = pieces.filter((p) => fuelIn(p.text) !== null || /\bCASH\b|\bCREDIT\b/i.test(p.text));
  const priced = pieces.filter((p) => pricesIn(p.text).length > 0);
  const marks = named.length > 0 ? named : priced;
  if (marks.length === 0) return null;
  // Prices are next to the names or under them, and larger.
  const reach = (p: TextPiece) => (named.length > 0 ? Math.max(p.width * 1.6, p.height * 5) : p.width * 1.5);
  const left = Math.max(0, Math.min(...marks.map((p) => p.x - reach(p))));
  const right = Math.min(photo.width, Math.max(...marks.map((p) => p.x + reach(p))));
  const top = Math.max(0, Math.min(...marks.map((p) => p.y - p.height * 4)));
  const bottom = Math.min(photo.height, Math.max(...marks.map((p) => p.y + p.height * 6)));
  const part = { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, angle: 0 };
  const all = whole(photo);
  return part.width > 0.8 * all.width && part.height > 0.8 * all.height ? null : part;
}

/** Read everything that may be a price several ways, and keep what the readings agree on. */
async function amountsOn(photo: Pixels, pieces: readonly TextPiece[], reader: Reader): Promise<Amount[]> {
  const amounts: Amount[] = [];
  const readAgree = async (piece: Box) => {
    const readings: Reading[] = [];
    for (const [grow, softness] of LOOKS) {
      const extra = piece.height * (grow - 1);
      readings.push(await readBox(photo, { ...piece, width: piece.width + extra, height: piece.height + extra }, reader, softness));
      // Enough said: five readings giving the same prices, or four giving none
      const said = readings.map((r) => pricesIn(r.text).map((p) => p.mills).join());
      if (readings.length >= 5 && said[0] !== '' && said.every((s) => s === said[0])) break;
      if (readings.length >= 4 && said.every((s) => s === '')) break;
    }
    return agree(piece, readings);
  };
  // An LED digit with dark dots can be seen apart from the rest of its price, as "L" beside "799". Read the two as one.
  const done = new Set<TextPiece>();
  for (const [left, right] of besideEachOther(pieces)) {
    const found = await readAgree(join(left, right));
    if (found.length !== 1) continue;
    amounts.push(...found);
    done.add(left).add(right);
  }
  for (const piece of pieces) {
    if (done.has(piece)) continue;
    if ((piece.text.match(/\d/g) ?? []).length < 2 && piece.score > 0.6) continue;
    amounts.push(...(await readAgree(piece)));
  }
  const tallest = Math.max(0, ...amounts.map((a) => a.box.height));
  // Prices are the largest numbers on a sign. Smaller ones are phone numbers and the prices of other things.
  return amounts.filter((a) => a.box.height >= 0.35 * tallest);
}

/** A piece of one or two characters just before a number of three digits, in the same row and of about its size */
export function besideEachOther(pieces: readonly TextPiece[]): [TextPiece, TextPiece][] {
  const pairs: [TextPiece, TextPiece][] = [];
  for (const right of pieces) {
    if (!/^\D?\d{3}\D?$/.test(right.text.replace(/\s/g, ''))) continue;
    const left = pieces.find((p) => {
      const gap = right.x - right.width / 2 - (p.x + p.width / 2);
      return p !== right && p.text.trim().length <= 2 && Math.abs(p.y - right.y) < 0.4 * right.height && p.height > 0.4 * right.height && gap > -0.5 * p.width && gap < 0.6 * right.height;
    });
    if (left) pairs.push([left, right]);
  }
  return pairs;
}

/** The straight box around two boxes */
function join(a: Box, b: Box): Box {
  const [left, right] = [Math.min(a.x - a.width / 2, b.x - b.width / 2), Math.max(a.x + a.width / 2, b.x + b.width / 2)];
  const [top, bottom] = [Math.min(a.y - a.height / 2, b.y - b.height / 2), Math.max(a.y + a.height / 2, b.y + b.height / 2)];
  return { x: (left + right) / 2, y: (top + bottom) / 2, width: right - left, height: bottom - top, angle: b.angle };
}

/** The prices that most readings of one box have in the same place. */
export function agree(box: Box, readings: readonly Reading[]): Amount[] {
  const votes = readings.flatMap(({ text, along }) => {
    const prices = pricesIn(text);
    return prices.length > 0 ? [prices.map((p) => ({ mills: p.mills, at: middle(along, p.from, p.to), size: (along[p.to - 1]! - along[p.from]!) || 1 }))] : [];
  });
  if (votes.length < MIN_READINGS) return [];
  // Most readings find the same number of prices; the others missed one or split one.
  const counts = votes.map((v) => v.length);
  const usual = counts.sort((a, b) => counts.filter((c) => c === b).length - counts.filter((c) => c === a).length)[0]!;
  const same = votes.filter((v) => v.length === usual);
  return Array.from({ length: usual }, (_, i) => i).flatMap((i) => {
    const tally = new Map<number, number>();
    for (const vote of same) tally.set(vote[i]!.mills, (tally.get(vote[i]!.mills) ?? 0) + 1);
    const [mills, count] = [...tally].sort((a, b) => b[1] - a[1])[0]!;
    const share = count / votes.length;
    if (share < ENOUGH || count < MIN_READINGS) return [];
    const winner = same.find((v) => v[i]!.mills === mills)![i]!;
    const shift = (winner.at - 0.5) * box.width;
    const own = usual === 1 ? box : { ...box, x: box.x + shift * Math.cos(box.angle), y: box.y + shift * Math.sin(box.angle), width: Math.min(box.width, winner.size * box.width * 1.3) };
    return [{ box: own, mills, sure: share >= SURE && count >= 5 }];
  });
}

function middle(along: readonly number[], from: number, to: number): number {
  return (along[from]! + along[Math.min(to, along.length) - 1]!) / 2;
}

interface Named<T> {
  piece: Box;
  value: T;
}

/** Give each price the fuel it is for, and tell cash from credit. */
export function understandSign(pieces: readonly TextPiece[], amounts: readonly Amount[]): SignPrice[] {
  const fuels = pieces.flatMap((piece): (Named<Fuel | typeof OTHER> & { vague: boolean })[] => {
    const value = fuelIn(piece.text);
    // "Unleaded" above "plus" is one name on two lines.
    return value ? [{ piece, value, vague: value === 'regular' && !/REG/i.test(piece.text) }] : [];
  });
  const payments = pieces.flatMap((piece): Named<Payment>[] => {
    const [cash, credit] = [/\bCASH\b/i.test(piece.text), /\bCREDI/i.test(piece.text)];
    if (cash === credit) return [];
    // "Self Serve Credit" can be one piece that spans the column of the cash prices as well.
    const word = /\bCASH|\bCREDI\w*/i.exec(piece.text)!;
    const [from, to] = [piece.along[word.index] ?? 0, piece.along[word.index + word[0].length - 1] ?? 1];
    const shift = ((from + to) / 2 - 0.5) * piece.width;
    const box = { ...piece, x: piece.x + shift * Math.cos(piece.angle), y: piece.y + shift * Math.sin(piece.angle), width: (to - from) * piece.width };
    return [{ piece: box, value: cash ? 'cash' : 'credit' }];
  });

  // A sign has its names beside the prices or above them. The right way round names more of the prices.
  const beside = amounts.map((a) => nameBeside(a.box, fuels));
  const above = amounts.map((a) => nameAbove(a.box, fuels, 2.5));
  const count = (found: (Named<unknown> | null)[]) => found.filter((f) => f !== null).length;
  const apart = (found: (Named<unknown> | null)[]) =>
    found.reduce((sum, name, i) => sum + (name ? Math.hypot(...offset(amounts[i]!.box, name.piece)) / amounts[i]!.box.width : 0), 0);
  const ways = [oneRow(beside, amounts), oneRow(above, amounts)].sort((a, b) => count(b) - count(a) || apart(a) - apart(b));
  const names = ways[0]!;

  const found = amounts.flatMap((amount, i): SignPrice[] => {
    const name = names[i];
    // A sign with one price and no fuel on it means regular.
    const fuel = name?.value ?? (amounts.length === 1 && fuels.length === 0 ? 'regular' : null);
    if (!fuel || fuel === OTHER) return [];
    const payment = nameBeside(amount.box, payments) ?? nameAbove(amount.box, payments, Infinity);
    return [{ fuel, mills: amount.mills, payment: payment?.value ?? 'credit', sure: amount.sure && !!name }];
  });
  const single = found.filter((price, i) => {
    const same = found.filter((f) => f.fuel === price.fuel && f.payment === price.payment);
    return same.every((f) => f.mills === price.mills) && found.indexOf(same[0]!) === i;
  });
  // A price far above the others is most likely one digit misread. The likeliest digit that brings it near them is
  // taken, and the driver checks it; without one it is left out.
  const likely = single.flatMap((price) => {
    if (!farAbove(price, single)) return [price];
    const instead = likelyInstead(price.mills, (mills) => !farAbove({ ...price, mills }, single), 3);
    return instead === null ? [] : [{ ...price, mills: instead, sure: false }];
  });
  return likely.map((price) => ({ ...price, sure: price.sure && inOrder(likely.filter((p) => p.payment === price.payment)) }));
}

const ROAD_FUELS: readonly Fuel[] = ['regular', 'midgrade', 'premium', 'diesel'];
/** No road fuel costs this many times another on the same sign */
const MOST_APART = 1.8;

/** A price far above the others on its sign, such as 9.799 for diesel beside 3.099 for regular. A dim LED digit
 * read as a 9 does that. */
function farAbove(price: SignPrice, prices: readonly SignPrice[]): boolean {
  if (!ROAD_FUELS.includes(price.fuel)) return false;
  return prices.some((p) => ROAD_FUELS.includes(p.fuel) && price.mills > MOST_APART * p.mills);
}

const GRADES: readonly Fuel[] = ['regular', 'midgrade', 'premium'];

/** Better gasoline never costs less. When it seems to, a digit was misread. */
function inOrder(prices: readonly SignPrice[]): boolean {
  const mills = GRADES.flatMap((fuel) => prices.find((p) => p.fuel === fuel)?.mills ?? []);
  return mills.every((m, i) => i === 0 || m >= mills[i - 1]!);
}

/** How far the middle of a name is from the middle of a price, along the text and across it. */
function offset(price: Box, name: Box): [along: number, across: number] {
  const [dx, dy] = [name.x - price.x, name.y - price.y];
  return [dx * Math.cos(price.angle) + dy * Math.sin(price.angle), dy * Math.cos(price.angle) - dx * Math.sin(price.angle)];
}

function best<T extends Named<unknown>>(options: { name: T; far: number }[]): T | null {
  return options.sort((a, b) => a.far - b.far)[0]?.name ?? null;
}

function nameBeside<T extends Named<unknown> & { vague?: boolean }>(price: Box, names: readonly T[]): T | null {
  const inRow = names.flatMap((name) => {
    const [along, across] = offset(price, name.piece);
    const gap = Math.abs(along) - (price.width + name.piece.width) / 2;
    return Math.abs(across) < 0.6 * price.height && gap > -0.25 * name.piece.width && gap < 2 * price.width ? [{ name, far: Math.abs(across) + gap / 4 }] : [];
  });
  return best(inRow.filter(({ name }) => !name.vague)) ?? best(inRow);
}

function nameAbove<T extends Named<unknown> & { vague?: boolean }>(price: Box, names: readonly T[], reach: number): T | null {
  const inColumn = names.flatMap((name) => {
    const [along, across] = offset(price, name.piece);
    const gap = -across - (price.height + name.piece.height) / 2;
    return across < 0 && gap > -0.3 * price.height && gap < reach * price.height && Math.abs(along) < (price.width + name.piece.width) / 2 ? [{ name, far: gap + Math.abs(along) / 2 }] : [];
  });
  return best(inColumn);
}

/** One name is for one row of prices: the nearest. Below it may be a price whose own name could not be read. */
function oneRow<T extends Named<unknown>>(names: readonly (T | null)[], amounts: readonly Amount[]): (T | null)[] {
  const level = (i: number) => Math.abs(offset(amounts[i]!.box, names[i]!.piece)[1]);
  return names.map((name, i) => {
    if (!name) return null;
    const nearest = Math.min(...names.flatMap((other, j) => (other === name ? [level(j)] : [])));
    return level(i) - nearest < 0.5 * amounts[i]!.box.height ? name : null;
  });
}
