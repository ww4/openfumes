import type { LonLat } from '@openfumes/scorer/views';
import { lines, plain } from './layout.js';
import { readText, type Pixels, type Reader, type TextPiece } from './ocr.js';
import type { PhotoNote } from './photoNote.js';
import { readPump, type PumpPrice } from './pump.js';
import { readReceipt, type Receipt } from './receipt.js';
import { readSign, type SignPrice } from './sign.js';

/** All that is kept of a photo. `takenAt` is null when the photo does not say. */
export type Scanned =
  | { kind: 'pump'; prices: PumpPrice[]; takenAt: number | null }
  | { kind: 'receipt'; receipt: Receipt; takenAt: number | null }
  | { kind: 'sign'; prices: SignPrice[]; takenAt: number | null; at: LonLat | null; words: string[] }
  | { kind: 'nothing' };

/** What is printed on a pump, and not on a sign by the road */
const ON_A_PUMP = /OCTANE|PER GALLON|\(R ?\+ ?M\)|NOZZLE|SELECT GRADE|INSERT|REMOVE|\bPRESS\b/i;

/** Work out whether a photo shows a receipt, a pump or a sign, and take the prices from it. */
export async function understand(photo: Pixels, { takenAt, at }: PhotoNote, reader: Reader): Promise<Scanned> {
  const pieces = await readText(photo, reader);
  const close = upClose(pieces, takenAt);
  if (close) return close;
  const sign = await readSign(photo, pieces, reader);
  if (sign.prices.length > 0) return { kind: 'sign', prices: sign.prices, takenAt, at, words: wordsOn([...pieces, ...sign.pieces]) };
  const prices = readPump(pieces);
  return prices.length > 0 ? { kind: 'pump', prices, takenAt } : { kind: 'nothing' };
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
