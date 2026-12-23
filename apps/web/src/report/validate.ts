import { COUNTRIES, parseMills, type Country } from '@openfumes/protocol';
import { priceBand } from '@openfumes/scoring';

/**
 * What the price field shows for what was typed: dollars and cents, with the decimal point filled in. People do not
 * type the last 9 of a pump price, and a fourth digit is ignored if they do. In Canada it is cents, and all the digits on the
 * sign are typed: a price that starts with 1 to 4 has three before the point, such as 159.9. Any other has two, such as 89.9, until a
 * fourth digit says that it is a higher one.
 */
export function formatPriceInput(typed: string, country: Country): string {
  if (!COUNTRIES[country].finalNine) {
    const digits = typed.replace(/\D/g, '').replace(/^0+/, '');
    const cents = /^[1-4]/.test(digits) || digits.length > 3 ? 3 : 2;
    return digits.length > cents ? `${digits.slice(0, cents)}.${digits[cents]}` : digits;
  }
  const digits = typed.replace(/\D/g, '').slice(0, 3);
  return digits.length > 1 ? `${digits[0]}.${digits.slice(1)}` : digits;
}

/** The price that a filled-in field stands for, or null while it is not a whole price. In the US it ends in 9. */
export function readPriceInput(text: string, country: Country): number | null {
  if (!COUNTRIES[country].finalNine) return /^\d{2,3}\.\d$/.test(text) ? Number(text.replace('.', '')) : null;
  return /^\d\.\d\d$/.test(text) ? parseMills(`${text}9`) : null;
}

/** The price in a field, checked against the limits the scorer uses. */
export function validatePriceInput(
  text: string,
  referenceMills: number | null,
  country: Country,
): { ok: true; mills: number } | { ok: false; message: string } {
  const mills = readPriceInput(text, country);
  if (mills === null) return { ok: false, message: COUNTRIES[country].finalNine ? 'Enter a price like 2.89.' : 'Enter every digit on the sign, like 159.9.' };
  const [low, high] = priceBand(referenceMills, country);
  if (mills > high) return { ok: false, message: 'That looks too high. Check the price.' };
  if (mills < low) return { ok: false, message: 'That looks too low. Check the price.' };
  return { ok: true, mills };
}
