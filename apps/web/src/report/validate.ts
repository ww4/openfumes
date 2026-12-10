import { parseMills } from '@openfumes/protocol';
import { priceBand } from '@openfumes/scoring';

/**
 * What the price field shows for what was typed: dollars and cents, with the decimal point filled in. People do not
 * type the last 9 of a pump price, and a fourth digit is ignored if they do.
 */
export function formatPriceInput(typed: string): string {
  const digits = typed.replace(/\D/g, '').slice(0, 3);
  return digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
}

/** Turn dollars and cents into a pump price ending in 9, checked against the limits the scorer uses. */
export function validatePriceInput(
  text: string,
  referenceMills: number | null,
): { ok: true; mills: number } | { ok: false; message: string } {
  const mills = /^\d\.\d\d$/.test(text) ? parseMills(`${text}9`) : null;
  if (mills === null) return { ok: false, message: 'Enter a price like 2.89.' };
  const [low, high] = priceBand(referenceMills);
  if (mills > high) return { ok: false, message: 'That looks too high. Check the price.' };
  if (mills < low) return { ok: false, message: 'That looks too low. Check the price.' };
  return { ok: true, mills };
}
