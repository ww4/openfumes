import type { LonLat } from '@openfumes/scorer/views';
import { lines, plain } from './layout.js';
import { readText, type Box, type Pixels, type Reader, type TextPiece } from './ocr.js';
import type { PhotoNote } from './photoNote.js';
import { OCTANES, readPump, readPumpPhoto, type PumpPrice } from './pump.js';
import { readReceipt, type Receipt } from './receipt.js';
import { readSign, type SignPrice } from './sign.js';

/** All that is kept of a photo. `takenAt` is null when the photo does not say. */
export type Scanned =
  | { kind: 'pump'; prices: PumpPrice[]; takenAt: number | null; /** Grades seen without a readable price */ missing?: number }
  | { kind: 'receipt'; receipt: Receipt; takenAt: number | null }
  | { kind: 'sign'; prices: SignPrice[]; takenAt: number | null; at: LonLat | null; words: string[] }
  | { kind: 'nothing' };

/** What is printed on a pump, and not on a sign by the road */
const ON_A_PUMP = /OCTANE|PER GALLON|\(R ?\+ ?M\)|NOZZLE|SELECT GRADE|INSERT|REMOVE|\bPRESS\b|PUSH HERE/i;

/** Work out whether a photo shows a receipt, a pump or a sign, and take the prices from it. */
export async function understand(photo: Pixels, note: PhotoNote, reader: Reader): Promise<Scanned> {
  const first = await readText(photo, reader);
  const found = await understandPieces(photo, first, note, reader);
  if (found.kind !== 'nothing') return found;
  // A sign across the road can be too small to find in the whole photo. Look again in each part of it, closer.
  return understandPieces(photo, merge([...first, ...(await readParts(photo, reader))]), note, reader);
}

/** Overlapping parts of a photo, each half its width and height */
export function parts({ width, height }: Pixels): Box[] {
  const [w, h] = [width / 2, height / 2];
  return [0, 1, 2].flatMap((row) => [0, 1, 2].map((column) => ({ x: w / 2 + (column * w) / 2, y: h / 2 + (row * h) / 2, width: w, height: h, angle: 0 })));
}

async function readParts(photo: Pixels, reader: Reader): Promise<TextPiece[]> {
  const pieces: TextPiece[] = [];
  for (const part of parts(photo)) pieces.push(...(await readText(photo, reader, part)));
  return pieces;
}

/** One piece for each place, the surest where parts overlap */
export function merge(pieces: readonly TextPiece[]): TextPiece[] {
  const kept: TextPiece[] = [];
  for (const piece of [...pieces].sort((a, b) => b.score - a.score)) {
    const same = (k: TextPiece) => Math.abs(k.x - piece.x) < (k.width + piece.width) / 4 && Math.abs(k.y - piece.y) < (k.height + piece.height) / 4;
    if (!kept.some(same)) kept.push(piece);
  }
  return kept.sort((a, b) => a.y - b.y);
}

async function understandPieces(photo: Pixels, pieces: readonly TextPiece[], { takenAt, at }: PhotoNote, reader: Reader): Promise<Scanned> {
  const close = upClose(pieces, takenAt);
  if (close?.kind === 'receipt') return close;
  // A pump's grade buttons are large and easy to read when the small print on it is not.
  // "Gallons" on its own labels the display of a sale, which only a pump has.
  if (close || onAPump(pieces) || lines(pieces).some((l) => ON_A_PUMP.test(l)) || pieces.some((p) => /^GALLONS$/i.test(plain(p.text)))) {
    const { prices, missing } = await readPumpPhoto(photo, pieces, reader);
    if (prices.length > 0) return { kind: 'pump', prices, takenAt, ...(missing > 0 && { missing }) };
  }
  const sign = await readSign(photo, pieces, reader);
  if (sign.prices.length > 0) return { kind: 'sign', prices: sign.prices, takenAt, at, words: wordsOn([...pieces, ...sign.pieces]) };
  const { prices, missing } = await readPumpPhoto(photo, pieces, reader);
  return prices.length > 0 ? { kind: 'pump', prices, takenAt, ...(missing > 0 && { missing }) } : { kind: 'nothing' };
}

/** A receipt or a pump, or null when the text is from neither. */
export function upClose(pieces: readonly TextPiece[], takenAt: number | null): Scanned | null {
  const text = lines(pieces);
  const receipt = readReceipt(text);
  // A pump can show a price, gallons and a total too, but not a date or the codes of a payment.
  if (receipt && (receipt.printed !== null || text.some((l) => /\b(AUTH|INVOICE|REF|APPROV\w*)\b/i.test(l)))) return { kind: 'receipt', receipt, takenAt };
  if (!text.some((l) => ON_A_PUMP.test(l))) return null;
  const prices = readPump(pieces);
  return prices.length > 0 ? { kind: 'pump', prices, takenAt } : null;
}

/** Words that may be the name of the station. Without digits, so that no licence plate or phone number is among them. */
export function wordsOn(pieces: readonly TextPiece[]): string[] {
  const words = pieces.filter((p) => p.score > 0.5).map((p) => plain(p.text)).filter((w) => /^[\p{L}&'’ .-]{2,}$/u.test(w));
  return [...new Set(words)];
}

/** Two or more buttons that show nothing but an octane, such as 87 and 93. On a pump they are as large as the prices
 * or larger, and some of the small print of a pump is there too; on a sign by the road they are smaller than its prices. */
function onAPump(pieces: readonly TextPiece[]): boolean {
  const texts = pieces.map((p) => plain(p.text));
  const buttons = pieces.filter((_, i) => OCTANES[texts[i]!] !== undefined);
  if (new Set(buttons.map((p) => plain(p.text))).size < 2) return false;
  const prices = pieces.filter((p) => (p.text.match(/\d/g) ?? []).length >= 3);
  const large = Math.min(...buttons.map((p) => p.height)) >= 0.8 * Math.max(0, ...prices.map((p) => p.height));
  return large || texts.some((t) => /PRES|OCTA|RATI|GALL|TAXE|METH/i.test(t));
}
